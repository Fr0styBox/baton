import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { checkFiles } from "../src/check.ts";
import type { Finding } from "../src/types.ts";

export interface Sandbox {
  root: string;
  git: (...args: string[]) => string;
  write: (path: string, text: string) => string;
  /** Check a file and return its findings, minus notes unless asked for. */
  check: (text: string, name?: string, notes?: boolean) => Promise<Finding[]>;
}

/** A throwaway repo that owes nothing to this machine's git settings. */
export function sandbox(t: TestContext): Sandbox {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "baton-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    return join(root, path);
  };
  const check = async (text: string, name = "HANDOFF.md", notes = false) => {
    const [result] = await checkFiles([write(name, text)], { online: false, now: new Date(2026, 11, 26) });
    return result.findings.filter((f) => notes || f.severity !== "note");
  };
  git("init", "-q", "-b", "main");
  return { root, git, write, check };
}

/** A small repo with the same history as the one the drift was found in. */
export function sampleRepo(t: TestContext): Sandbox & { main: string } {
  const s = sandbox(t);
  s.write("package.json", JSON.stringify({ scripts: { test: "x", trial: "x" } }));
  for (const f of ["src/engine/run.ts", "src/load.mjs", "web/checks/flows.mjs", "web/checks/overflow.mjs", "PLAN.md"]) s.write(f, "x\n");
  s.write("legacy/old.ts", "x\n");
  s.git("add", "-A");
  s.git("commit", "-qm", "Start");
  s.git("switch", "-qc", "feat/live-demos");
  s.write("web/runs/ninth/run.json", "{}");
  s.git("add", "-A");
  s.git("commit", "-qm", "Save a run");
  s.git("switch", "-q", "main");
  s.git("merge", "-q", "--no-ff", "-m", "Merge pull request #8 from acme/feat/live-demos", "feat/live-demos");
  s.git("branch", "-qd", "feat/live-demos");
  s.git("rm", "-rq", "web/runs/ninth", "legacy/old.ts");
  s.git("commit", "-qm", "Hold the run back");
  return { ...s, main: s.git("rev-parse", "--short=7", "HEAD") };
}

export const fixture = (name: string, main: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8").replaceAll("{{main}}", main);

export const rules = (findings: Finding[]) => findings.map((f) => f.rule).sort();
