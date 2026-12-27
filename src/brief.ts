import type { Repo } from "./git.ts";
import { fetchGitHub } from "./github.ts";
import { landedSince } from "./checks/repo.ts";
import { readDoc } from "./check.ts";
import { plural } from "./text.ts";
import { relative } from "node:path";

/**
 * The true state of the repo, printed as markdown to paste into a handoff.
 * It only prints. Writing the handoff stays with the person who owns it.
 */
export async function brief(repo: Repo, handoff: string | null): Promise<string> {
  const [branch, head, main, dirty, slug] = await Promise.all([
    repo.branch(), repo.text(["log", "-1", "--format=%h %s (%cs)"]), repo.mainline(), repo.dirty(), repo.slug(),
  ]);
  const out = [`- Branch \`${branch || "detached"}\`, HEAD ${head || "has no commits"}`];

  const upstream = await repo.text(["rev-parse", "--abbrev-ref", "@{upstream}"]);
  const diff = async (against: string) => {
    const [behind, ahead] = (await repo.text(["rev-list", "--left-right", "--count", `${against}...HEAD`])).split(/\s+/).map(Number);
    return `${ahead || 0} ahead of and ${behind || 0} behind \`${against}\``;
  };
  if (upstream) out.push(`- ${await diff(upstream)}`);
  else if (branch) out.push(`- \`${branch}\` has no upstream, so it is not pushed`);
  if (branch && main !== branch && main !== upstream && main !== "HEAD") out.push(`- ${await diff(main)}`);

  const shown = dirty.slice(0, 8).map((d) => `\`${d.path}\``).join(", ");
  out.push(dirty.length ? `- ${plural(dirty.length, "uncommitted path")}: ${shown}${dirty.length > 8 ? ", …" : ""}` : "- Working tree clean");

  const trees = (await repo.text(["worktree", "list", "--porcelain"])).split("\n\n").length - 1;
  if (trees > 0) out.push(`- ${plural(trees, "other worktree")}`);

  if (repo.online && slug) {
    const facts = await fetchGitHub([], slug);
    if (!facts?.openPulls) out.push("- Open PRs: could not ask GitHub");
    else if (!facts.openPulls.length) out.push("- No open PRs");
    else for (const p of facts.openPulls) out.push(`- Open PR #${p.number}: ${p.title}`);
    if (facts?.release) out.push(`- Latest release ${facts.release}`);
  }

  if (handoff) {
    const landed = await landedSince({ doc: await readDoc(handoff), repo });
    out.push(`\n${plural(landed.length, "commit")} since ${relative(repo.root, handoff)} was last written${landed.length ? ":" : "."}`);
    for (const l of landed.slice(0, 12)) out.push(`- ${l.sha.slice(0, 7)} ${l.subject}`);
    if (landed.length > 12) out.push(`- and ${landed.length - 12} more`);
  }
  return out.join("\n");
}
