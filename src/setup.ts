import { accessSync, constants, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { UsageError } from "./usage.ts";

interface Handler { type?: string; command?: string; args?: string[]; [key: string]: unknown }
interface Group { matcher?: string; hooks?: Handler[]; [key: string]: unknown }
interface Settings { hooks?: Record<string, Group[]>; disableAllHooks?: boolean; [key: string]: unknown }

export type Agent = "claude" | "codex";

interface Target {
  name: string;
  dir: string;
  file: string;
  /** When it runs Baton: as a session starts, and after a file is read or changed. */
  events: Record<string, string>;
  handler: () => Handler;
  after: string[];
}

const TARGETS: Record<Agent, () => Target> = {
  claude: () => {
    const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
    return {
      name: "Claude Code", dir, file: join(dir, "settings.json"),
      events: { SessionStart: "startup|clear|compact", PostToolUse: "Read|Edit|Write|Bash" },
      handler: () => ({ type: "command", command: nodePath(), args: [CLI, "hook"], timeout: 15 }),
      after: [],
    };
  },
  codex: () => {
    const dir = process.env.CODEX_HOME || join(homedir(), ".codex");
    return {
      name: "Codex", dir, file: join(dir, "hooks.json"),
      events: { SessionStart: "startup|clear|compact", PostToolUse: "^(Bash|apply_patch)$" },
      // Codex ignores `args`, so the command has to be one string for the shell.
      handler: () => ({ type: "command", command: [nodePath(), CLI, "hook"].map(quote).join(" "), timeout: 15 }),
      after: ["One step left: Codex skips new hooks until you approve them. In a terminal, run codex, type /hooks and trust Baton's two hooks."],
    };
  },
};

function quote(word: string): string {
  if (/^[\w@%+=:,./-]+$/.test(word)) return word;
  return process.platform === "win32" ? `"${word}"` : `'${word.replaceAll("'", "'\\''")}'`;
}

/**
 * Homebrew keeps each version in its own folder and deletes the old one on
 * upgrade. Its `opt` link always points at the current version.
 */
export function lasting(path: string): string {
  const [, prefix, name, rest] = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/(.+)$/.exec(path) ?? [];
  if (!prefix) return path;
  const link = join(prefix, "opt", name, rest);
  return existsSync(link) && realpathSync(link) === realpathSync(path) ? link : path;
}

/** This package's entry point: `.ts` in a checkout, `.js` once built. */
const CLI = lasting(fileURLToPath(new URL(`./cli${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`, import.meta.url)));

/**
 * A path to this Node that survives an upgrade. Homebrew keeps the real file in
 * a versioned folder, so prefer the link on PATH. fnm's links last one shell.
 */
function nodePath(): string {
  const real = realpathSync(process.execPath);
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const link = join(dir, "node");
    if (dir && !dir.includes("fnm_multishells") && existsSync(link) && realpathSync(link) === real) return link;
  }
  return lasting(process.execPath);
}

/** Baton's own handlers, in any form that setup or a person has written them. */
const isOurs = (h: Handler) => {
  const line = [h.command ?? "", ...(h.args ?? [])].join(" ");
  return /\shook$/.test(line) && (line.includes(CLI) || /\bbaton\b/.test(line));
};

function without(hooks: Record<string, Group[]>): Record<string, Group[]> {
  const out: Record<string, Group[]> = {};
  for (const [event, groups] of Object.entries(hooks)) {
    const kept = groups.flatMap((g) => {
      if (!g.hooks?.some(isOurs)) return [g];
      const rest = g.hooks.filter((h) => !isOurs(h));
      return rest.length ? [{ ...g, hooks: rest }] : [];
    });
    if (kept.length) out[event] = kept;
  }
  return out;
}

/**
 * Add or remove Baton's hooks in the user settings of each agent that is
 * installed, or of the one named. Everything else in those files is kept.
 */
export function setup(opts: { remove?: boolean; agent?: string } = {}): string {
  const { remove = false, agent } = opts;
  if (agent && !Object.hasOwn(TARGETS, agent)) throw new UsageError(`Baton can set up claude or codex, not ${agent}.`);
  if (!remove && /[\\/]_npx[\\/]/.test(CLI)) throw new UsageError("npx keeps Baton in a temporary folder. Install it with `npm install -g`, then run setup again.");
  const all = (Object.keys(TARGETS) as Agent[]).filter((a) => !agent || a === agent).map((a) => TARGETS[a]());
  const found = all.filter((t) => existsSync(t.dir));
  if (!found.length) throw new UsageError(`Could not find ${all.map((t) => `${t.name} (${t.dir})`).join(" or ")}. Nothing was changed.`);

  // Work out every change before making any, so one bad file stops them all.
  const changes = found.map((t) => plan(t, remove));
  const out = changes.map((change) => change());
  if (!remove) out.push("When a handoff or agent file is out of date, your agent will tell you and ask before it fixes anything.", "To undo: baton setup --remove");
  return out.join("\n");
}

/** Read one agent's settings and return a function that makes the change and says what it did. */
function plan(target: Target, remove: boolean): () => string {
  // Write through a link, so a settings file shared between accounts stays shared.
  const file = existsSync(target.file) ? realpathSync(target.file) : target.file;
  const raw = existsSync(file) ? readFileSync(file, "utf8") : "";
  let settings: Settings;
  try {
    settings = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    throw new UsageError(`${file} is not valid JSON. Nothing was changed.`);
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new UsageError(`${file} does not hold settings. Nothing was changed.`);

  const { hooks = {}, ...rest } = settings;
  const next = without(hooks);
  if (!remove) {
    for (const [event, matcher] of Object.entries(target.events)) next[event] = [...(next[event] ?? []), { matcher, hooks: [target.handler()] }];
  }
  const updated: Settings = { ...rest, ...(Object.keys(next).length ? { hooks: next } : {}) };
  if (JSON.stringify(updated.hooks) === JSON.stringify(settings.hooks)) {
    return () => (remove ? `${target.name}: Baton was not set up. Nothing was changed.` : `${target.name}: already set up in ${file}.`);
  }
  if (raw) accessSync(file, constants.W_OK);

  return () => {
    // Codex keeps hooks in a file of their own, so an empty one is only left over.
    if (remove && target.file.endsWith("hooks.json") && !Object.keys(updated).length) rmSync(file);
    else {
      const indent = /^([ \t]+)"/m.exec(raw)?.[1] ?? "  ";
      const mode = raw ? statSync(file).mode : 0o600;
      // Rename into place, so a crash cannot leave half a settings file.
      writeFileSync(`${file}.baton`, `${JSON.stringify(updated, null, indent)}\n`, { mode });
      renameSync(`${file}.baton`, file);
    }
    if (remove) return `${target.name}: removed Baton from ${file}.`;
    return [
      `${target.name}: added Baton to ${file}.`,
      ...(updated.disableAllHooks ? ["Your settings turn all hooks off (disableAllHooks), so it will not run until you change that."] : []),
      ...target.after,
    ].join("\n");
  };
}
