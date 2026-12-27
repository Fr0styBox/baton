import type { Block } from "./types.ts";
import { parseDate } from "./text.ts";

/** A section that is a record by name, whatever dates it holds. */
const RECORD = /\b(?:(?:activity|change|fix|session|work|progress|dev|decision)[ -]?logs?|changelog|histor(?:y|ical)|archived?)\b|(?:^|[-–—(:]\s*)(?:previous|earlier|past|prior) sessions?\b|\brelease (?:summary|notes)\b|^\W*(?:completed|shipped|finished|done|what (?:was|we|i) (?:done|did|changed|shipped|built|fixed))\b/i;
const DATE_FIRST = /^\W*(?:\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\.?,?\s+\d{4}|[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})\b/;
const ITEM = /^(\s*)(?:(?:[-*+]|\d+[a-z]?[.)])\s+(?!\[[ xX]\])|\|)(.*)/s;

interface Entry {
  /** Blocks from `start` up to, not including, `end`. */
  start: number;
  end: number;
  date: Date | null;
}

const level = (b: Block) => (b.type === "heading" ? /^#+/.exec(b.text)![0].length : 0);

/**
 * Mark the entries of a log that newer entries have replaced.
 *
 * "Work is on branch x" under a heading from May was true in May. Reporting it
 * as out of date is noise, so only the newest entry is held to today's repo.
 */
export function markPast(blocks: Block[]): void {
  const cover = (from: number, to: number) => {
    for (let i = from; i < to; i++) blocks[i].past = true;
  };

  // Headings with the same level under the same parent are one group.
  const groups: Entry[][] = [];
  const open: { level: number; group: Entry[] }[] = [];
  blocks.forEach((b, i) => {
    const at = level(b);
    if (!at) return;
    while (open.length && open.at(-1)!.level > at) open.pop();
    if (open.at(-1)?.level !== at) {
      const group: Entry[] = [];
      groups.push(group);
      open.push({ level: at, group });
    }
    const next = blocks.findIndex((n, j) => j > i && level(n) > 0 && level(n) <= at);
    const end = next < 0 ? blocks.length : next;
    const title = b.text.replace(/^#+\s*/, "");
    if (at > 1 && RECORD.test(title)) cover(i, end);
    open.at(-1)!.group.push({ start: i, end, date: parseDate(title) });
  });
  for (const group of groups) {
    const dated = group.filter((e) => e.date);
    // "Decisions (20 Dec)" beside "State (24 Dec)" are two current sections. So
    // unless headings open with the date, a log needs three, in date order.
    const opens = dated.filter((e) => DATE_FIRST.test(blocks[e.start].text.replace(/^#+\s*/, "")));
    if (opens.length >= 2 || (dated.length >= 3 && inOrder(dated, dated.length < 6 ? 0 : 0.1))) replaced(group, cover);
    // Section after section with its own "Branch: x" line is a log with no dates.
    // Nothing says which entry is newest, so none of them is held to today.
    else {
      const entries = group.filter((e) => blocks.slice(e.start + 1, e.end).some((b) => b.type === "text" && /^\W*branch\W*:/i.test(b.text)));
      if (entries.length >= 4) for (const e of entries) cover(e.start, e.end);
    }
  }

  // Paragraphs that open in bold and hold a date, one per session, newest first.
  let leads: Entry[] = [];
  const closeLeads = (end: number) => {
    if (leads.length) leads.at(-1)!.end = end;
    if (leads.length >= 5 && inOrder(leads, 0.1)) replaced(leads, cover);
    leads = [];
  };
  blocks.forEach((b, i) => {
    if (b.type === "heading") return closeLeads(i);
    const date = b.type === "text" && /^>?\s*\*\*/.test(b.text) ? parseDate(b.text.slice(0, 300).replace(/\n>?\s*/g, " ")) : null;
    if (!date) return;
    if (leads.length) leads.at(-1)!.end = i;
    leads.push({ start: i, end: i + 1, date });
  });
  closeLeads(blocks.length);

  // Lists and tables whose items open with a date, within one section.
  let list: Entry[] = [];
  let indent = -1;
  const close = (end: number) => {
    if (list.length) list.at(-1)!.end = end;
    if (list.length >= 3) replaced(list, cover);
    [list, indent] = [[], -1];
  };
  blocks.forEach((b, i) => {
    if (b.type === "heading") return close(i);
    const m = b.type === "text" ? ITEM.exec(b.text) : null;
    const date = m && DATE_FIRST.test(m[2]) ? parseDate(m[2]) : null;
    const depth = m ? m[1].length : /^\s*/.exec(b.text)![0].length;
    if (date && (indent < 0 || depth === indent)) {
      if (list.length) list.at(-1)!.end = i;
      list.push({ start: i, end: i + 1, date });
      indent = depth;
    } else if (list.length && depth <= indent) close(i);
  });
  close(blocks.length);
}

/** Dates that only rise or only fall, bar a share of slips, and are not all one day. */
function inOrder(dated: Entry[], slips = 0): boolean {
  const steps = dated.slice(1).map((e, i) => Math.sign(e.date!.getTime() - dated[i].date!.getTime()));
  const [up, down] = [1, -1].map((s) => steps.filter((x) => x === s).length);
  return up + down > 0 && Math.min(up, down) <= Math.ceil(steps.length * slips);
}

/** Cover every entry but the newest, and undated ones between two old ones. */
function replaced(group: Entry[], cover: (from: number, to: number) => void): void {
  const dated = group.filter((e) => e.date);
  const newest = Math.max(...dated.map((e) => e.date!.getTime()));
  const top = dated.filter((e) => e.date!.getTime() === newest);
  // Several entries on one day: the current one is at the end being added to.
  const current = dated[0].date! >= dated.at(-1)!.date! ? top[0] : top.at(-1)!;
  const old = new Set(dated.filter((e) => e !== current));
  group.forEach((e, i) => {
    if (e === current) return;
    const before = group.slice(0, i).findLast((x) => x.date);
    const after = group.slice(i + 1).find((x) => x.date);
    if (old.has(e) || (!e.date && before && after && old.has(before) && old.has(after))) cover(e.start, e.end);
  });
}
