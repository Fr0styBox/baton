import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { lasting } from "../src/setup.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

function config(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "baton-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "settings.json");
  const codex = join(dir, "codex");
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [cli, "setup", ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: dir, CODEX_HOME: codex } });
    return { code: r.status, text: r.stdout + r.stderr };
  };
  return { dir, file, codex, run, read: () => JSON.parse(readFileSync(file, "utf8")) };
}

test("setup makes a settings file, and running it again changes nothing", (t) => {
  const c = config(t);
  assert.match(c.run().text, /Claude Code: added Baton/);
  const { SessionStart, PostToolUse } = c.read().hooks;
  assert.equal(SessionStart.length, 1);
  assert.equal(PostToolUse[0].matcher, "Read|Edit|Write|Bash");
  const { command, args } = PostToolUse[0].hooks[0];
  assert.equal(execFileSync(command, args, { input: "{}", cwd: tmpdir(), encoding: "utf8" }), "", "the command it wrote runs");
  const before = readFileSync(c.file, "utf8");
  assert.match(c.run().text, /already set up/);
  assert.equal(readFileSync(c.file, "utf8"), before);
});

test("setup keeps other settings, and remove puts the file back as it was", (t) => {
  const c = config(t);
  const mine = { model: "opus", hooks: { PostToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "my-own hook" }] }] }, theme: "auto" };
  const before = `${JSON.stringify(mine, null, 4)}\n`;
  writeFileSync(c.file, before, { mode: 0o600 });
  c.run();
  assert.equal(c.read().model, "opus");
  assert.equal(c.read().hooks.PostToolUse.length, 2);
  assert.equal(statSync(c.file).mode & 0o777, 0o600);
  assert.match(c.run("--remove").text, /Claude Code: removed Baton/);
  assert.deepEqual(c.read(), mine);
  assert.match(readFileSync(c.file, "utf8"), /^ {4}"model"/m, "indentation is kept");
  assert.match(c.run("--remove").text, /Nothing was changed/);
});

test("setup replaces an older entry of its own", (t) => {
  const c = config(t);
  writeFileSync(c.file, JSON.stringify({ hooks: { SessionStart: [{ matcher: "startup", hooks: [{ type: "command", command: 'PATH="/x:$PATH" /old/baton/src/cli.ts hook' }] }] } }));
  c.run();
  assert.equal(c.read().hooks.SessionStart.length, 1);
  assert.equal(c.read().hooks.SessionStart[0].hooks[0].args[1], "hook");
});

test("setup writes through a link, and refuses a file it cannot read", (t) => {
  const c = config(t);
  const real = join(c.dir, "shared.json");
  writeFileSync(real, "{}");
  symlinkSync(real, c.file);
  c.run();
  assert.ok(lstatSync(c.file).isSymbolicLink());
  assert.ok(JSON.parse(readFileSync(real, "utf8")).hooks);

  writeFileSync(real, "{ broken");
  const r = c.run();
  assert.equal(r.code, 2);
  assert.match(r.text, /not valid JSON/);
  assert.equal(readFileSync(real, "utf8"), "{ broken");
  assert.ok(!existsSync(`${real}.baton`));
});

test("setup covers Codex when it is installed, and only then", (t) => {
  const c = config(t);
  assert.doesNotMatch(c.run().text, /Codex/);
  assert.match(c.run("codex").text, /Could not find Codex/);

  mkdirSync(c.codex);
  const text = c.run().text;
  assert.match(text, /Claude Code: already set up/);
  assert.match(text, /Codex: added Baton/);
  assert.match(text, /type \/hooks and trust/);
  const file = join(c.codex, "hooks.json");
  const { SessionStart, PostToolUse } = JSON.parse(readFileSync(file, "utf8")).hooks;
  assert.equal(SessionStart.length, 1);
  assert.equal(PostToolUse[0].hooks[0].args, undefined, "Codex ignores args");
  assert.equal(execFileSync("sh", ["-c", PostToolUse[0].hooks[0].command], { input: "{}", cwd: tmpdir(), encoding: "utf8" }), "");

  assert.match(c.run("codex", "--remove").text, /Codex: removed Baton/);
  assert.ok(!existsSync(file), "no empty file is left behind");
  assert.ok(c.read().hooks, "naming one leaves the other alone");
  assert.equal(c.run("cursor").code, 2);
});

test("a bad file for one agent stops the change to both", (t) => {
  const c = config(t);
  mkdirSync(c.codex);
  writeFileSync(join(c.codex, "hooks.json"), "{ broken");
  assert.equal(c.run().code, 2);
  assert.ok(!existsSync(c.file));
});

test("hooks survive a Homebrew upgrade", (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "baton-brew-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const file = join(base, "Cellar/baton/0.1.0/dist/cli.js");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "");
  assert.equal(lasting(file), file, "no link, no change");
  mkdirSync(join(base, "opt"));
  symlinkSync("../Cellar/baton/0.1.0", join(base, "opt/baton"));
  assert.equal(lasting(file), join(base, "opt/baton/dist/cli.js"));
  assert.equal(lasting("/usr/local/bin/node"), "/usr/local/bin/node");
});
