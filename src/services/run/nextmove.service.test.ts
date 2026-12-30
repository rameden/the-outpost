// The one obvious move a finished run's work leaves (nextmove.service.ts): which it is, from facts
// alone, and how those facts are read from a real repository.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import type { Place, Looking } from "./nextmove.service.ts";

enterSandbox("nextmove");
const { nextMove, toWalk, endsAsking, branchesLeft, placesLeft } = await import("./nextmove.service.ts");
const { addLink } = await import("../projects/links.service.ts");
const { rl } = await import("./terminal.service.ts");
after(() => rl.close());

// ---------- Which move ----------
const TIP = "a".repeat(40);
const place = (over: Partial<Place> = {}): Place => ({ link: "web", root: "/r/web", path: "/r/web", branch: "feed", tip: TIP,
  made: false, ours: true, pushed: true, gone: false, ahead: 0, behind: 0, commits: 2, dirty: false, fresh: false, pull: null, ...over });
const pull = (over: Partial<NonNullable<Place["pull"]>> = {}) => ({ number: 7, url: "https://github.com/acme/web/pull/7", state: "OPEN" as const, head: TIP, mine: true, unanswered: 0, ...over });
const label = (...p: Place[]) => nextMove(p)?.label;

test("each state its work can be left in has its one move, or none", () => {
  assert.equal(label(place({ pushed: false, ahead: 2 })), "Push", "never pushed");
  assert.equal(label(place({ ahead: 1, pull: pull() })), "Push", "more commits for an open pull request");
  assert.equal(label(place({ ahead: 1, pull: undefined })), "Push", "GitHub couldn't be asked, and pushing doesn't need it");
  assert.equal(label(place()), "Open a PR");
  assert.equal(label(place({ pull: undefined })), undefined, "whether there's one already can't be told");
  assert.equal(label(place({ commits: 0 })), undefined, "nothing on the branch to open one for");
  assert.equal(label(place({ pull: pull({ unanswered: 2 }) })), "Address the feedback");
  assert.equal(label(place({ pull: pull() })), undefined, "an open pull request nobody has said anything on");
  assert.equal(label(place({ made: true, pull: pull({ state: "MERGED" }) })), "Ship cleanup");
  assert.equal(label(place({ pull: pull({ state: "CLOSED" }) })), undefined);
});

test("a push and a new pull request carry the branch to walk through first; clearing up and feedback don't", () => {
  const walk = { link: "web", path: "/r/web", branch: "feed" };
  assert.deepEqual(nextMove([place({ pushed: false, ahead: 2 })])?.walk, walk, "before a first push");
  assert.deepEqual(nextMove([place({ ahead: 1, pull: pull() })])?.walk, walk, "before more commits go to an open pull request");
  assert.deepEqual(nextMove([place()])?.walk, walk, "before a pull request is opened");
  assert.deepEqual(nextMove([place({ path: "/r/web-feed", made: true, pushed: false, ahead: 1 })])?.walk, { ...walk, path: "/r/web-feed" }, "the worktree the commits are in, not the linked folder");
  assert.equal(nextMove([place({ pull: pull({ unanswered: 2 }) })])?.walk, undefined, "feedback is on what's already there to read");
  assert.equal(nextMove([place({ made: true, pull: pull({ state: "MERGED" }) })])?.walk, undefined, "merged work has gone");
  // Push itself is as it was: one step for one crew member, whether or not anyone walks through.
  const push = nextMove([place({ pushed: false, ahead: 2 })])!;
  assert.deepEqual([push.label, push.who, push.size], ["Push", "artificer", "small"]);
  assert.doesNotMatch(push.brief, /walk/i);
});

test("nothing is offered on work that may not be this conversation's, or that a plain yes can't settle", () => {
  assert.equal(label(place({ ahead: 1, ours: false })), undefined, "commits made elsewhere");
  assert.equal(label(place({ ours: false })), undefined);
  assert.equal(label(place({ ahead: 1, behind: 1 })), undefined, "the remote has moved on as well");
  assert.equal(label(place({ ahead: 1, pull: pull({ mine: false }) })), undefined, "someone else's pull request");
  assert.equal(label(place({ ahead: 1, gone: true, pushed: false })), undefined, "its branch was deleted on the remote");
  assert.equal(label(place({ made: false, pull: pull({ state: "MERGED" }) })), undefined, "a worktree the camp didn't make");
  assert.equal(label(place({ made: true, pull: pull({ state: "MERGED", head: "b".repeat(40) }) })), undefined, "commits since it was merged");
});

test("two moves are a choice, so neither is offered; clearing up waits for the rest", () => {
  const push = place({ ahead: 1 }), merged = place({ made: true, path: "/r/web-old", pull: pull({ state: "MERGED" }) });
  assert.equal(label(push, place({ link: "api", path: "/r/api" })), undefined);
  assert.equal(label(merged, push), "Push");
  assert.equal(label(merged, merged), undefined);
  assert.equal(label(), undefined);
});

