import assert from "node:assert/strict";
import { test } from "node:test";
import { rules, sandbox, type Sandbox } from "./helpers.ts";

/** Lines from popular public repos that Baton once accused wrongly. */

const commit = (s: Sandbox, message: string) => {
  s.git("add", "-A");
  s.git("commit", "-qm", message);
};

test("a link into a submodule that is not checked out", async (t) => {
  const s = sandbox(t);
  s.write("README.md", "x\n");
  commit(s, "Start");
  s.git("update-index", "--add", "--cacheinfo", `160000,${s.git("rev-parse", "HEAD")},core`);
  s.git("commit", "-qm", "Add the core submodule");
  const text = "@core/RULES.md\n\nSee [the core's rules](core/AGENTS.md).";
  assert.deepEqual(rules(await s.check(text, "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("See [the rules](cores/AGENTS.md).", "AGENTS.md")), ["link.broken"]);
  // Once its files are here, a missing one is really missing.
  s.write("core/.git", "gitdir: elsewhere\n");
  assert.deepEqual(rules(await s.check(text, "AGENTS.md")), ["import.missing", "link.broken"]);
});

test("a path that moved into a submodule that is not checked out", async (t) => {
  const s = sandbox(t);
  s.write("core/run.go", "x\n");
  s.write("old/run.go", "x\n");
  commit(s, "Start");
  s.git("rm", "-rq", "core", "old");
  s.git("commit", "-qm", "Move the core out");
  s.git("update-index", "--add", "--cacheinfo", `160000,${s.git("rev-parse", "HEAD")},core`);
  s.git("commit", "-qm", "Add the core submodule");
  assert.deepEqual(rules(await s.check("The entry point is `core/run.go`.")), []);
  assert.deepEqual(rules(await s.check("The entry point is `old/run.go`.")), ["path.missing"]);
});

test("a branch that a single-branch clone cannot see", async (t) => {
  const s = sandbox(t);
  s.write("a.txt", "x\n");
  commit(s, "Start");
  s.git("commit", "-q", "--allow-empty", "-m", "Merge branch 'next'");
  // A merge commit needs two parents to count as one.
  const tree = s.git("rev-parse", "HEAD^{tree}");
  s.git("reset", "-q", "--hard", s.git("commit-tree", tree, "-p", "HEAD", "-p", "HEAD~1", "-m", "Merge branch 'next'"));
  const text = "Continue on branch `next`.";
  assert.deepEqual(rules(await s.check(text)), ["branch.missing"]);
  s.git("remote", "add", "origin", "https://example.com/a.git");
  assert.deepEqual(rules(await s.check(text)), ["branch.missing"]);
  s.git("config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
  assert.deepEqual(rules(await s.check(text)), []);
  assert.deepEqual(rules(await s.check("Both branches were kept.")), []);
});

test("a link that only shows the pattern, or is for another edition", async (t) => {
  const s = sandbox(t);
  for (const text of [
    "Write it as [x](docs/x.md).",
    "Write it as [name](docs/foo.md).",
    "When working in the enterprise repository, also read [AGENTS-ee.md](AGENTS-ee.md).",
    "Also read [local notes](LOCAL.md) if it exists.",
  ]) assert.deepEqual(rules(await s.check(text, "AGENTS.md")), [], text);
  for (const text of ["Read [the axis notes](docs/axis.md).", "Also read [the notes](LOCAL.md)."])
    assert.deepEqual(rules(await s.check(text, "AGENTS.md")), ["link.broken"], text);
});

test("build output that git ignores beside the file", async (t) => {
  const s = sandbox(t);
  s.write("packages/old/lib/icons/a.png", "x\n");
  s.write("packages/old/src/icons/a.png", "x\n");
  s.write("packages/new/.gitignore", "lib\n");
  commit(s, "Start");
  s.git("rm", "-rq", "packages/old");
  s.git("commit", "-qm", "Remove the old package");
  assert.deepEqual(rules(await s.check("Icons go through `lib/icons/`.", "packages/new/AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("Icons are in `src/icons/`.", "packages/new/AGENTS.md")), ["path.missing"]);
});

test("a folder that a rule tells you to put new files in", async (t) => {
  const s = sandbox(t);
  s.write("tests/fixtures/files/a.txt", "x\n");
  s.write("src/routes.ts", "x\n");
  s.write("keep.txt", "x\n");
  commit(s, "Start");
  s.git("rm", "-rq", "tests", "src");
  s.git("commit", "-qm", "Clear out");
  assert.deepEqual(rules(await s.check("Put file-based fixtures in `tests/fixtures/files/`.", "AGENTS.md")), []);
  assert.deepEqual(rules(await s.check("Fixtures are in `tests/fixtures/files/`.", "AGENTS.md")), ["path.missing"]);
  assert.deepEqual(rules(await s.check("Add routes to `src/routes.ts`.", "AGENTS.md")), ["path.missing"]);
});

test("a manual page about a handoff skill", async (t) => {
  const s = sandbox(t);
  s.write("CLAUDE.md", "x\n");
  commit(s, "Start");
  s.git("rm", "-q", "CLAUDE.md");
  s.git("commit", "-qm", "Remove");
  const text = "Standing context belongs in `CLAUDE.md`.";
  assert.deepEqual(rules(await s.check(text, "docs/handoff.md")), ["path.missing"]);
  s.write("skills/handoff/SKILL.md", "x\n");
  assert.deepEqual(rules(await s.check(text, "docs/handoff.md")), []);
  assert.deepEqual(rules(await s.check(text, "docs/HANDOFF.md")), ["path.missing"]);
});

test("a new home is named only when the file moved there", async (t) => {
  const s = sandbox(t);
  s.write("lib/types.ts", "x\n");
  s.write("lib/load.ts", "y\n");
  commit(s, "Start");
  s.git("rm", "-q", "lib/types.ts");
  s.write("app/load.ts", "y\n");
  s.git("rm", "-q", "lib/load.ts");
  commit(s, "Move load, remove types");
  s.write("settings/api/types.ts", "z\n");
  commit(s, "Add other types");
  const [types] = await s.check("Shared types are in `lib/types.ts`.");
  assert.doesNotMatch(types.message, /now at/);
  const [load] = await s.check("Loading is in `lib/load.ts`.");
  assert.match(load.message, /now at app\/load\.ts/);
});
