import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { brief } from "./brief.ts";
import { checkFiles, dropCopies, dropIgnored } from "./check.ts";
import { discover, docKind } from "./discover.ts";
import { openRepo, repoRoot } from "./git.ts";
import { count, formatReport } from "./report.ts";
import { setup } from "./setup.ts";
import { UsageError } from "./usage.ts";

const HELP = `baton: find the claims in your handoffs and agent files that are no longer true

  baton [path]          check this repo, a folder or one file
  baton all [dir...]    check every repo under a folder
  baton brief [path]    print the repo's real state, to paste into a handoff
  baton setup           have Claude Code and Codex run Baton by themselves (--remove to undo).
                        Name one, as in "baton setup codex", to leave the other alone

  --offline    skip GitHub and the remote
  --notes      also show low-priority notes
  --skip NAME  leave out folders with this name (repeatable)
  --json       print JSON

Baton never edits your files. To silence one line, put <!-- baton:ignore --> on it or above it.
Exit code: 0 nothing stale, 1 something stale, 2 could not run.`;

async function targets(path: string, skip: string[]): Promise<string[]> {
  const full = resolve(path);
  if (!existsSync(full)) throw new UsageError(`${path} does not exist.`);
  if (statSync(full).isFile()) return [realpathSync(full)];
  const root = (repoRoot(full)) ?? realpathSync(full);
  const found = await dropIgnored(await discover(root, { skip }));
  if (!found.length) throw new UsageError(`No handoff or agent files found in ${root}. Nothing was checked.`);
  return found;
}

export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        json: { type: "boolean" },
        offline: { type: "boolean" },
        notes: { type: "boolean" },
        skip: { type: "string", multiple: true },
        remove: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean" },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  const online = !values.offline;
  const skip = (values.skip ?? []).flatMap((s) => s.split(","));
  const [first, ...rest] = positionals;
  if (values.help || first === "help") {
    console.log(HELP);
    return 0;
  }
  if (values.version) {
    console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
    return 0;
  }
  if (first === "setup") {
    console.log(setup({ remove: Boolean(values.remove), agent: rest[0] }));
    return 0;
  }
  if (first === "brief") {
    const root = repoRoot(resolve(rest[0] ?? "."));
    if (!root) throw new UsageError("Not in a git repo.");
    const handoff = (await discover(root, { depth: 1 })).find((f) => docKind(f) === "handoff") ?? null;
    console.log(await brief(openRepo(root, online), handoff));
    return 0;
  }

  let files: string[];
  let copies = 0;
  if (first === "all") {
    const dirs = rest.length ? rest : ["."];
    const found = (await Promise.all(dirs.map((d) => discover(resolve(d), { nested: true, depth: 5, skip })))).flat();
    if (!found.length) throw new UsageError("No handoff or agent files found. Nothing was checked.");
    ({ kept: files, copies } = await dropCopies(await dropIgnored([...new Set(found)])));
  } else {
    const paths = first === "check" ? rest : positionals;
    files = (await Promise.all((paths.length ? paths : ["."]).map((p) => targets(p, skip)))).flat();
  }

  const results = await checkFiles(files, { online });
  if (values.json) console.log(JSON.stringify(results, null, 2));
  else {
    const colour = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
    console.log(formatReport(results, { cwd: process.cwd(), colour, notes: Boolean(values.notes) }));
    if (copies) console.log(`Left out ${copies} identical ${copies === 1 ? "copy" : "copies"}.`);
  }
  return count(results, "stale") ? 1 : 0;
}
