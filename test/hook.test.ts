import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { filesInCommand, filesInPatch } from "../src/hook.ts";
import { sandbox } from "./helpers.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

/** A repo with a commit, and a hook with its own memory. */
function setUp(t: TestContext) {
  const s = sandbox(t);
  s.write("a.txt", "x\n");
  s.git("add", "-A");
  s.git("commit", "-qm", "Start");
  const TMPDIR = mkdtempSync(join(tmpdir(), "baton-memory-"));
  t.after(() => rmSync(TMPDIR, { recursive: true, force: true }));
  const raw = (input: string, entry = "cli") =>
    // Away from this repo, whose own handoff may be out of date.
    execFileSync(process.execPath, [cli, "hook"], { input, cwd: tmpdir(), encoding: "utf8", env: { ...process.env, TMPDIR, CLAUDE_CODE_ENTRYPOINT: entry } });
  const said = (input: object, entry?: string): string => {
    const out = raw(JSON.stringify({ session_id: "s1", cwd: s.root, ...input }), entry);
    return out && JSON.parse(out).hookSpecificOutput.additionalContext;
  };
  const start = (input = {}) => said({ hook_event_name: "SessionStart", source: "startup", ...input });
  const tool = (tool_name: string, tool_input: object, more = {}) => said({ hook_event_name: "PostToolUse", tool_name, tool_input, ...more });
  return { ...s, raw, said, start, tool };
}

const GOOD = "# Handoff\n\nThe work is described in `a.txt`.\n";
const BAD = "# Handoff\n\nRead [the plan](deadbee1.md) first.\n";

test("session start: speaks only when a claim is wrong, and never fails", (t) => {
  const s = setUp(t);
  s.write("HANDOFF.md", GOOD);
  assert.equal(s.start(), "");
  s.write("HANDOFF.md", BAD);
  assert.equal(s.said({ hook_event_name: "SessionStart" }, "sdk-cli"), "", "a scripted run has nobody to ask");
  assert.match(s.start(), /1 claim looks out of date/);
  assert.equal(s.raw("not json"), "");
  assert.equal(s.raw(""), "");
});

test("reading a handoff warns, even from a session that started elsewhere", (t) => {
  const s = setUp(t);
  const file = s.write("HANDOFF.md", BAD);
  const text = s.tool("Read", { file_path: file }, { cwd: tmpdir() });
  assert.match(text, /the file you just opened or changed/);
  assert.match(text, /deadbee1/);
});

test("the same warning is given once a session", (t) => {
  const s = setUp(t);
  const file = s.write("HANDOFF.md", BAD);
  assert.match(s.start(), /deadbee1/);
  assert.equal(s.tool("Read", { file_path: file }), "", "session start already said it");
  s.write("HANDOFF.md", `Intro.\n\n${BAD}`);
  assert.equal(s.tool("Edit", { file_path: file }), "", "moving a line does not make it new");
  assert.match(s.tool("Read", { file_path: file }, { session_id: "s2" }), /deadbee1/, "another session has not heard it");
  assert.match(s.tool("Read", { file_path: file }, { agent_id: "a1" }), /deadbee1/, "nor has a subagent");
  assert.equal(s.start({ source: "compact" }), "");
  assert.match(s.tool("Read", { file_path: file }), /deadbee1/, "compacting forgets it");
});

test("an edit reports only what is new", (t) => {
  const s = setUp(t);
  const file = s.write("HANDOFF.md", BAD);
  s.tool("Read", { file_path: file });
  s.write("HANDOFF.md", `${BAD}\nRead [the plan](gone.md) first.\n`);
  const text = s.tool("Edit", { file_path: file });
  assert.match(text, /gone\.md/);
  assert.doesNotMatch(text, /deadbee1/);
  assert.match(text, /If you wrote one of these lines in this session, correct it now/);
  assert.match(text, /unless the user gave you its wording/);
});

test("files that are not a handoff, or not yours, are left alone", (t) => {
  const s = setUp(t);
  assert.equal(s.tool("Read", { file_path: s.write("notes.md", BAD) }), "");
  assert.equal(s.tool("Read", { file_path: s.write("node_modules/x/HANDOFF.md", BAD) }), "");
  assert.equal(s.tool("Read", { file_path: join(s.root, "none/HANDOFF.md") }), "");
  assert.equal(s.tool("Bash", { command: "npm test" }), "");
});

test("a shell command that names a handoff counts", (t) => {
  const s = setUp(t);
  s.write("HANDOFF.md", BAD);
  assert.match(s.tool("Bash", { command: `cd ${s.root} && cat HANDOFF.md | head -5` }, { cwd: tmpdir() }), /deadbee1/);
});

test("finds the files in a command", (t) => {
  const s = sandbox(t);
  const top = s.write("HANDOFF.md", "x");
  const sub = s.write("sub/AGENTS.md", "x");
  const from = (command: string, cwd = s.root) => filesInCommand(command, cwd);
  assert.deepEqual(from("sed -n 1,9p HANDOFF.md"), [top]);
  assert.deepEqual(from("cat HANDOFF.md; cd sub && cat AGENTS.md"), [top, sub]);
  assert.deepEqual(from(`python3 -c "open('sub/AGENTS.md').read()"`), [sub]);
  assert.deepEqual(from(`git -C ${s.root}/sub log -- AGENTS.md`, homedir()), [sub]);
  assert.deepEqual(from("git show main:HANDOFF.md; ls"), []);
});

test("Codex: patches count, scripted runs and other machines do not", (t) => {
  const s = setUp(t);
  s.write("HANDOFF.md", BAD);
  const patch = { command: "*** Begin Patch\n*** Update File: HANDOFF.md\n@@\n-a\n+b\n*** End Patch" };
  const session = (source: unknown) => s.write("session.jsonl", `${JSON.stringify({ type: "session_meta", payload: { source } })}\n{}\n`);
  assert.equal(s.tool("apply_patch", patch, { transcript_path: session("exec") }), "");
  assert.equal(s.tool("apply_patch", patch, { transcript_path: null }), "");
  assert.equal(s.tool("apply_patch", patch, { tool_target_is_remote: true }), "");
  assert.match(s.tool("apply_patch", patch, { transcript_path: session("vscode") }), /deadbee1/);
});

test("finds the files in a patch", () => {
  const patch = "*** Begin Patch\n*** Add File: a b/HANDOFF.md\n+*** Update File: quoted.md\n*** Update File: old.md\n*** Move to: /x/AGENTS.md\n*** Delete File: gone.md\n*** End Patch";
  assert.deepEqual(filesInPatch(patch, "/r"), ["/r/a b/HANDOFF.md", "/r/old.md", "/x/AGENTS.md"]);
});

test("Codex: a command run in another folder is still found", (t) => {
  const s = setUp(t);
  s.write("HANDOFF.md", BAD);
  const call = (input: string) => JSON.stringify({ type: "response_item", payload: { type: "custom_tool_call", name: "exec", input } });
  const log = (...lines: string[]) => s.write("session.jsonl", ['{"type":"session_meta","payload":{"source":"cli"}}', ...lines, '{"type":"event"}', ""].join("\n"));
  const read = (transcript_path: string) => s.tool("Bash", { command: "cat HANDOFF.md" }, { cwd: tmpdir(), transcript_path });
  const here = call(`await tools.exec_command({cmd: "cat HANDOFF.md", workdir: "${s.root}"})`);
  assert.equal(read(log(here, call('await tools.exec_command({cmd: "ls"})'))), "", "only the latest call counts");
  assert.match(read(log(here)), /deadbee1/);
});
