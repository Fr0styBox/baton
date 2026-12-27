import assert from "node:assert/strict";
import { test } from "node:test";
import { readBlocks } from "../src/parse.ts";
import { rules, sampleRepo } from "./helpers.ts";

/** The first word of each block that is read as history. */
const past = (text: string) => readBlocks(text).filter((b) => b.past).map((b) => /\b[a-z]\w*/.exec(b.text)?.[0]);

test("history: only the newest entry of a dated log describes today", () => {
  const entry = (date: string, word: string) => `## ${date} Delta\n\n${word}\n\n`;
  assert.deepEqual(past(entry("2026-12-03", "one") + entry("2026-12-02", "two") + entry("2026-12-01", "three")), [undefined, "two", undefined, "three"]);
  // Oldest first: the last entry is the current one.
  assert.deepEqual(past("## 1 Dec 2026\n\none\n\n## 2 Dec 2026\n\ntwo\n\n## 3 Dec 2026\n\nthree"), [undefined, "one", undefined, "two"]);
  // Two entries on the newest day, newest first.
  assert.deepEqual(past("## 2026-12-03\n\none\n\n## 2026-12-03\n\ntwo\n\n## 2026-12-01\n\nthree"), [undefined, "two", undefined, "three"]);
});

test("history: sections inside and between old entries are old too", () => {
  const text = "## 2026-12-01\n\none\n\n### detail\n\ntwo\n\n## between\n\nthree\n\n## 2026-12-02\n\nfour\n\n## 2026-12-03\n\nfive\n\n## next\n\nsix";
  assert.deepEqual(past(text), [undefined, "one", "detail", "two", "between", "three", undefined, "four"]);
});

test("history: dates on ordinary sections do not make a log", () => {
  assert.deepEqual(past("# Handoff, 24 Dec 2026\n\none\n\n## State (24 Dec 2026)\n\ntwo\n\n## Decisions (20 Dec 2026)\n\nthree"), []);
  // Three dated sections in no order are still not a log. In order, they are.
  assert.deepEqual(past("## Decided, 27 Dec 2026\n\none\n\n## Audit, 26 Dec 2026\n\ntwo\n\n## Trial, 27 Dec 2026\n\nthree"), []);
  assert.deepEqual(past("## Deploy (26 Dec 2026)\n\none\n\n## Triage, 26 Dec 2026\n\ntwo\n\n## Batch (25 Dec 2026)\n\nthree").filter(Boolean).length, 2);
});

test("history: dated list items, and sections named as a log", () => {
  assert.deepEqual(past("- **2026-12-03** one\n- **2026-12-02 (x)** two\n  - nested\n- **2026-12-01** three"), ["x", "nested", "three"]);
  assert.deepEqual(past("## 7. Activity log (newest first)\n\n- one\n\n## Next\n\ntwo"), ["log", "one"]);
  assert.deepEqual(past("## Diagram (commit 1) - PREVIOUS SESSION\n\none\n\n## State from the previous session\n\ntwo"), ["commit", "one"]);
  assert.deepEqual(past("- [ ] 2026-12-01 one\n- [ ] 2026-12-02 two\n- [ ] 2026-12-03 three"), [], "deadlines, not a log");
});

test("history: old entries raise nothing, and the report says so", async (t) => {
  const s = sampleRepo(t);
  const line = "Work is on branch `feat/live-demos`, in `web/runs/ninth`.";
  const old = `## 2026-12-03\n\nAll good.\n\n## 2026-12-02\n\n${line}\n\n## 2026-12-01\n\n${line}\n`;
  assert.deepEqual(rules(await s.check(old)), []);
  // The same words in the newest entry are about today.
  assert.deepEqual(rules(await s.check(old.replace("All good.", line))), ["branch.missing", "path.missing"]);
});

test("bold paragraphs with dates, newest first, are a log", () => {
  const lead = (day: number, name: string) => `> **${name} (2026-12-${day}).** On\n> branch ${name.toLowerCase()}.\n\n> More on ${name}.`;
  assert.deepEqual(past([lead(20, "A"), lead(19, "B"), lead(18, "C"), lead(17, "D"), lead(16, "E")].join("\n\n")).length, 8, "all but the newest and its second paragraph");
  assert.deepEqual(past([lead(20, "A"), lead(11, "B"), lead(18, "C")].join("\n\n")), []);
});

test("sections that each name their own branch are a log", () => {
  const entry = (name: string) => `## [${name}] 12:10, Codex -> team\nBranch: feat/${name.toLowerCase()}\n\n${name.toLowerCase()} works`;
  assert.equal(past(["Aa", "Bb", "Cc", "Dd"].map(entry).join("\n\n")).length, 12);
  assert.deepEqual(past(["Aa", "Bb"].map(entry).join("\n\n")), []);
});

test("a long run of dated sections may have one out of order", () => {
  const entry = (day: number, i: number) => `## Snapshot — 2026-12-${day}\n\n${"abcdefg"[i]}x`;
  assert.equal(past([20, 19, 18, 17, 16, 15, 14].map(entry).join("\n\n") + "\n\n## Phase (2026-12-15)\n\nhx").length, 14);
});

test("a section of finished work is a record", () => {
  assert.deepEqual(past("## Completed v1.3 checks\n\none\n\n## v1.0 release summary\n\ntwo\n\n## Next\n\nthree"), ["v1", "one", "v1", "two"]);
});
