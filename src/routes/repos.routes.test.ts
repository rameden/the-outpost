// The Activity page's list of open pull requests: what's known from GitHub, cut down to the open
// ones, each with where it stands in a few words.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("repos-routes");
const { openPulls } = await import("./repos.routes.ts");
const { readPull } = await import("../services/projects/pulls.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
after(() => rl.close()); // the terminal's prompt, which the route table's imports open

const node = (over: object = {}) => ({
  number: 7, title: "Speed up the feed", url: "https://github.com/o/r/pull/7", state: "OPEN", isDraft: false, createdAt: "2026-11-29T10:00:00Z",
  headRefName: "feed-speed", headRefOid: "abc123", reviewDecision: null, mergeable: "MERGEABLE", repository: { nameWithOwner: "o/r" },
  commits: { nodes: [{ commit: { committedDate: "2026-11-29T10:00:00Z", statusCheckRollup: { contexts: { nodes: [{ __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE" }] } } } }] },
  ...over,
});

test("only open pull requests are listed, each saying where it stands", () => {
  const open = readPull(node(), "me", "r");
  const merged = readPull(node({ number: 6, url: "https://github.com/o/r/pull/6", state: "MERGED", mergedAt: "2026-11-28T10:00:00Z" }), "me", "r");
  const read = openPulls({ fetched: "2026-11-30T09:00:00Z", login: "me", pulls: [open, merged] });
  assert.equal(read.pulls.length, 1);
  const [p] = read.pulls;
  assert.deepEqual({ number: p.number, repo: p.repo, branch: p.branch, failing: p.failing, says: p.says, waiting: p.waiting, ready: p.ready, conversation: p.conversation },
    { number: 7, repo: "o/r", branch: "feed-speed", failing: 1, says: "1 failing check", waiting: true, ready: false, conversation: null });
  assert.equal(read.login, "me");
  assert.equal("error" in read, false);
});

test("a failed read keeps what was known and says why", () => {
  const read = openPulls({ fetched: "", login: "", pulls: [], error: "gh isn't installed" });
  assert.deepEqual(read, { fetched: "", login: "", error: "gh isn't installed", pulls: [], team: { fetched: "", pulls: [] } });
});

const { checkTeamPulls, readTeamPull, teamPullSays } = await import("../services/projects/teampulls.service.ts");
const teamNode = (over: object = {}) => ({
  number: 9, title: "Fix the login page", url: "https://github.com/o/r/pull/9", isDraft: false, createdAt: "2026-11-28T10:00:00Z", updatedAt: "2026-11-30T08:00:00Z",
  headRefName: "login-fix", reviewDecision: null, mergeable: "MERGEABLE", author: { login: "sam", __typename: "User" }, repository: { nameWithOwner: "o/r" },
  reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: "Me" } }] },
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] },
  ...over,
});

test("a teammate's pull request says who opened it, that your review is asked for, and how its checks stand", () => {
  const p = readTeamPull(teamNode(), "me", "r");
  assert.deepEqual({ author: p.author, askedOfYou: p.askedOfYou, checks: p.checks, link: p.link }, { author: "sam", askedOfYou: true, checks: "failing", link: "r" });
  assert.equal(teamPullSays(p), "your review is requested, checks failing");
  assert.equal(teamPullSays(readTeamPull(teamNode({ reviewRequests: { nodes: [] }, commits: { nodes: [] }, isDraft: true }), "me", "r")), "a draft");
});

test("with no linked repositories GitHub isn't asked, and the team list carries through to the page", async () => {
  let asked = false;
  const read = await checkTeamPulls(async () => { asked = true; return {}; });
  assert.equal(asked, false);
  assert.deepEqual(read.pulls, []);
  const page = openPulls({ fetched: "", login: "", pulls: [] }, { fetched: "x", login: "me", pulls: [readTeamPull(teamNode(), "me", "r")] });
  assert.equal(page.team.pulls[0].says, "your review is requested, checks failing");
});
