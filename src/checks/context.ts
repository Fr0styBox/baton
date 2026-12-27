import { relative } from "node:path";
import type { Claim, ClaimKind, Doc, Finding, Severity } from "../types.ts";
import type { Repo } from "../git.ts";
import type { GitHubFacts } from "../github.ts";
import { GONE, sentenceAt, withoutCode } from "../text.ts";

export interface Context {
  doc: Doc;
  repo: Repo;
  /** Other repos on this machine that the file points at by absolute path. */
  others: Repo[];
  /** Absolute folders the file mentions, where bare file names may live. */
  folders: string[];
  github: GitHubFacts | null;
  now: Date;
  skipped: Set<string>;
}

export type Check = (ctx: Context) => Promise<Finding[]> | Finding[];

/** Claims about today. Old log entries are left out. */
export const claimsOf = (ctx: Context, kind: ClaimKind): Claim[] => ctx.doc.claims.filter((c) => c.kind === kind && !c.block.past);

export const finding = (severity: Severity, rule: string, at: { line: number }, message: string, detail?: string): Finding => ({
  severity,
  rule,
  line: at.line,
  message,
  ...(detail ? { detail } : {}),
});

/**
 * Whether a line was written after a commit, or in it. Drift is the repo
 * changing after the text. Whoever wrote "`old/` held the rest" after `old/` was
 * deleted knew that it was gone.
 */
export async function knewOf(ctx: Context, line: number, sha: string): Promise<boolean> {
  const self = relative(ctx.repo.root, ctx.doc.file);
  if (self.startsWith("..")) return false;
  const text = ctx.doc.source.split(/\r?\n/)[line - 1].trim();
  // Until the line is committed, nobody can tell when it was written.
  if (!(await ctx.repo.linesAt("HEAD", self)).has(text)) return false;
  return !(await ctx.repo.linesAt(`${sha}^`, self)).has(text);
}

/** Every block of prose, old log entries included: evidence, not claims. */
export const allProse = (ctx: Context) => ctx.doc.blocks.filter((b) => !b.ignored && b.type !== "code");

/** Blocks of prose that describe today. */
export const prose = (ctx: Context) => allProse(ctx).filter((b) => !b.past);

/**
 * The text already says this thing is gone: in the same sentence, in a next
 * sentence that points back ("Both were removed"), or in the next table cell.
 */
export function saysGone(c: Claim): boolean {
  if (GONE.test(c.sentence)) return true;
  const text = withoutCode(c.block.text);
  const [, end] = sentenceAt(text, c.at);
  const next = text.slice(end, sentenceAt(text, end + 1)[1]);
  if (/^\s*\|/.test(text)) return GONE.test(next);
  return /^[\s*_]*(?:both|all|it|they|these|this|that)\b/i.test(next) && GONE.test(next);
}
