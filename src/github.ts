import { run } from "./git.ts";

export interface RefState {
  type: "PullRequest" | "Issue";
  state: "open" | "closed" | "merged";
  draft: boolean;
  title: string;
  /** People, other than you and bots, who commented after your last message. */
  replies: { login: string; at: string }[];
}

export interface OpenPull {
  number: number;
  title: string;
  createdAt: string;
  bot: boolean;
  /** The branch it comes from. */
  branch: string;
}

export interface GitHubFacts {
  refs: Map<string, RefState>;
  openPulls: OpenPull[] | null;
  /** The newest PR from each branch that was asked about. */
  pullFrom: Map<string, { number: number; state: RefState["state"] }>;
  /** Newest published release tag of this repo. */
  release: string | null;
}

export const refKey = (owner: string, repo: string, n: string) => `${owner}/${repo}#${n}`.toLowerCase();

interface Actor {
  login: string;
  __typename: string;
}

const FRAGMENTS = `
fragment C on IssueCommentConnection { nodes { createdAt author { login __typename } } }
fragment F on IssueOrPullRequest {
  __typename
  ... on Issue { title createdAt author { login __typename } issueState: state comments(last: 50) { ...C } }
  ... on PullRequest { title createdAt isDraft author { login __typename } pullState: state comments(last: 50) { ...C }
    reviews(last: 20) { nodes { createdAt author { login __typename } } } }
}`;

/**
 * Ask GitHub about every reference in one request. Returns null when `gh`
 * could not answer, so the caller can say the check did not run.
 */
export async function fetchGitHub(
  wanted: { owner: string; repo: string; number: string }[],
  self: { owner: string; repo: string } | null,
  branches: string[] = [],
  /** Who the branches belong to, when that is a fork. */
  origin: string | undefined = self?.owner,
): Promise<GitHubFacts | null> {
  const repos = new Map<string, { owner: string; repo: string; numbers: Set<string> }>();
  const entry = (owner: string, repo: string) => {
    const key = `${owner}/${repo}`.toLowerCase();
    if (!repos.has(key)) repos.set(key, { owner, repo, numbers: new Set() });
    return repos.get(key)!;
  };
  for (const w of wanted) entry(w.owner, w.repo).numbers.add(w.number);
  if (self) entry(self.owner, self.repo);
  if (repos.size === 0) return { refs: new Map(), openPulls: null, pullFrom: new Map(), release: null };

  const all = [...repos.values()];
  const selfIndex = self ? all.indexOf(entry(self.owner, self.repo)) : -1;
  const body = all.map(({ owner, repo, numbers }, i) => {
    const refs = [...numbers].map((n) => `n${n}: issueOrPullRequest(number: ${n}) { ...F }`).join(" ");
    const own = i === selfIndex
      ? "pullRequests(states: OPEN, first: 50, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number title createdAt headRefName author { login __typename } } } latestRelease { tagName }"
        + branches.map((b, j) => ` b${j}: pullRequests(headRefName: ${JSON.stringify(b)}, first: 10, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number state headRepositoryOwner { login } } }`).join("")
      : "";
    return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { id ${own} ${refs} }`;
  });
  const usesFragment = all.some((r) => r.numbers.size > 0);
  const query = `query { viewer { login } ${body.join("\n")} } ${usesFragment ? FRAGMENTS : ""}`;

  // One missing issue makes gh exit non-zero while still printing the rest.
  const raw = await run("gh", ["api", "graphql", "-f", `query=${query}`], { timeout: 12_000, keepOutput: true });
  if (!raw) return null;
  try {
    return readGitHub(JSON.parse(raw), all, selfIndex, branches, origin);
  } catch {
    return null;
  }
}

/** Separate from the request, so tests can feed it recorded answers. */
export function readGitHub(
  json: any,
  repos: { owner: string; repo: string; numbers: Set<string> }[],
  selfIndex: number,
  branches: string[] = [],
  origin?: string,
): GitHubFacts | null {
  const data = json?.data;
  if (!data?.viewer) return null;
  const me = data.viewer.login;
  const refs = new Map<string, RefState>();

  repos.forEach(({ owner, repo, numbers }, i) => {
    for (const n of numbers) {
      const node = data[`r${i}`]?.[`n${n}`];
      if (!node) continue;
      const said: { createdAt: string; author: Actor | null }[] = [
        { createdAt: node.createdAt, author: node.author },
        ...(node.comments?.nodes ?? []),
        ...(node.reviews?.nodes ?? []),
      ];
      const mine = said.filter((c) => c.author?.login === me).map((c) => c.createdAt).sort().at(-1);
      refs.set(refKey(owner, repo, n), {
        type: node.__typename,
        state: String(node.pullState ?? node.issueState).toLowerCase() as RefState["state"],
        draft: Boolean(node.isDraft),
        title: node.title,
        // Without a message of yours there is nothing to be a reply to.
        replies: mine
          ? said
              .filter((c) => c.author && c.author.login !== me && c.author.__typename !== "Bot" && c.createdAt > mine)
              .map((c) => ({ login: c.author!.login, at: c.createdAt }))
          : [],
      });
    }
  });

  const own = data[`r${selfIndex}`];
  const pullFrom: GitHubFacts["pullFrom"] = new Map();
  branches.forEach((name, j) => {
    // Someone else's fork may have a branch of the same name.
    const pull = own?.[`b${j}`]?.nodes?.find((p: any) => p.headRepositoryOwner?.login?.toLowerCase() === origin?.toLowerCase());
    if (pull) pullFrom.set(name, { number: pull.number, state: pull.state.toLowerCase() });
  });
  return {
    refs,
    pullFrom,
    openPulls: own?.pullRequests
      ? own.pullRequests.nodes.map((p: any) => ({
          number: p.number,
          title: p.title,
          createdAt: p.createdAt,
          bot: p.author?.__typename === "Bot",
          branch: p.headRefName ?? "",
        }))
      : null,
    release: own?.latestRelease?.tagName ?? null,
  };
}

/** A security advisory's state, when you are allowed to see it. */
export async function advisoryState(owner: string, repo: string, id: string): Promise<string | null> {
  const raw = await run("gh", ["api", `repos/${owner}/${repo}/security-advisories/${id}`, "--jq", ".state"], { timeout: 12_000 });
  return raw?.trim() || null;
}
