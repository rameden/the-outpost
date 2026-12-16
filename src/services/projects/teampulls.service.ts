// Your teammates' open pull requests in the linked repositories (camp/team-pulls.json), for the
// Activity page to list beside your own. Lighter than what pulls.service.ts reads about yours:
// who opened it, whether your review is asked for, and how its checks and reviews stand. Nothing
// else in the camp acts on these; they're only shown. Bots' pull requests are left out.

import { readJsonFile, writeJsonAtomic } from "../../utils/atomic.js";
import { emit } from "../run/events.service.js";
import { ghFetcher, linkedRepositories, type Fetcher } from "./pulls.service.js";
import { campFile } from "../../config/paths.js";
import { Backoff } from "../../utils/backoff.js";

export const TEAM_PULLS_PATH = campFile("team-pulls.json");
const MAX_PULLS = 50;

export type TeamPull = {
  url: string; number: number; repo: string; link: string; title: string; branch: string; author: string;
  draft: boolean; created: string; updated: string;
  review: "approved" | "changes" | null;
  conflicts: boolean;
  checks: "passing" | "failing" | "running" | null; // the latest commit's checks, all together
  askedOfYou: boolean;                                // your review is requested
};
export type TeamPulls = { fetched: string; login: string; pulls: TeamPull[]; error?: string };

const QUERY = `query($q: String!) {
  viewer { login }
  search(type: ISSUE, first: ${MAX_PULLS}, query: $q) {
    nodes {
      ... on PullRequest {
        number title url isDraft createdAt updatedAt headRefName reviewDecision mergeable
        author { login __typename }
        repository { nameWithOwner }
        reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } } } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}`;

const checksOf = (state: unknown): TeamPull["checks"] =>
  state === "SUCCESS" ? "passing" : state === "FAILURE" || state === "ERROR" ? "failing" : state === "PENDING" || state === "EXPECTED" ? "running" : null;

// One pull request as GitHub describes it. me: your login.
export function readTeamPull(n: any, me: string, link: string): TeamPull {
  const asked = (n.reviewRequests?.nodes ?? []).some((r: any) => String(r?.requestedReviewer?.login ?? "").toLowerCase() === me.toLowerCase() && !!me);
  return {
    url: n.url, number: n.number, repo: n.repository?.nameWithOwner ?? "", link, title: String(n.title ?? ""), branch: String(n.headRefName ?? ""),
    author: String(n.author?.login ?? ""), draft: n.isDraft === true, created: n.createdAt, updated: n.updatedAt ?? n.createdAt,
    review: n.reviewDecision === "APPROVED" ? "approved" : n.reviewDecision === "CHANGES_REQUESTED" ? "changes" : null,
    conflicts: n.mergeable === "CONFLICTING",
    checks: checksOf(n.commits?.nodes?.at(-1)?.commit?.statusCheckRollup?.state),
    askedOfYou: asked,
  };
}

// Where one stands, in a few words.
export function teamPullSays(p: TeamPull): string {
  const bits = [
    p.askedOfYou ? "your review is requested" : "",
    p.conflicts ? "conflicts with its base" : "",
    p.checks === "failing" ? "checks failing" : p.checks === "running" ? "checks running" : "",
    p.review === "changes" ? "changes requested" : p.review === "approved" ? "approved" : "",
  ].filter(Boolean);
  return bits.join(", ") || (p.draft ? "a draft" : "waiting for review");
}

const none = (): TeamPulls => ({ fetched: "", login: "", pulls: [] });
// A read that changed nothing isn't written: when it was read is kept here instead.
let readAt = "";
export function teamPulls(): TeamPulls {
  const p = readJsonFile(TEAM_PULLS_PATH, none()) as TeamPulls;
  const known = p && Array.isArray(p.pulls) ? p : none();
  return readAt > known.fetched ? { ...known, fetched: readAt } : known;
}

// While GitHub is failing it's left alone for a while, as for your own (pullsBackoff in pulls.service.ts).
export const teamBackoff = new Backoff(2 * 60_000, 15 * 60_000);

// Read them again now. A failed read keeps what was known and says why.
let reading: Promise<TeamPulls> | null = null;
export function checkTeamPulls(fetcher: Fetcher = ghFetcher, now = new Date()): Promise<TeamPulls> {
  return (reading ??= (async () => {
    const before = teamPulls();
    if (teamBackoff.waiting(now.getTime())) return before;
    try {
      const repos = await linkedRepositories();
      if (!repos.size) return save({ fetched: now.toISOString(), login: before.login, pulls: [] }, before);
      const data = await fetcher(QUERY, `is:pr is:open -author:@me ${[...repos.keys()].map((r) => `repo:${r}`).join(" ")} sort:updated-desc`);
      if (data?.errors?.length && !data?.data?.search) throw new Error(String(data.errors[0]?.message ?? "GitHub refused the request.").slice(0, 300));
      const me = String(data?.data?.viewer?.login ?? "");
      const list = ((data?.data?.search?.nodes ?? []) as any[])
        .filter((n) => n?.url && n.author?.__typename !== "Bot" && repos.has(String(n.repository?.nameWithOwner ?? "").toLowerCase()))
        .filter((n) => String(n.author?.login ?? "").toLowerCase() !== me.toLowerCase())
        .map((n) => readTeamPull(n, me, repos.get(n.repository.nameWithOwner.toLowerCase())!));
      teamBackoff.succeeded();
      return save({ fetched: now.toISOString(), login: me, pulls: list }, before);
    } catch (e: any) {
      teamBackoff.failed(now.getTime(), e?.retryAt);
      return save({ ...before, error: String(e?.message ?? e).slice(0, 300) }, before);
    }
  })().finally(() => { reading = null; }));
}
function save(next: TeamPulls, before: TeamPulls): TeamPulls {
  const same = (p: TeamPulls) => JSON.stringify({ ...p, fetched: "" });
  if (same(next) === same(before)) { if (next.fetched > readAt) readAt = next.fetched; return next; }
  writeJsonAtomic(TEAM_PULLS_PATH, next);
  readAt = "";
  emit({ type: "changed", what: "prs" });
  return next;
}
// What's known, read again first if it's older than `maxAgeMs`.
export async function freshTeamPulls(maxAgeMs: number, fetcher: Fetcher = ghFetcher): Promise<TeamPulls> {
  const p = teamPulls();
  return p.fetched && Date.now() - new Date(p.fetched).getTime() < maxAgeMs ? p : checkTeamPulls(fetcher);
}
