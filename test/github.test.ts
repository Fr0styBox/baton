import assert from "node:assert/strict";
import { test } from "node:test";
import { assertedState, pullOpened, refStates, replies, unmentioned } from "../src/checks/github.ts";
import type { Context } from "../src/checks/context.ts";
import { branches } from "../src/checks/repo.ts";
import { readGitHub } from "../src/github.ts";
import { openRepo } from "../src/git.ts";
import { sandbox } from "./helpers.ts";
import { extractClaims, readBlocks } from "../src/parse.ts";

const me = { login: "me", __typename: "User" };
const them = { login: "maintainer", __typename: "User" };
const bot = { login: "stale", __typename: "Bot" };
const issue = (state: string, comments: object[] = [], author = me) => ({
  __typename: "Issue", title: "T", createdAt: "2026-12-20T00:00:00Z", author, issueState: state, comments: { nodes: comments },
});
const pull = (state: string, isDraft = false) => ({
  __typename: "PullRequest", title: "T", createdAt: "2026-12-20T00:00:00Z", author: me, isDraft, pullState: state, comments: { nodes: [] }, reviews: { nodes: [] },
});

function context(text: string, nodes: Record<string, object>): Context {
  const github = readGitHub(
    { data: { viewer: { login: "me" }, r0: { ...nodes, pullRequests: { nodes: [] } } } },
    [{ owner: "acme", repo: "app", numbers: new Set(Object.keys(nodes).map((n) => n.slice(1))) }],
    0,
  );
  const blocks = readBlocks(text);
  return {
    doc: { file: "/x/HANDOFF.md", kind: "handoff", source: text, blocks, claims: extractClaims(blocks) },
    repo: { slug: async () => ({ owner: "acme", repo: "app" }) } as unknown as Context["repo"],
    others: [], folders: [], github, now: new Date(), skipped: new Set(),
  };
}

const said = (text: string) => extractClaims(readBlocks(text)).filter((c) => c.kind === "ref").map(assertedState);

test("reads the state next to the number, and nothing further away", () => {
  assert.deepEqual(said("PR #12 merged 24 Dec."), ["merged"]);
  assert.deepEqual(said("PR #12 is still open."), ["open"]);
  assert.deepEqual(said("**PR #12** is not merged."), ["open"]);
  assert.deepEqual(said("Merged #12."), ["merged"]);
  assert.deepEqual(said("## Open PRs\n\n- #12 the parser"), ["open"]);
  assert.deepEqual(said("## Open PRs\n\n- #12 merged"), ["merged"]);
  assert.deepEqual(said("## Open issues\n\n- #36 overlap. Partly fixed by #42."), ["open", null]);
  assert.deepEqual(said("Once #12 is merged, delete it."), [null]);
  assert.deepEqual(said("Watch #12 for replies; open a PR only if they ask."), [null]);
  assert.deepEqual(said("The draft PR #3 (`ci: a build`) was closed during cleanup."), ["closed"]);
  assert.deepEqual(said("Pushed the branch; draft PR #63 opened."), [null]);
  assert.deepEqual(said("Current work is in draft PR #19."), ["draft"]);
  assert.deepEqual(said("Advisory in triage. See #12."), [null]);
  assert.deepEqual(said("Issue #10 (Open Gate black strip): fixed."), [null]);
  assert.deepEqual(said("PR #10 OPEN, base `main`."), ["open"]);
});

test("a PR described as open that merged", async () => {
  const [f] = await refStates(context("PR #12 is open.", { n12: pull("MERGED") }));
  assert.equal(f.rule, "pr.state");
  assert.match(f.message, /described as open, but it is merged/);
  assert.deepEqual(await refStates(context("PR #12 is open.", { n12: pull("OPEN") })), []);
  assert.deepEqual(await refStates(context("PR #12 merged.", { n12: pull("MERGED") })), []);
  assert.equal((await refStates(context("PR #12 merged.", { n12: pull("CLOSED") }))).length, 1);
});

test("a table with a repo column says whose PR it is", async () => {
  const row = (repo: string) => context(`| Repo | State |\n|---|---|\n| ${repo} | PR #3 merged |`, { n3: pull("OPEN") });
  assert.equal((await refStates(row("app"))).length, 1);
  assert.equal((await refStates(row("`other`"))).length, 0);
  assert.equal((await refStates(context("| Step | State |\n|---|---|\n| other | PR #3 merged |", { n3: pull("OPEN") }))).length, 1);
});

test("a PR of the plugin is not a PR of this repo", async () => {
  assert.equal((await refStates(context("Plugin PR #2 (merged).", { n2: pull("CLOSED") }))).length, 0);
  assert.equal((await refStates(context("The PR #2 (merged).", { n2: pull("CLOSED") }))).length, 1);
});

test("a linked number is reported once", async () => {
  const text = "## Open issues\n\n- [#36](https://github.com/acme/app/issues/36) overlap";
  assert.equal((await refStates(context(text, { n36: issue("CLOSED") }))).length, 1);
});

