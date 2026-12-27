import type { Claim, Finding } from "../types.ts";
import { advisoryState, refKey, type RefState } from "../github.ts";
import { claimsOf, finding, type Check, type Context } from "./context.ts";

type Asserted = "open" | "merged" | "closed" | "draft";

/**
 * What the text says about a reference, or null when it says nothing clear.
 *
 * Looks at the words right after the number first ("#12 merged 24 Dec"), then
 * right before it ("merged #12"), then at a heading such as "Open PRs". A
 * state word further away usually belongs to something else.
 */
export function assertedState(c: Claim): Asserted | null {
  const after = c.after.replace(/^\S*?[`)\]]+/, "").split(/#\d|GHSA-|https?:/)[0].slice(0, 48);
  const before = c.before.replace(/https?:\S*$/, "").slice(-48);
  if (/\b(?:once|when|until|after|before|if|unless|whether)\b[^,]*$/i.test(before)) return null;
  // "At the original handoff, PR #22 was open" was true then and still is.
  if (/\b(?:at the (?:time|original)|back then|originally)\b/i.test(c.before)) return null;

  const next = /^[\s*_`,:()—–-]*(?:(?:is|are|was|were|has|have|been|still|now|already|currently|remains?|got)\s+)*(not (?:yet )?merged|unmerged|merged|closed|open|draft|(?:awaiting|waiting (?:for|on)|needs|in|under) review|ready to merge)\b(?!\s+(?:a|an|the|one|it|by|if|when|once|after)\b(?!\s*\w*\s*(?:owner|\d)))/i.exec(after);
  const prior = /\b(merged|open|closed|draft)\s+(?:(?:prs?|pull requests?|issues?)\s*)?(?:#\d+\s*(?:,|and)\s*)*[(*_`]*$/i.exec(before);
  // "The draft PR #3 was closed", and "draft PR #63 opened", which is an event.
  if (!next && prior) {
    const later = /\b(?:was|were|is|been|since|then|later|now)\s+(merged|closed)\b/i.exec(c.after);
    if (later) return later[1].toLowerCase() as Asserted;
    if (/^[\s`*_)]*(?:was |were )?(?:opened|created|raised)\b/i.test(after)) return null;
  }
  // "#10 (Open Gate black strip)" is a title.
  const title = next && /^[A-Z]/.test(next[1]) && /^\s+[A-Z]/.test(after.slice(next[0].length));
  const word = (title ? "" : next?.[1] ?? prior?.[1] ?? "").toLowerCase();

  if (/^merged|^closed|^draft/.test(word)) return word as Asserted;
  if (word) return "open";
  // A heading speaks for the item itself, not for others the item mentions.
  const earlier = [...c.block.text.slice(0, c.at).matchAll(/#(\d+)/g)].some((m) => m[1] !== c.value);
  const heading = c.block.heading;
  if (!earlier && /^(?:open|pending|unmerged)\s+(?:prs?|pull requests?|issues?)\b/i.test(heading) && !/\b(?:merged|closed|done)\b/i.test(c.block.text)) return "open";
  return null;
}

function resolve(ctx: Context, c: Claim, self: { owner: string; repo: string } | null) {
  const elsewhere = c.meta.rowRepo && c.meta.rowRepo.toLowerCase() !== self?.repo.toLowerCase();
  if (!c.meta.owner && elsewhere) return undefined;
  // "Plugin PR #2" is in the plugin's repo.
  if (!c.meta.owner && /\b(?:plugin|upstream|fork|sdk|library|backend|frontend|server|client|app|sibling|other|their)(?:'s)?(?: repo)? (?:pr|pull request|issue)s?\s*$/i.test(c.before)) return undefined;
  const owner = c.meta.owner ?? self?.owner;
  const repo = c.meta.repo ?? self?.repo;
  return owner && repo ? ctx.github?.refs.get(refKey(owner, repo, c.value)) : undefined;
}

const kind = (s: RefState) => (s.type === "PullRequest" ? "PR" : "Issue");

/** A PR or issue described as open when it merged, or the other way round. */
export const refStates: Check = async (ctx) => {
  const self = await ctx.repo.slug();
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const c of claimsOf(ctx, "ref")) {
    if (c.meta.advisory) continue;
    const real = resolve(ctx, c, self);
    const said = assertedState(c);
    if (!real || !said) continue;
    // "[#36](https://…/issues/36)" names one issue twice.
    const key = `${c.line} ${c.value} ${said}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const agrees =
      said === "draft" ? real.state === "open" && real.draft
      // An issue is "merged" loosely when its fix is, so only PRs are held to it.
      : said === "merged" ? real.state === "merged" || (real.type === "Issue" && real.state === "closed")
      : said === "closed" ? real.state !== "open"
      : real.state === "open";
    if (agrees) continue;
    const now = real.state === "open" && real.draft ? "a draft" : real.state;
    out.push(finding("stale", "pr.state", c, `${kind(real)} ${c.meta.label} is described as ${said}, but it is ${now} on GitHub.`, `Its title is "${real.title}".`));
  }
  return out;
};

export const NO_REPLY =
  /\b(?:no (?:repl(?:y|ies)|response|answer|word)(?: yet| so far)?|(?:not|hasn'?t|haven'?t)(?: yet)? (?:replied|responded|answered)|(?:awaiting|waiting for) (?:an? )?(?:reply|response|answer))\b/i;

/** "No replies yet", when someone has replied. */
export const replies: Check = async (ctx) => {
  const self = await ctx.repo.slug();
  const out: Finding[] = [];
  for (const c of claimsOf(ctx, "ref")) {
    if (!NO_REPLY.test(c.sentence)) continue;
    if (c.meta.advisory) {
      ctx.skipped.add("Replies on security advisories: GitHub has no API for their comments, so check those by hand.");
      continue;
    }
    const real = resolve(ctx, c, self);
    if (!real) continue;
    const latest = real.replies.at(-1);
    if (latest) out.push(finding("stale", "reply.received", c, `This says there is no reply on ${c.meta.label}, but ${latest.login} replied on ${latest.at.slice(0, 10)}.`));
    else if (real.state !== "open") out.push(finding("stale", "reply.received", c, `This says there is no reply on ${c.meta.label}, but it is now ${real.state}.`));
  }
  return out;
};

export const NO_PULL = /\b(?:no (?:open )?(?:pr|pull request)(?: is| has been)?(?: yet| open(?:ed)?| so far|(?=\s*[.,;)]|$))|(?:pr|pull request)\s+(?:for\s+)?(?:is |has )?not (?:yet )?(?:been )?(?:open(?:ed)?|created|raised|made))\b/i;

/** "No PR yet" for a branch that has one open. */
export const pullOpened: Check = async (ctx) => {
  if (ctx.doc.kind !== "handoff" || !ctx.github?.openPulls) return [];
  const out: Finding[] = [];
  for (const c of claimsOf(ctx, "branch")) {
    if (!NO_PULL.test(c.sentence.trimEnd())) continue;
    const pull = ctx.github.openPulls.find((p) => p.branch === c.value);
    if (pull) out.push(finding("stale", "pr.opened", c, `This says ${c.value} has no PR, but #${pull.number} is open.`, `Its title is "${pull.title}".`));
  }
  return out;
};

/** A private advisory whose state has moved on. */
export const advisories: Check = async (ctx) => {
  if (!ctx.github) return [];
  const claims = claimsOf(ctx, "ref").filter((c) => c.meta.advisory && /\b(triage|draft)\b/i.test(c.sentence));
  const found = await Promise.all(
    claims.map(async (c) => {
      const said = /\b(triage|draft)\b/i.exec(c.sentence)![1].toLowerCase();
      const real = await advisoryState(c.meta.owner, c.meta.repo, c.value);
      return real && real !== said ? finding("stale", "advisory.state", c, `${c.value} is described as ${said}, but it is ${real} on GitHub.`) : null;
    }),
  );
  return found.filter((f) => f !== null);
};

/**
 * Open PRs that a handoff never mentions. A file that says which PRs are open
 * has missed one. A file that only cites PRs never promised a full list.
 */
export const unmentioned: Check = async (ctx) => {
  // An old entry naming the PR still counts as naming it.
  const refs = ctx.doc.claims.filter((c) => c.kind === "ref");
  if (ctx.doc.kind !== "handoff" || !ctx.github?.openPulls) return [];
  const self = await ctx.repo.slug();
  const own = refs.filter((c) => !c.meta.owner || (c.meta.owner === self?.owner && c.meta.repo === self?.repo));
  if (!own.length) return [];
  const named = new Set(own.map((c) => c.value));
  const missing = ctx.github.openPulls.filter((p) => !p.bot && !named.has(String(p.number)));
  if (!missing.length) return [];
  const some = missing.slice(0, 4);
  const listed = own.some((c) => !c.block.past && ["open", "draft"].includes(assertedState(c) ?? ""));
  return [finding(listed ? "suspect" : "note", "pr.unmentioned", { line: 1 }, `Open on GitHub but not mentioned here: ${some.map((p) => `#${p.number}`).join(", ")}${missing.length > 4 ? `, and ${missing.length - 4} more` : ""}.`, `${some.map((p) => `#${p.number} "${p.title}"`).join(", ")}.`)];
};
