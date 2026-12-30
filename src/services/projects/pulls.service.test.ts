// The two pull-request records kept here while nobody is watching: the watch of the crew's worktrees
// (camp/prwatch.json) and your pull requests (camp/pulls.json). What they keep when a pass and a
// click land together, and how they leave GitHub alone while it's failing.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import type { Fetcher, PrState } from "./pulls.service.ts";

enterSandbox("pulls");
const P = await import("./pulls.service.ts");
const { addLink } = await import("./links.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

// A linked repository whose origin is github.com/acme/web, and a conversation that worked in it.
const repo = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-pulls-")));
execFileSync("git", ["init", "-q"], { cwd: repo });
execFileSync("git", ["remote", "add", "origin", "git@github.com:acme/web.git"], { cwd: repo });
const link = addLink(repo, "write");
appendFileSync("camp/threads.jsonl", JSON.stringify({ thread: "c1", expedition: "run-1", agent: "quartermaster", direct: false, time: new Date().toISOString(),
  task: "Speed up the feed", reply: "Done.", status: "done", workspaces: { [link.name]: { path: repo, branch: "feed" } } }) + "\n");

// ---------- The watch ----------
const state = (w: { conversation: string; link: string; path: string }, before: PrState | undefined, over: Partial<PrState> = {}): PrState => ({
  conversation: w.conversation, link: w.link, path: w.path, branch: "feed", number: 7, url: "https://github.com/acme/web/pull/7", title: "Speed up the feed",
  state: "OPEN", failing: 0, pending: 0, comments: 1, review: null, conflicts: false, checked: new Date().toISOString(),
  ...(before?.seen && before.number === 7 ? { seen: before.seen } : {}), ...over,
});

test("feedback you bring in while the watch is asking GitHub stays brought in", async () => {
  const [first] = await P.checkPullRequests(Date.now(), async (w, before) => state(w, before));
  assert.equal(P.needsYou(first), true, "a new comment asks for you");
  // The next pass is out asking GitHub (its checks have started running) when you bring the comment in.
  const [p] = await P.checkPullRequests(Date.now(), async (w, before) => {
    assert.equal(P.markSeen(repo), true);
    return state(w, before, { pending: 1 });
  });
  assert.equal(p.pending, 1, "what the pass read is kept");
  assert.deepEqual(p.seen, { failing: 0, comments: 1 }, "and so is what you'd seen");
  assert.equal(P.needsYou(P.prStates()[0]), false);
});

// ---------- Your pull requests ----------
const pr = { number: 7, title: "Speed up the feed", url: "https://github.com/acme/web/pull/7", state: "OPEN", isDraft: false, createdAt: "2026-12-01T10:00:00Z",
  headRefName: "feed", headRefOid: "abc", reviewDecision: null, mergeable: "MERGEABLE", repository: { nameWithOwner: "acme/web" } };
const answer = () => ({ data: { viewer: { login: "ryley" }, search: { nodes: [pr] } } });
const MIN = 60_000;

// The wait is measured on a clock that doesn't jump (Backoff); here it's moved by hand, beside the wall clock each read is given.
let mono = 0;
P.pullsBackoff.clock = () => mono;

test("while GitHub fails, it's asked again after a wait that doubles to a ceiling, by one caller, and at once once it answers", async () => {
  P.pullsBackoff.succeeded();
  let asked = 0;
  const down: Fetcher = async () => { asked++; throw new Error("gh: connection refused"); };
  const t0 = Date.parse("2026-12-16T10:00:00Z");
  const at = (ms: number) => { mono = ms; return new Date(t0 + ms); };
  // Several callers at once: one question.
  const [a, b] = await Promise.all([P.checkPulls(down, at(0)), P.checkPulls(down, at(0))]);
  assert.equal(asked, 1);
  assert.equal(a.error, "gh: connection refused");
  assert.equal(b.error, "gh: connection refused");
  // The next minute's caller is told what was known, without asking.
  assert.equal((await P.checkPulls(down, at(1 * MIN))).error, "gh: connection refused");
  assert.equal(asked, 1, "not asked during the wait");
  await P.checkPulls(down, at(2 * MIN));
  assert.equal(asked, 2, "asked once the wait is over");
  await P.checkPulls(down, at(5 * MIN));
  assert.equal(asked, 2, "the second wait is twice the first");
  await P.checkPulls(down, at(6 * MIN));
  assert.equal(asked, 3);
  // However long it goes on, the wait stops growing at fifteen minutes.
  for (let i = 0; i < 10; i++) P.pullsBackoff.failed(undefined, t0);
  assert.equal(P.pullsBackoff.waiting(), 15 * MIN);
  // It answers: kept, the error is gone, and the next failure starts from the first wait again.
  const later = P.pullsBackoff.until + 1;
  const up = await P.checkPulls(async () => answer(), at(later));
  assert.equal(up.error, undefined);
  assert.equal(up.pulls.length, 1);
  await P.checkPulls(down, at(later + 1));
  assert.equal(P.pullsBackoff.waiting(), 2 * MIN);
});

test("a rate limit is waited out until GitHub says it resets", async () => {
  P.pullsBackoff.succeeded();
  const t0 = Date.parse("2026-12-16T12:00:00Z");
  const at = (ms: number) => { mono = ms; return new Date(t0 + ms); };
  let asked = 0;
  const limited: Fetcher = async () => { asked++; throw Object.assign(new Error("API rate limit exceeded"), { retryAt: t0 + 40 * MIN }); };
  await P.checkPulls(limited, at(0));
  await P.checkPulls(limited, at(39 * MIN));
  assert.equal(asked, 1, "not before the reset");
  await P.checkPulls(async () => answer(), at(40 * MIN));
  assert.equal(P.pulls().error, undefined, "asked at the reset");
});

test("a clock set back doesn't hold GitHub's wait for the size of the jump, and one set forward doesn't end it", async () => {
  P.pullsBackoff.succeeded();
  const t0 = Date.parse("2026-12-16T08:00:00Z");
  let asked = 0;
  const down: Fetcher = async () => { asked++; throw new Error("gh: connection refused"); };
  mono = 1000 * MIN;
  await P.checkPulls(down, new Date(t0));
  assert.equal(asked, 1);
  mono += MIN;
  await P.checkPulls(down, new Date(t0 + 3 * 60 * MIN));
  assert.equal(asked, 1, "the wall clock three hours on: still a minute into a two-minute wait");
  mono += MIN;
  await P.checkPulls(down, new Date(t0 - 60 * MIN));
  assert.equal(asked, 2, "the wall clock an hour back: two minutes have passed all the same");
  // A rate limit's reset is a time by the wall clock as it was when GitHub said it: thirty minutes, however the clock moves after.
  P.pullsBackoff.succeeded();
  const limited: Fetcher = async () => { asked++; throw Object.assign(new Error("API rate limit exceeded"), { retryAt: t0 + 30 * MIN }); };
  await P.checkPulls(limited, new Date(t0));
  assert.equal(asked, 3);
  mono += 29 * MIN;
  await P.checkPulls(down, new Date(t0 - 31 * MIN));
  assert.equal(asked, 3, "not before the thirty minutes");
  mono += MIN;
  await P.checkPulls(async () => { asked++; return answer(); }, new Date(t0 - 30 * MIN));
  assert.equal(asked, 4, "asked once they have passed, though the wall clock is behind GitHub's reset");
});

test("GitHub's rate-limit reset is read from the answer's headers", () => {
  const now = Date.parse("2026-12-16T12:00:00Z");
  const reset = Math.floor(now / 1000) + 1800;
  assert.equal(P.retryAtOf(`HTTP/2.0 200 OK\nX-Ratelimit-Remaining: 0\nX-Ratelimit-Reset: ${reset}\n`, now), reset * 1000);
  assert.equal(P.retryAtOf(`HTTP/2.0 200 OK\nX-Ratelimit-Remaining: 4000\nX-Ratelimit-Reset: ${reset}\n`, now), undefined, "only once it's used up");
  assert.equal(P.retryAtOf("HTTP/2.0 403 Forbidden\r\nRetry-After: 60\r\n", now), now + 60_000, "a secondary limit says how many seconds");
  const at = Math.ceil(now / 1000) * 1000 + 60_000;
  assert.equal(P.retryAtOf(`HTTP/2.0 403 Forbidden\r\nRetry-After: ${new Date(at).toUTCString()}\r\nX-Other: 1\r\n`, now), at, "or the date to come back at");
  assert.equal(P.retryAtOf("", now), undefined);
  const { headers, body } = P.splitIncluded(`HTTP/2.0 200 OK\r\nX-Ratelimit-Remaining: 1\r\n\r\n{"data":{}}`);
  assert.match(headers, /Remaining: 1/);
  assert.equal(body, `{"data":{}}`);
  assert.deepEqual(P.splitIncluded(`{"data":{}}`), { headers: "", body: `{"data":{}}` }, "no headers: all of it is the answer");
});

test("a read that changes nothing writes nothing, but the time it was read moves on", async () => {
  P.pullsBackoff.succeeded();
  await P.checkPulls(async () => answer(), new Date("2026-12-16T13:00:00Z"));
  const file = readFileSync(P.PULLS_PATH, "utf8");
  const read = await P.checkPulls(async () => answer(), new Date("2026-12-16T13:01:00Z"));
  assert.equal(readFileSync(P.PULLS_PATH, "utf8"), file, "the file is left as it was");
  assert.equal(read.fetched, "2026-12-16T13:01:00.000Z");
  assert.equal(P.pulls().fetched, "2026-12-16T13:01:00.000Z", "what's known says when it was last read");
  // The same failure twice is written once.
  await P.checkPulls(async () => { throw new Error("gh: connection refused"); }, new Date("2026-12-16T13:02:00Z"));
  const failed = readFileSync(P.PULLS_PATH, "utf8");
  mono = P.pullsBackoff.until;
  await P.checkPulls(async () => { throw new Error("gh: connection refused"); }, new Date("2026-12-16T13:03:00Z"));
  assert.equal(readFileSync(P.PULLS_PATH, "utf8"), failed);
});

test("the files a draft lists keep their names, accents, quotes and renames included", () => {
  assert.deepEqual(P.draftCounts("3\t1\tcaf\u00e9.md\x00-\t-\ta \"b\".png\x000\t2\t\x00old \u00e9.ts\x00new.ts\x00"), [
    { path: "caf\u00e9.md", added: 3, removed: 1, binary: false },
    { path: "a \"b\".png", added: 0, removed: 0, binary: true },
    { path: "old \u00e9.ts => new.ts", added: 0, removed: 2, binary: false },
  ]);
});

test("a draft counts what the branch has since it left the remote's default branch, not since a local main that fell behind", async () => {
  const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-pulls-base-")));
  const remote = join(root, "remote.git"), theirs = join(root, "theirs"), mine = join(root, "mine"), tree = join(root, "tree");
  sh(root, "init", "-q", "--bare", "-b", "main", remote);
  sh(root, "clone", "-q", remote, theirs);
  sh(theirs, "commit", "-q", "--allow-empty", "-m", "first");
  sh(theirs, "push", "-q", "origin", "HEAD:main");
  sh(root, "clone", "-q", remote, mine);
  // The remote's main moves on by three commits; here they're fetched, and local main stays where it was.
  for (const n of ["a", "b", "c"]) { appendFileSync(join(theirs, `${n}.txt`), n); sh(theirs, "add", "."); sh(theirs, "commit", "-q", "-m", `theirs ${n}`); }
  sh(theirs, "push", "-q", "origin", "HEAD:main");
  sh(mine, "fetch", "-q");
  const stale = sh(mine, "rev-parse", "main");
  assert.notEqual(stale, sh(mine, "rev-parse", "origin/main"));
  // The work: one commit, on a branch that sits on the remote's main. The run's record says it started at local main.
  sh(mine, "worktree", "add", "-q", "-b", "work", tree, "origin/main");
  appendFileSync(join(tree, "work.txt"), "work"); sh(tree, "add", "."); sh(tree, "commit", "-q", "-m", "the work");
  const at = addLink(mine, "write");

  assert.equal(await P.forkPoint(tree), sh(mine, "rev-parse", "origin/main"));
  const draft = await P.draftPullRequest({ link: at.name, path: tree }, { base: stale });
  assert.match(draft.body, /<summary>1 file changed, \+1 −0<\/summary>/);
  assert.match(draft.body, /`work\.txt`/);
  assert.doesNotMatch(draft.body, /a\.txt|commits<\/summary>/);

  // With no remote branch to measure from, the commit the run started from still stands.
  sh(mine, "remote", "remove", "origin");
  assert.equal(await P.forkPoint(tree), "");
  assert.match((await P.draftPullRequest({ link: at.name, path: tree }, { base: stale })).body, /<summary>4 files changed/);
});

// ---------- A pull request with more said on it than comes with the list ----------
const talk = (login: string, createdAt: string, body: string, authorAssociation = "NONE") => ({ author: { login, __typename: "User" }, authorAssociation, createdAt, body });
const cursor = (startCursor: string | null) => ({ hasPreviousPage: !!startCursor, startCursor });
const long = (more: Record<string, unknown>) => ({ data: { viewer: { login: "ryley" }, search: { nodes: [{ ...pr, id: "PR_7", commits: { nodes: [{ commit: { committedDate: "2026-12-16T08:00:00Z" } }] }, ...more }] } } });
const NOISE = Array.from({ length: 40 }, (_, i) => talk("mallory", `2026-12-16T12:00:${String(i + 10)}Z`, "Hi"));

test("a reviewer's comment that strangers pushed out of the latest is read further back, in threads too", async () => {
  P.pullsBackoff.succeeded();
  const asked: string[] = [];
  const read = await P.checkPulls(async (query, q) => {
    if (query.includes("search(")) return long({ comments: { pageInfo: cursor("c1"), nodes: NOISE },
      reviewThreads: { pageInfo: cursor(null), nodes: [{ id: "T_1", isResolved: false, path: "a.ts", line: 3, comments: { pageInfo: cursor("t1"), nodes: NOISE.slice(0, 6) } }] } });
    asked.push(query);
    assert.equal(q, "PR_7");
    return { data: { pr: { comments: { pageInfo: cursor("c2"), nodes: [talk("old", "2026-12-01T09:00:00Z", "Long ago"), talk("ana", "2026-12-16T11:00:00Z", "Rename the button.", "MEMBER")] } },
      t0: { comments: { pageInfo: cursor(null), nodes: [talk("ben", "2026-12-16T09:00:00Z", "This leaks.", "OWNER")] } } } };
  }, new Date("2026-12-16T14:00:00Z"));
  assert.equal(asked.length, 1, "no further than the last push and the day before");
  assert.match(asked[0], /comments\(last: 100, before: "c1"\)[\s\S]*node\(id: "T_1"\)[\s\S]*before: "t1"/);
  assert.deepEqual(P.membersOnly(read.pulls[0]).said.map((s) => s.text), ["This leaks.", "Rename the button."]);
  assert.equal(read.pulls[0].cut, undefined);
});

test("reading further back stops after a few pages, and a page that can't be read, or comes with a part missing, is said", async () => {
  const back = async (page: () => unknown) => {
    P.pullsBackoff.succeeded();
    let pages = 0;
    const read = await P.checkPulls(async (query) => {
      if (query.includes("search(")) return long({ comments: { pageInfo: cursor("c1"), nodes: NOISE } });
      pages++;
      return page();
    }, new Date("2026-12-16T15:00:00Z"));
    assert.equal(read.error, undefined, "the rest of what was read stands");
    return [pages, read.pulls[0].cut, read.pulls[0].said.length >= 40];
  };
  assert.deepEqual(await back(() => ({ data: { pr: { comments: { pageInfo: cursor("c"), nodes: NOISE } } } })), [5, true, true]);
  assert.deepEqual(await back(() => { throw new Error("HTTP 502"); }), [1, true, true]);
  assert.deepEqual(await back(() => ({ data: { pr: null } })), [1, true, true]);
});

// ---------- One branch's pull request ----------
const person = (login: string, over: object = {}) => ({ author: { login, __typename: "User" }, authorAssociation: "MEMBER", body: "Rename this.", ...over });
const onBranch = (over: object = {}) => ({ number: 7, url: "https://github.com/acme/web/pull/7", state: "OPEN", headRefOid: "abc", isCrossRepository: false, author: { login: "ryley" },
  comments: { nodes: [] }, reviews: { nodes: [] }, reviewThreads: { nodes: [] }, commits: { nodes: [{ commit: { committedDate: "2026-12-10T10:00:00Z" } }] }, ...over });
const github = (nodes: object[], over: object = {}): Fetcher => async () => ({ data: { viewer: { login: "Ryley" }, repository: { isFork: false, pullRequests: { nodes }, ...over } } });
const ask = (f: Fetcher) => { P.pullsBackoff.succeeded(); return P.pullOfBranch("acme/web", "feed", f); };

test("a branch's pull request is the open one, else the newest; none and can't tell are different answers", async () => {
  assert.deepEqual(await ask(github([onBranch({ number: 9, state: "CLOSED" }), onBranch()])), { number: 7, url: "https://github.com/acme/web/pull/7", state: "OPEN", head: "abc", mine: true, unanswered: 0 });
  assert.equal((await ask(github([onBranch({ number: 9, state: "MERGED" }), onBranch({ state: "CLOSED" })])))!.state, "MERGED");
  assert.equal((await ask(github([onBranch({ author: { login: "sam" } })])))!.mine, false);
  assert.equal(await ask(github([])), null);
  assert.equal(await ask(github([onBranch({ isCrossRepository: true })])), undefined, "a fork's branch of the same name");
  assert.equal(await ask(github([], { isFork: true })), undefined, "it may be opened on the repository this was forked from");
  assert.equal(await ask(async () => { throw new Error("gh: connection refused"); }), undefined);
  assert.equal(await ask(async () => ({ data: { viewer: { login: "ryley" }, repository: null } })), undefined);
  let asked = "";
  await ask(async (query, branch) => { asked = `${branch} ${query}`; return github([])("", ""); });
  assert.match(asked, /^feed [^]*owner: "acme", name: "web"/);
});

test("feedback counts until you push or answer it, and only from the repository's people", async () => {
  const [before, after, later] = ["2026-12-10T09:00:00Z", "2026-12-10T11:00:00Z", "2026-12-10T12:00:00Z"];
  const count = async (over: object) => (await ask(github([onBranch(over)])))!.unanswered;
  const thread = (nodes: object[], isResolved = false) => ({ reviewThreads: { nodes: [{ id: "t", isResolved, comments: { nodes } }] } });
  const theirs = person("sam", { createdAt: after });
  assert.equal(await count(thread([theirs])), 1);
  assert.equal(await count(thread([theirs], true)), 0, "resolved");
  assert.equal(await count(thread([person("sam", { createdAt: before })])), 0, "pushed since");
  assert.equal(await count(thread([theirs, person("ryley", { createdAt: later })])), 0, "you answered it");
  assert.equal(await count({ comments: { nodes: [theirs] } }), 1);
  assert.equal(await count({ comments: { nodes: [theirs, person("ryley", { createdAt: later })] } }), 0);
  assert.equal(await count({ comments: { nodes: [{ ...theirs, author: { login: "ci", __typename: "Bot" } }, { ...theirs, authorAssociation: "NONE" }] } }), 0, "a bot, and a passer-by");
  assert.equal(await count({ reviews: { nodes: [person("sam", { submittedAt: after, state: "CHANGES_REQUESTED", body: "" })] } }), 1);
  assert.equal(await count({ reviews: { nodes: [person("sam", { submittedAt: after, state: "APPROVED", body: "Nice" }), person("sam", { submittedAt: after, state: "COMMENTED", body: "" })] } }), 0);
});