test("no replies yet: quiet while true, flagged once someone answers", async () => {
  const text = "No replies yet: #5.";
  const mine = { author: me, createdAt: "2026-12-24T00:00:00Z" };
  const theirs = { author: them, createdAt: "2026-12-25T00:00:00Z" };
  assert.deepEqual(await replies(context(text, { n5: issue("OPEN") })), []);
  assert.deepEqual(await replies(context(text, { n5: issue("OPEN", [mine], them) })), [], "their issue, my comment last");
  assert.deepEqual(await replies(context(text, { n5: issue("OPEN", [{ ...theirs, author: bot }]) })), [], "bots do not count");
  const [f] = await replies(context(text, { n5: issue("OPEN", [mine, theirs]) }));
  assert.match(f.message, /maintainer replied on 2026-12-25/);
  assert.equal((await replies(context(text, { n5: issue("CLOSED") })))[0].rule, "reply.received");
});

test("a failed answer from GitHub is not an empty one", () => {
  assert.equal(readGitHub({ errors: [{}] }, [], -1), null);
});

test("an open PR left out is only a problem in a file that lists open PRs", async () => {
  const severity = async (text: string) => {
    const ctx = context(text, { n12: pull("OPEN") });
    ctx.github!.openPulls = [{ number: 30, title: "New", createdAt: "2026-12-20T00:00:00Z", bot: false, branch: "feat/new" }];
    return (await unmentioned(ctx)).map((f) => f.severity);
  };
  assert.deepEqual(await severity("PR #12 is open."), ["suspect"]);
  assert.deepEqual(await severity("## Open PRs\n\n- #12 the parser"), ["suspect"]);
  assert.deepEqual(await severity("The parser came from #12."), ["note"]);
  assert.deepEqual(await severity("#12 is open. So is #30."), []);
});

test("no PR yet, once the branch has one", async () => {
  const found = async (text: string, branch = "feat/new") => {
    const ctx = context(text, { n12: pull("OPEN") });
    ctx.github!.openPulls = [{ number: 30, title: "New", createdAt: "2026-12-20T00:00:00Z", bot: false, branch }];
    return (await pullOpened(ctx)).map((f) => f.message);
  };
  assert.deepEqual(await found("`feat/new` is pushed, no PR yet."), ["This says feat/new has no PR, but #30 is open."]);
  assert.equal((await found("A PR for `feat/new` is not opened.")).length, 1);
  assert.deepEqual(await found("`feat/new` is pushed, no PR yet.", "feat/other"), []);
  assert.deepEqual(await found("`feat/new` has no PR comments left to answer."), []);
  assert.deepEqual(await found("`feat/new` is in PR #30."), []);
});

test("a squash-merged branch is known by its PR", async (t) => {
  const s = sandbox(t);
  s.git("commit", "-q", "--allow-empty", "-m", "Start");
  const from = (login: string, state: string) => ({ number: 12, state, headRepositoryOwner: { login } });
  const found = async (pulls: object[], text = "The work is on branch `feat/checkout`.") => {
    const ctx = context(text, {});
    ctx.repo = openRepo(s.root, false);
    ctx.github = readGitHub({ data: { viewer: { login: "me" }, r0: { b0: { nodes: pulls } } } }, [{ owner: "acme", repo: "app", numbers: new Set() }], 0, ["feat/checkout"], "acme");
    return (await branches(ctx)).filter((f) => f.severity !== "note").map((f) => f.message);
  };
  assert.deepEqual(await found([from("acme", "MERGED")]), ["Branch feat/checkout is gone. PR #12, which came from it, was merged."]);
  assert.deepEqual(await found([from("acme", "CLOSED")]), ["Branch feat/checkout is gone. PR #12, which came from it, was closed without merging."]);
  assert.deepEqual(await found([from("stranger", "MERGED")]), [], "the same name in somebody else's fork");
  assert.deepEqual(await found([from("acme", "MERGED")], "Merged `feat/checkout` last week."), []);
  assert.deepEqual(await found([]), []);
});

test("whose repo it is: ssh aliases, and the original behind a fork", async (t) => {
  const s = sandbox(t);
  const slug = () => openRepo(s.root, false).slug();
  assert.equal(await slug(), null);
  s.git("remote", "add", "origin", "git@github.com-work:me/app.git");
  assert.deepEqual(await slug(), { owner: "me", repo: "app" });
  s.git("remote", "add", "upstream", "https://github.com/acme/app");
  s.git("config", "remote.upstream.gh-resolved", "base");
  assert.deepEqual(await slug(), { owner: "acme", repo: "app" });
  assert.deepEqual(await openRepo(s.root, false).origin(), { owner: "me", repo: "app" });
  s.git("config", "remote.upstream.gh-resolved", "other/thing");
  assert.deepEqual(await slug(), { owner: "other", repo: "thing" });
});
