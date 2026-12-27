import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture, sampleRepo } from "./helpers.ts";

test("finds the drift that was first found by hand", async (t) => {
  const s = sampleRepo(t);
  const text = fixture("drifted.md", s.main);
  const found = await s.check(text);
  const at = (rule: string) => found.filter((f) => f.rule === rule).map((f) => text.split("\n")[f.line - 1]);

  assert.match(at("heading.stale")[0], /^## Open PRs/);
  assert.match(at("branch.kept")[0], /Branches kept/);
  assert.match(at("metric.conflict")[0], /770 views/);
  assert.match(at("branch.missing")[0], /feat\/live-demos/);
  assert.equal(at("path.missing").length, 2, "the removed run and the deleted zip");
  assert.equal(found.length, 6, `nothing beyond the known drift: ${JSON.stringify(found, null, 1)}`);
});

test("a correct handoff gets no findings at all", async (t) => {
  const s = sampleRepo(t);
  assert.deepEqual(await s.check(fixture("clean.md", s.main), "HANDOFF.md", true), []);
});