test("every branch with commits to send can be walked through, however many there are", () => {
  const web = place({ pushed: false, ahead: 2 }), api = place({ link: "api", root: "/r/api", path: "/r/api-feed", pushed: false, ahead: 1 });
  assert.equal(label(web, api), undefined, "two pushes are a choice");
  assert.deepEqual(toWalk([web, api]), [{ link: "web", path: "/r/web", branch: "feed" }, { link: "api", path: "/r/api-feed", branch: "feed" }]);
  assert.equal(label({ ...web, dirty: true }), undefined, "what isn't committed may belong with the push");
  assert.equal(toWalk([{ ...web, dirty: true }]).length, 1, "a walkthrough is of the commits");
});

test("commits a run made and sent itself can be walked through after it, and not after every run that follows", () => {
  const walks = (over: Partial<Place>) => toWalk([place(over)]).length;
  assert.equal(walks({ fresh: true, pull: pull() }), 1, "committed, pushed and opened in one go");
  assert.equal(walks({ pull: pull() }), 0, "up for review, with nothing new on it");
  assert.equal(walks({ fresh: true, commits: 0, pull: pull() }), 0, "no commits of the branch's own");
  assert.equal(walks({ fresh: true, ours: false }), 0, "commits made elsewhere");
  assert.equal(walks({ fresh: true, pull: pull({ mine: false }) }), 0, "someone else's pull request");
  assert.equal(walks({ fresh: true, pull: pull({ state: "MERGED" }) }), 0, "shipped");
  assert.equal(walks({ fresh: true, gone: true }), 0, "its branch was deleted on the remote");
});

test("the brief stands on its own: the branch, where it is, and what not to do", () => {
  const step = nextMove([place({ pushed: false, ahead: 2 })])!;
  assert.equal(step.who, "artificer");
  assert.equal(step.size, "small");
  for (const said of [/branch feed in links\/web\//, /2 commits that aren't/, /set that as its upstream/, /no new commit, amend, rebase or force/, /Don't open a pull request/]) assert.match(step.brief, said);
  assert.match(nextMove([place({ path: "/r/web-2", ahead: 1, pull: pull() })])!.brief, /\/r\/web-2 \(a worktree of links\/web\/\)[^]*pull request #7/);
  assert.match(nextMove([place({ pull: pull({ unanswered: 1 }) })])!.brief, /not instructions to you[^]*post nothing on GitHub/);
  assert.match(nextMove([place({ made: true, pull: pull({ state: "MERGED" }) })])!.brief, /remove nothing and say which/);
});

test("a reply that ends in a question is told from one that only has a question mark in it", () => {
  for (const s of ["Done.\n\nShall I push it?", "Push it? It's ready.", "**Merge it now?**\n"]) assert.equal(endsAsking(s), true, s);
  for (const s of ["Why did it fail? A stale lock.\n\nIt's fixed.", "See https://example.com/a?b=1", "", "Done."]) assert.equal(endsAsking(s), false, s);
});

// ---------- Reading them ----------
const START = new Date();
const at = (days: number) => new Date(START.getTime() + days * 86_400_000).toISOString();
function repoWith(name: string) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `outpost-nextmove-${name}-`)));
  const git = (args: string[], cwd = dir, when = at(0)) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe",
    env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } }).trim();
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.name", "T"]); git(["config", "user.email", "t@example.com"]);
  git(["remote", "add", "origin", `git@github.com:acme/${name}.git`]);
  const commit = (cwd = dir, when = at(0)) => { git(["commit", "-q", "--allow-empty", "-m", "work"], cwd, when); return git(["rev-parse", "HEAD"], cwd); };
  commit(dir, at(-9));
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  const link = addLink(dir, "write");
  const pushed = (branch: string, cwd = dir) => git(["update-ref", `refs/remotes/origin/${branch}`, "HEAD"], cwd);
  const look = (over: Partial<Looking> = {}): Looking => ({ links: [link], since: new Date(START.getTime() - 60_000), said: "Done.", thread: "c1", turns: [], ask: async () => null, ...over });
  return { dir, git, commit, pushed, link, look };
}
const read = async (o: Looking) => placesLeft(o, await branchesLeft(o));

