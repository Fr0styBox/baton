import type { Block, Claim, Finding } from "../types.ts";
import { parseDeadline, plural } from "../text.ts";
import { claimsOf, finding, prose, type Check } from "./context.ts";

/** The same count quoted twice with different numbers. */
export const metrics: Check = (ctx) => {
  const groups = new Map<string, Claim[]>();
  for (const c of claimsOf(ctx, "metric")) {
    const key = `${c.meta.subject}|${c.meta.unit}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const out: Finding[] = [];
  for (const group of groups.values()) {
    const last = group.at(-1)!;
    // Two counts in one block are usually a deliberate before and after.
    const rival = group.find((c) => c.value !== last.value && c.block !== last.block);
    if (!rival) continue;
    out.push(finding("suspect", "metric.conflict", rival, `This gives ${rival.raw.split(" ")[0]} ${rival.meta.unit} for "${rival.meta.subject}", but line ${last.line} says ${last.raw.split(" ")[0]}.`));
  }
  return out;
};

const OUTSTANDING = /\b(?:open|to[- ]?do|pending|waiting|remaining|remains|outstanding|blocked|in progress|unmerged|what is next|next steps?)\b/i;
const ALL_DONE = /^\W*(?:all|everything|both|each)\b[^.;]{0,50}\b(?:merged|done|shipped|landed|closed|completed?|finished|resolved)\b|^\W*(?:done|(?:all )?merged)\b\s*(?:[.,:;]|\*\*|on\b|$)/i;
const NOT_ALL = /\b(?:except|apart from|but|once|when|until|unless|if|after)\b/i;

/**
 * A heading that promises open work, above a body that says it is finished.
 * "Open questions: none" is only an empty section.
 */
export const headings: Check = (ctx) => {
  const out: Finding[] = [];
  const blocks = prose(ctx);
  blocks.forEach((h, i) => {
    if (h.type !== "heading" || !OUTSTANDING.test(h.text) || ALL_DONE.test(h.text)) return;
    const body: Block[] = [];
    for (const b of blocks.slice(i + 1)) {
      if (b.type === "heading") break;
      body.push(b);
    }
    if (!body.length) return;
    const first = /^[^.;]*[.;]?/.exec(body[0].text)![0];
    const listed = body.filter((b) => /^\s*(?:[-*+]|\d+[a-z]?[.)])\s/.test(b.text));
    const doneItem = (b: Block) => /^\s*(?:[-*+]|\d+[a-z]?[.)])\s+(?:\[[xX]\]|~~|\W*(?:done|merged|shipped|fixed|completed)\b)/i.test(b.text);
    const said = ALL_DONE.test(first) && !NOT_ALL.test(first);
    const ticked = listed.length > 1 && listed.length === body.length && listed.every(doneItem);
    if (!said && !ticked) return;
    const title = h.text.replace(/^#+\s*/, "");
    out.push(finding("stale", "heading.stale", h, said
      ? `The heading "${title}" says work is outstanding, but line ${body[0].line} says it is finished.`
      : `The heading "${title}" says work is outstanding, but all ${plural(listed.length, "item")} under it are marked done.`));
  });
  return out;
};

/** A dated box that nobody ticked. */
export const checkboxes: Check = (ctx) => {
  const today = new Date(ctx.now.getFullYear(), ctx.now.getMonth(), ctx.now.getDate());
  const out: Finding[] = [];
  for (const c of claimsOf(ctx, "checkbox")) {
    const due = c.value === "open" ? parseDeadline(c.raw) : null;
    if (!due || due >= today) continue;
    const days = Math.round((today.getTime() - due.getTime()) / 86_400_000);
    out.push(finding("suspect", "checkbox.overdue", c, `This is still unticked, and its date passed ${plural(days, "day")} ago.`));
  }
  return out;
};
