import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { docKind, inScope } from "./discover.ts";
import type { Result } from "./types.ts";

/** The parts of the hook input that Baton uses. Claude Code and Codex send the same names. */
interface Input {
  hook_event_name?: string;
  source?: string;
  session_id?: string;
  /** Set inside a subagent, which has not seen what the main agent was told. */
  agent_id?: string;
  cwd?: string;
  /** Null in Codex when the session is not being saved. */
  transcript_path?: string | null;
  /** Codex: the tool ran on another machine, so a local file of that name is a different file. */
  tool_target_is_remote?: boolean;
  tool_name?: string;
  tool_input?: { file_path?: string; command?: string };
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);

/** What this session has been told, as empty files, so parallel hooks cannot both speak. */
class Memory {
  dir: string | null;
  constructor(input: Input) {
    this.dir = input.session_id
      ? join(tmpdir(), `baton-${hash(userInfo().username)}`, hash(`${input.session_id}/${input.agent_id ?? ""}`))
      : null;
  }
  has(key: string): boolean {
    return this.dir !== null && existsSync(join(this.dir, hash(key)));
  }
  /** Record a key. False when it was already there. */
  add(key: string): boolean {
    if (!this.dir) return true;
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(this.dir, hash(key)), "", { flag: "wx" });
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== "EEXIST";
    }
  }
  clear(): void {
    if (this.dir) rmSync(this.dir, { recursive: true, force: true });
  }
}

const home = (p: string) => p.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir());

const BREAKS = /[\s"'`;|&<>()=,]+/;

/** Handoff and agent files that a shell command names, following any `cd` on the way. */
export function filesInCommand(command: string, cwd: string): string[] {
  const found = new Set<string>();
  const words = command.split(BREAKS).filter(Boolean);
  let at = cwd;
  words.forEach((word, i) => {
    if (words[i - 1] === "cd" || words[i - 1] === "-C") {
      const next = resolve(at, home(word));
      if (existsSync(next)) at = next;
    } else if (docKind(word)) {
      const file = [at, cwd].map((base) => resolve(base, home(word))).find((f) => existsSync(f));
      if (file) found.add(file);
    }
  });
  return [...found].slice(0, 5);
}

/** Files that a Codex patch adds, changes or renames. */
export const filesInPatch = (patch: string, cwd: string) =>
  [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Move to): (.+?)\s*$/gm)].map((m) => resolve(cwd, m[1]));

/**
 * A scripted run (`claude -p`, the Agent SDK, `codex exec`) has nobody to
 * answer, and its output may be parsed. Claude Code says so in the environment.
 * Codex says so only on the first line of the session file.
 */
function scripted(input: Input): boolean {
  if (process.env.CLAUDE_CODE_ENTRYPOINT?.startsWith("sdk") || input.transcript_path === null) return true;
  if (!input.transcript_path || !existsSync(input.transcript_path)) return false;
  const start = slice(input.transcript_path, 0, 4096).split("\n", 1)[0];
  return start.includes('"session_meta"') && /"source":\s*"exec"/.test(start);
}

/** Part of a file, which may be large. A negative start counts from the end. */
function slice(file: string, start: number, length: number): string {
  const buffer = Buffer.alloc(length);
  const fd = openSync(file, "r");
  try {
    const at = start < 0 ? Math.max(0, statSync(file).size + start) : start;
    return buffer.toString("utf8", 0, readSync(fd, buffer, 0, length, at));
  } finally {
    closeSync(fd);
  }
}

/**
 * Codex can run a command in another folder without telling the hook which. The
 * call is in the session file, so take the folder from there. That format may
 * change, in which case Baton misses the file, as it would have anyway.
 */
