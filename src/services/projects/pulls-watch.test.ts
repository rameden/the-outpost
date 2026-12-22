// An open pull request stays watched until it's merged or closed, whatever becomes of the worktree
// it was opened from. Run through the real look, with a stand-in for the GitHub CLI.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("pulls-watch");
const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-prwatch-")));

// gh, as far as the watch asks it: `pr view [address]`, answered from hub/<number>.json, or by the
// branch that's checked out where it's run (hub/of-<branch> has the number). hub/down: GitHub can't be reached.
const hub = join(scratch, "hub"), bin = join(scratch, "bin"), LOG = join(hub, "log");
mkdirSync(hub); mkdirSync(bin);
writeFileSync(join(bin, "gh"), `#!/bin/sh
printf '%s\\n' "$*" >> "${LOG}"
if [ -f "${hub}/down" ]; then echo "error connecting to api.github.com" >&2; exit 1; fi
if [ "$1 $2" != "pr view" ]; then echo "[]"; exit 0; fi
case "$3" in
  https://*) n=\${3##*/};;
  *) n=$(cat "${hub}/of-$(git symbolic-ref --short HEAD)" 2>/dev/null);;
esac
if [ -n "$n" ] && [ -f "${hub}/$n.json" ]; then cat "${hub}/$n.json"; else echo "no pull requests found for branch" >&2; exit 1; fi
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
const calls = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n") : []);
const urlOf = (n: number) => `https://github.com/acme/web/pull/${n}`;
const onGitHub = (n: number, branch: string, over: object = {}) => {
  writeFileSync(join(hub, `${n}.json`), JSON.stringify({ number: n, url: urlOf(n), title: `Pull ${n}`, state: "OPEN", headRefName: branch, mergeable: "MERGEABLE", ...over }));
  writeFileSync(join(hub, `of-${branch}`), String(n));
};

const P = await import("./pulls.service.ts");
const repos = await import("./repos.service.ts");
const tickets = await import("./tickets.service.ts");
const { addLink, removeLink } = await import("./links.service.ts");
const { removeConversation } = await import("./conversations.service.ts");
const { THREADS_PATH } = await import("../../stores/threads.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => { rl.close(); rmSync(scratch, { recursive: true, force: true }); });

const repo = join(scratch, "web");
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
execFileSync("git", ["init", "-q", "--bare", join(scratch, "remote.git")]);
execFileSync("git", ["init", "-q", "-b", "main", repo]);
git(repo, "config", "user.email", "t@example.com"); git(repo, "config", "user.name", "T");
git(repo, "commit", "-q", "--allow-empty", "-m", "first");
git(repo, "remote", "add", "origin", join(scratch, "remote.git"));
git(repo, "push", "-q", "-u", "origin", "main");
const link = addLink(repo, "write");

// A worktree with its branch pushed, and a conversation's turn in it.
let clock = Date.now() - 60_000;
const turn = (thread: string, path: string, branch: string, ticket?: string, reply = "Done.") => appendFileSync(THREADS_PATH, JSON.stringify({ thread, expedition: `run-${clock}`, agent: "quartermaster", direct: false,
  time: new Date(clock += 10).toISOString(), task: "Speed up the feed", reply, status: "done", ...(ticket ? { ticket } : {}), workspaces: { [link.name]: { link: link.name, path, branch, created: true } } }) + "\n");
const pushed = (branch: string) => {
  const path = join(scratch, "web-camp", branch);
  git(repo, "worktree", "add", "-q", "-b", branch, path);
  git(path, "push", "-q", "-u", "origin", branch);
  return path;
};
const removeTree = (path: string) => repos.removeWorkspace({ link: link.name, path });
const watched = async () => (await P.checkPullRequests()).map((p) => `${p.number} ${p.state}`).sort();

beforeEach(() => { // each test its own conversations and pull requests
  for (const f of [P.PRWATCH_PATH, P.PULLS_PATH, THREADS_PATH, LOG, join(hub, "down")]) rmSync(f, { force: true });
  P.refused.clear();
});

test("a pull request whose worktree was removed stays watched, and its merge finishes the ticket", async () => {
  const [t] = tickets.createTickets([{ title: "Speed up the feed" }]);
  const path = pushed("feed");
  onGitHub(1, "feed", { comments: [{ body: "Please look at the cache." }] });
  turn("c1", path, "feed", t.key);
  assert.deepEqual(await watched(), ["1 OPEN"]);
  await removeTree(path);
  assert.ok(!existsSync(path));

  writeFileSync(join(hub, "down"), "");
  assert.deepEqual(await watched(), ["1 OPEN"], "GitHub out of reach: kept as it was");
  rmSync(join(hub, "down"));
  P.refused.clear(); // the wait after it is a test of its own, below
  onGitHub(1, "feed", { comments: [{ body: "Please look at the cache." }, { body: "And the index." }] });
  const [p] = await P.checkPullRequests();
  assert.deepEqual([p.comments, p.path, p.elsewhere], [2, path, undefined], "what's said on it since is read");

  // Its feedback can still be brought in, asked about by its address from the linked folder.
  assert.equal(P.followedUrl(path), urlOf(1));
  assert.match((await repos.pullRequestFeedback({ link: link.name, path }, P.followedUrl(path))).text, /And the index\./);
  await assert.rejects(repos.pullRequestFeedback({ link: link.name, path }), /isn't a worktree/, "with no address there's nothing to ask");

  onGitHub(1, "feed", { state: "MERGED" });
  assert.deepEqual(await watched(), ["1 MERGED"]);
  assert.equal(tickets.loadTickets().find((x) => x.key === t.key)?.status, "done");
  rmSync(LOG);
  assert.deepEqual(await watched(), ["1 MERGED"]);
  assert.deepEqual(calls(), [], "and once merged it isn't asked about again");
});

test("a merge is seen when the branch's upstream went with it, or the worktree is on another branch by then", async () => {
  const a = pushed("gone-upstream"), b = pushed("switched");
  onGitHub(2, "gone-upstream"); onGitHub(3, "switched");
  turn("c2", a, "gone-upstream"); turn("c3", b, "switched");
  assert.deepEqual(await watched(), ["2 OPEN", "3 OPEN"]);
  git(a, "push", "-q", "origin", "--delete", "gone-upstream");
  git(b, "switch", "-q", "-c", "not-pushed");
  const states = await P.checkPullRequests();
  assert.deepEqual(states.map((p) => [p.number, !!p.elsewhere]).sort(), [[2, false], [3, true]], "only the switched one is on another branch than its worktree");
  // Pushed, but with no pull request of its own: the one before is still asked about.
  git(b, "push", "-q", "-u", "origin", "not-pushed");
  onGitHub(2, "gone-upstream", { state: "MERGED" }); onGitHub(3, "switched", { state: "CLOSED" });
  assert.deepEqual(await watched(), ["2 MERGED", "3 CLOSED"]);
});

test("a conversation given a new worktree keeps the pull request from the one before, and doesn't finish its ticket while there's another open", async () => {
  const [t] = tickets.createTickets([{ title: "Two parts" }]);
  const first = pushed("part-one"), second = pushed("part-two");
  onGitHub(4, "part-one"); onGitHub(5, "part-two");
  turn("c4", first, "part-one", t.key);
  assert.deepEqual(await watched(), ["4 OPEN"]);
  turn("c4", second, "part-two", t.key);
  assert.deepEqual(await watched(), ["4 OPEN", "5 OPEN"]);
  onGitHub(4, "part-one", { state: "MERGED" });
  assert.deepEqual(await watched(), ["4 MERGED", "5 OPEN"]);
  assert.notEqual(tickets.loadTickets().find((x) => x.key === t.key)?.status, "done");
  onGitHub(5, "part-two", { state: "MERGED" });
  assert.deepEqual(await watched(), ["4 MERGED", "5 MERGED"]);
  assert.equal(tickets.loadTickets().find((x) => x.key === t.key)?.status, "done");
});

test("the same pull request under a new worktree is one line, and what you'd seen of it stays seen", async () => {
  const path = pushed("moved");
  onGitHub(6, "moved", { comments: [{ body: "Rename this." }] });
  turn("c5", path, "moved");
  const [was] = await P.checkPullRequests();
  assert.equal(P.markSeen(path), true);
  await removeTree(path);
  const again = join(scratch, "web-camp", "moved-again");
  git(repo, "worktree", "add", "-q", again, "moved");
  turn("c5", again, "moved");
  const now = await P.checkPullRequests();
  assert.deepEqual(now.map((p) => [p.number, p.path, p.firstSeen, P.needsYou(p)]), [[6, again, was.firstSeen, false]]);
});

test("a second pull request from the same worktree doesn't push out the first while that's open", async () => {
  const path = pushed("stack-one");
  onGitHub(7, "stack-one", { comments: [{ body: "One thing." }] });
  turn("c6", path, "stack-one");
  await P.checkPullRequests();
  git(path, "switch", "-q", "-c", "stack-two"); git(path, "push", "-q", "-u", "origin", "stack-two");
  onGitHub(8, "stack-two");
  assert.deepEqual(await watched(), ["7 OPEN", "8 OPEN"]);
  const line = (n: number) => P.prStates().find((p) => p.number === n)!;
  assert.equal(line(8).path, path, "the worktree's own is the newer one");
  assert.notEqual(line(7).path, path);
  // The older one is still its own line to act on: its feedback is found by its address, and marked as seen by itself.
  assert.equal(P.followedUrl(line(7).path), urlOf(7));
  assert.equal(P.markSeen(line(7).path), true);
  assert.deepEqual(await watched(), ["7 OPEN", "8 OPEN"]);
  assert.equal(P.needsYou(line(7)), false);
  onGitHub(7, "stack-one", { state: "MERGED" });
  assert.deepEqual(await watched(), ["7 MERGED", "8 OPEN"]);
});

test("deleting the conversation lets go of its pull request; conversations that can't be read don't", async () => {
  const path = pushed("dropped");
  onGitHub(9, "dropped");
  turn("c7", path, "dropped");
  assert.deepEqual(await watched(), ["9 OPEN"]);
  rmSync(THREADS_PATH);
  assert.deepEqual(await watched(), ["9 OPEN"]);
  removeConversation("c7");
  assert.deepEqual(await watched(), []);
});

test("a pull request GitHub gives no answer for is asked about less and less, and not at all while its folder isn't linked", async () => {
  const path = pushed("refused");
  onGitHub(10, "refused");
  turn("c8", path, "refused");
  await P.checkPullRequests();
  await removeTree(path);
  const asked = async () => { rmSync(LOG, { force: true }); assert.deepEqual(await watched(), ["10 OPEN"], "kept as it was"); return calls().length; };
  assert.equal(await asked(), 1);
  writeFileSync(join(hub, "down"), "");
  assert.equal(await asked(), 1);
  assert.equal(await asked(), 0, "left alone for a while");
  let now = 0;
  const wait = P.refused.get(urlOf(10))!;
  wait.clock = () => now;
  wait.until = 0;
  const at: number[] = [];
  for (now = 0; now < 60 * 60_000; now += 60_000) if (await asked()) at.push(now / 60_000);
  assert.deepEqual(at, [0, 4, 12, 27, 42, 57], "minutes: twice as long each time, up to fifteen");
  rmSync(join(hub, "down"));
  now += 60 * 60_000;
  assert.equal(await asked(), 1);
  assert.equal(await asked(), 1, "an answer puts it back to every minute");
  // Its folder isn't linked any more: nothing to ask from, or for.
  removeLink(link.name);
  try {
    assert.equal(await asked(), 0);
  } finally { addLink(repo, "write"); }
  assert.equal(await asked(), 1);
});

test("a linked folder that's gone is said to be, not that the GitHub CLI is missing", async () => {
  const dir = join(scratch, "moved-away");
  execFileSync("git", ["init", "-q", dir]);
  const gone = addLink(dir, "read");
  rmSync(dir, { recursive: true });
  await assert.rejects(repos.pullRequestFeedback({ link: gone.name, path: join(scratch, "nowhere") }, urlOf(1)), /isn't there any more/);
  removeLink(gone.name);
});

test("a look that finds nothing new saves nothing, for one the conversation has moved on from too", async () => {
  const first = pushed("order-one"), second = pushed("order-two");
  onGitHub(11, "order-one", { comments: [{ body: "One thing." }] });
  turn("c9", first, "order-one");
  await P.checkPullRequests();
  P.markSeen(first);
  // Under a new worktree, on another branch than the pull request's: what was seen is carried over to it.
  turn("c9", second, "order-two", undefined, `Opened ${urlOf(11)}`);
  writeFileSync(P.PULLS_PATH, JSON.stringify({ fetched: new Date().toISOString(), login: "me", pulls: [{ url: urlOf(11), number: 11, repo: "acme/web", link: link.name, title: "Pull 11", branch: "order-one", state: "OPEN", created: new Date(clock).toISOString(), said: [], failing: [], heard: [] }] }));
  const p = (await P.checkPullRequests()).find((x) => x.path === second);
  assert.deepEqual([p?.number, p?.elsewhere, p?.seen?.comments], [11, true, 1]);
  const was = readFileSync(P.PRWATCH_PATH, "utf8");
  await P.checkPullRequests();
  assert.equal(readFileSync(P.PRWATCH_PATH, "utf8"), was);
});
