import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkFiles } from "../src/check.ts";
import { openRepo } from "../src/git.ts";
import { extractClaims, readBlocks } from "../src/parse.ts";
import { sandbox } from "./helpers.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

test("inside a git hook, it still checks the repo it was pointed at", (t) => {
  const [s, other] = [sandbox(t), sandbox(t)];
  s.write("a.txt", "x\n");
  s.git("add", "-A");
  s.git("commit", "-qm", "The right repo");
  const out = execFileSync(process.execPath, [cli, "brief", s.root, "--offline"], { encoding: "utf8", env: { ...process.env, GIT_DIR: join(other.root, ".git") } });
  assert.match(out, /The right repo/);
});

test("a repo's own settings cannot run a program through Baton", async (t) => {
  const s = sandbox(t);
  const ran = join(s.root, "ran");
  chmodSync(s.write("watch.sh", `#!/bin/sh\ntouch "${ran}"\n`), 0o755);
  s.git("config", "core.fsmonitor", join(s.root, "watch.sh"));
  await openRepo(s.root, false).dirty();
  assert.equal(existsSync(ran), false);
});

test("a remote that does not answer is reported as not checked", async (t) => {
  const s = sandbox(t);
  s.git("commit", "-q", "--allow-empty", "-m", "Start");
  s.git("remote", "add", "origin", join(s.root, "nowhere"));
  const [result] = await checkFiles([s.write("HANDOFF.md", "The work is on branch `feat/x`.")]);
  assert.match(result.skipped.join("\n"), /Branches on the remote: it did not answer/);
});

test("references in a repo with no GitHub remote say so", async (t) => {
  const s = sandbox(t);
  const [result] = await checkFiles([s.write("HANDOFF.md", "PR #12 is open.")]);
  assert.match(result.skipped.join("\n"), /no remote on GitHub/);
});

test("a very long paragraph is read quickly", () => {
  const text = Array.from({ length: 8000 }, (_, i) => `See \`src/a${i}.ts\` and #${i + 1}.`).join(" ");
  const started = performance.now();
  assert.equal(extractClaims(readBlocks(text)).length, 16000);
  assert.ok(performance.now() - started < 1500);
});