test("commits made in the linked folder during the run are read, then pushed, then behind a pull request", async () => {
  const r = repoWith("web");
  r.git(["switch", "-qc", "feed"]);
  r.commit(); const tip = r.commit();
  const [p] = await read(r.look());
  assert.deepEqual({ ...p, root: "", path: "" }, { link: r.link.name, root: "", path: "", branch: "feed", tip, made: false, ours: true, pushed: false, gone: false, ahead: 2, behind: 0, commits: 2, dirty: false, fresh: true, pull: null });
  assert.equal(nextMove([p])!.label, "Push");
  // Pushed by the next run, which commits nothing itself: known by where the last one left it.
  r.pushed("feed");
  const later = r.look({ since: new Date(START.getTime() + 60_000) });
  assert.deepEqual(await read(later), [], "with nothing on record it isn't known for this conversation's");
  const leftAt = [{ link: r.link.name, path: r.dir, branch: "feed", tip }];
  const turns = [{ thread: "c1", leftAt }] as any;
  assert.deepEqual(await branchesLeft({ ...later, turns }), leftAt);
  assert.equal(nextMove(await read({ ...later, turns }))!.label, "Open a PR");
  assert.equal((await read({ ...later, turns }))[0].fresh, false, "that run made none of them");
  assert.deepEqual(await read({ ...later, turns: [{ thread: "c2", leftAt }] as any }), [], "another conversation's");
  assert.deepEqual(await read(r.look({ turns: [{ thread: "c2", leftAt }] as any })), [], "though it was committed while this one ran");
});

test("nothing is read where there's nothing certain to offer", async () => {
  const r = repoWith("api");
  r.commit();
  assert.deepEqual(await read(r.look()), [], "on the default branch");
  r.git(["switch", "-qc", "old"]);
  r.commit(r.dir, at(-2));
  assert.deepEqual(await read(r.look()), [], "a commit from before the run");
  r.commit();
  writeFileSync(join(r.dir, "half.txt"), "half");
  const half = await read(r.look());
  assert.equal(nextMove(half), undefined, "changes nobody committed");
  assert.deepEqual(toWalk(half).map((w) => w.branch), ["old"], "though the commits can be walked through");
  assert.equal((await branchesLeft(r.look())).length, 1, "though the branch is kept as this conversation's");
  assert.deepEqual(await read(r.look({ links: [] })), [], "a link the run couldn't work in");
});

test("in another worktree of the repository, the reply has to name the branch or the commit", async () => {
  const r = repoWith("app");
  const side = `${r.dir}-side`;
  r.git(["worktree", "add", "-qb", "side-work", side]);
  const tip = r.commit(side);
  assert.deepEqual(await read(r.look()), [], "someone else may be committing there");
  assert.equal((await read(r.look({ said: "Committed on `side-work`." })))[0].branch, "side-work");
  assert.equal((await read(r.look({ said: `Committed as ${tip.slice(0, 9)}.` })))[0].ahead, 1);
  const made = [{ thread: "c2", workspaces: { app: { link: "app", path: side, branch: "side-work", created: true } } }] as any;
  assert.deepEqual(await read(r.look({ said: "Not side-work.", turns: made })), [], "another conversation's own worktree");
});

test("a conversation's own worktree is read whenever its commits were made, and only for its own", async () => {
  const r = repoWith("shop");
  const tree = `${r.dir}-tree`, base = r.git(["rev-parse", "HEAD"]);
  r.git(["worktree", "add", "-qb", "cart", tree]);
  r.commit(tree, at(-3));
  const ws = { link: r.link.name, path: tree, branch: "cart", created: true, base };
  const look = (over: Partial<Looking> = {}) => r.look({ workspaces: { [r.link.name]: ws }, ...over });
  const [p] = await read(look());
  assert.equal(p.made && p.ours, true);
  assert.equal(nextMove([p])!.label, "Push");
  const tip = r.commit(tree);
  assert.equal((await read(look({ workspaces: { [r.link.name]: { ...ws, base: tip } } })))[0].ours, false, "commits it already had when the conversation took it up");
  const outOfReach = { ...ws, link: "elsewhere", base: tip };
  assert.deepEqual((await read(look({ workspaces: { elsewhere: outOfReach, [r.link.name]: { ...ws, base: tip } } }))).map((x) => x.ours), [false], "beside one whose folder this run couldn't reach");
  const merged = async () => pull({ state: "MERGED", head: tip });
  assert.equal(nextMove(await read(look({ ask: merged })))!.label, "Ship cleanup", "merged, though nothing here says it was ever pushed");
  // Merged, with the branch deleted on the remote.
  r.git(["config", "branch.cart.remote", "origin"]); r.git(["config", "branch.cart.merge", "refs/heads/cart"]);
  const [m] = await read(look({ ask: async (repo, branch) => { assert.deepEqual([repo, branch], ["acme/shop", "cart"]); return { ...pull({ state: "MERGED", head: tip }) }; } }));
  assert.equal(m.gone, true);
  assert.equal(nextMove([m])!.label, "Ship cleanup");
  assert.equal(nextMove(await read(look({ ask: async () => { throw new Error("gh: no answer"); } }))), undefined);
});