export function workdirs(transcript: string | null | undefined): string[] {
  if (!transcript || !existsSync(transcript)) return [];
  const call = slice(transcript, -TAIL, TAIL).split("\n").findLast((l) => /"type":\s*"(?:custom_tool|function)_call"/.test(l)) ?? "";
  return [...call.matchAll(/\bworkdir\\*["']?\s*:\s*\\*["'`]([^"'`\\]+)/g)].map((m) => m[1]);
}
const TAIL = 512 * 1024;

function inCommand(input: Input, cwd: string): string[] {
  const command = input.tool_input?.command ?? "";
  // Most commands name no such file, so find that out before opening anything.
  if (!command.split(BREAKS).some((w) => docKind(w))) return [];
  for (const dir of workdirs(input.transcript_path)) {
    const files = filesInCommand(command, resolve(cwd, dir));
    if (files.length) return files;
  }
  return filesInCommand(command, cwd);
}

function touched(input: Input, cwd: string): string[] {
  const { file_path, command } = input.tool_input ?? {};
  const files = input.tool_name === "Bash" ? inCommand(input, cwd)
    : input.tool_name === "apply_patch" ? filesInPatch(command ?? "", cwd)
    : file_path ? [resolve(cwd, file_path)] : [];
  return [...new Set(files.filter((f) => docKind(f) && existsSync(f) && statSync(f).isFile()).map((f) => realpathSync(f)))];
}

/** An app opened from the Dock may not know where `git` and `gh` are. */
function widenPath(): void {
  const have = (process.env.PATH ?? "").split(delimiter);
  const more = [dirname(process.execPath), "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local/bin")];
  process.env.PATH = [...have, ...more.filter((d) => !have.includes(d) && existsSync(d))].join(delimiter);
}

async function run(input: Input): Promise<string | null> {
  const memory = new Memory(input);
  const cwd = input.cwd ?? process.cwd();
  const starting = input.hook_event_name !== "PostToolUse";

  // Compacting drops what the agent was told, so it may need telling again.
  if (starting && input.source === "compact") {
    memory.clear();
    return null;
  }

  if (input.tool_target_is_remote) return null;

  let files = starting ? [] : touched(input, cwd);
  if ((!starting && !files.length) || scripted(input)) return null;

  widenPath();
  const { repoRoot, openRepo } = await import("./git.ts");
  const { checkFiles, dropIgnored } = await import("./check.ts");
  const { formatForAgent } = await import("./report.ts");

  if (starting) {
    const root = repoRoot(cwd);
    if (!root) return null;
    files = await (await import("./discover.ts")).discover(root, { depth: 1 });
  } else {
    files = await dropIgnored(files.filter((f) => inScope(relative(repoRoot(dirname(f)) ?? dirname(f), f))));
  }

  // The same file at the same commit gives the same answer.
  const versions = await Promise.all(files.map(async (f) => {
    const root = repoRoot(dirname(f));
    const head = root ? await openRepo(root).git(["rev-parse", "HEAD"]) : "";
    return `checked ${f} ${statSync(f).mtimeMs} ${head}`;
  }));
  files = files.filter((_, i) => !memory.has(versions[i]));
  if (!files.length) return null;

  // Remember first: if a huge repo runs out of time, the next read must not wait again.
  for (const v of versions) memory.add(v);
  const results = await checkFiles(files);
  // Line numbers move as a file is edited, so they do not make a finding new.
  const fresh = results.map((r): Result => ({
    ...r,
    findings: r.findings.filter((f) => f.severity !== "note" && memory.add(`told ${r.file} ${f.rule} ${f.message.replace(/\blines? \d+(?:, \d+)*/g, "line")}`)),
  }));
  return formatForAgent(fresh, cwd, !starting);
}

/** Run as a Claude Code or Codex hook. It must never break the session it is meant to help. */
export async function hook(): Promise<void> {
  try {
    let raw = "";
    if (!process.stdin.isTTY) for await (const chunk of process.stdin) raw += chunk;
    const input: Input = raw ? JSON.parse(raw) : {};
    const text = await run(input);
    if (text) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name ?? "SessionStart", additionalContext: text } }));
  } catch {
    // Stay silent.
  }
}
