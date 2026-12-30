// Catching a linked folder up with its remote: what moves, what's left as it is and why, and that
// it's only ever a fast-forward. The remote is a bare repository beside it, pushed to from a second clone.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("linkcatchup");
const temp = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), `outpost-${name}-`)));
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const origin = temp("origin"), away = temp("away"), repo = temp("linked"), plain = temp("plain");
const mine = (dir: string) => { git(dir, "config", "user.email", "test@example.com"); git(dir, "config", "user.name", "Test"); };
git(origin, "init", "-q", "--bare", "-b", "main");
git(away, "init", "-q", "-b", "main");
mine(away);
git(away, "remote", "add", "origin", origin);
// A commit on the remote's `branch`, made somewhere else.
let n = 0;
const pushed = (branch = "main", file = "app.txt") => {
  if (git(away, "symbolic-ref", "--short", "HEAD") !== branch) git(away, "switch", "-q", branch);
  writeFileSync(join(away, file), `v${++n}\n`);
  git(away, "add", "-A");
  git(away, "commit", "-qm", `change ${n}`);
  git(away, "push", "-q", "origin", branch);
};
pushed();
git(repo, "clone", "-q", origin, ".");
mine(repo);

const { addLink, removeLink } = await import("./links.service.ts");
const { catchUpLinks, catchUpLine, fetchFailed } = await import("./linkcatchup.service.ts");
const repos = await import("./repos.service.ts");
const { withExpedition } = await import("../run/context.service.ts");
const { rl } = await import("../run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise

const link = addLink(repo, "write");
const other = addLink(plain, "read"); // a linked folder that's no repository
const one = async () => (await catchUpLinks(link.name))[0];
const head = (dir: string, ref = "HEAD") => git(dir, "rev-parse", ref);
const app = () => readFileSync(join(repo, "app.txt"), "utf8");

test("on its branch and behind: the folder's files move forward, and a second look finds nothing to do", async () => {
  pushed(); pushed();
  const r = await one();
  assert.deepEqual({ ok: r.ok, branch: r.branch, moved: r.moved, files: r.files }, { ok: true, branch: "main", moved: 2, files: true });
  assert.match(r.said.join("\n"), new RegExp(`Moved main forward 2 commits, to origin/main: links/${link.name} has the new files\\.`));
  assert.equal(head(repo), head(away));
  assert.equal(app(), `v${n}\n`);

  const again = await one();
  assert.deepEqual({ ok: again.ok, moved: again.moved, files: again.files }, { ok: true, moved: 0, files: false });
  assert.match(again.said.join("\n"), /main is up to date with origin\/main\./);
  assert.equal(again.uncompared, undefined, "it was compared with the branch it follows");
});

test("every linked folder is looked at, and one that's no repository is passed over", async () => {
  const all = await catchUpLinks();
  assert.deepEqual(all.map((f) => f.link), [link.name]);
  assert.match(catchUpLine(all), /Nothing to move in 1 linked folder\./);
  assert.equal(catchUpLine([]), "No linked folder is a git repository.");
  await assert.rejects(catchUpLinks("nope"), /No linked folder named "nope"/);
  await assert.rejects(catchUpLinks(other.name), /isn't a git repository of its own/);
});

test("on a branch of its own: main's ref moves and the folder's files don't; a pushed branch is pulled", async () => {
  git(repo, "switch", "-q", "-c", "feature");
  writeFileSync(join(repo, "mine.txt"), "mine\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "mine");
  const was = head(repo);
  pushed();
  const r = await one();
  assert.deepEqual({ ok: r.ok, branch: r.branch, moved: r.moved, files: r.files }, { ok: true, branch: "feature", moved: 1, files: false });
  assert.match(r.said.join("\n"), /feature follows no branch on a remote/);
  assert.equal(r.uncompared, "upstream", "the branch it's on was compared with nothing");
  assert.match(r.said.join("\n"), /Moved main forward 1 commit, to origin\/main\./);
  assert.equal(head(repo), was, "the folder is where it was");
  assert.equal(head(repo, "main"), head(away, "main"));

  // Pushed, and then moved on somewhere else: it's pulled, as main is when the folder is on main.
  git(repo, "push", "-q", "-u", "origin", "feature");
  git(away, "fetch", "-q", "origin");
  git(away, "switch", "-q", "feature");
  pushed("feature", "mine.txt");
  const pulled = await one();
  assert.deepEqual({ moved: pulled.moved, files: pulled.files, uncompared: pulled.uncompared }, { moved: 1, files: true, uncompared: undefined });
  assert.equal(head(repo), head(away, "feature"));
  git(repo, "switch", "-q", "main");
});

test("edits that aren't committed, or commits of its own: left as it is, with why", async () => {
  pushed();
  const before = head(repo);
  writeFileSync(join(repo, "app.txt"), "half-done\n");
  const dirty = await one();
  assert.deepEqual({ ok: dirty.ok, moved: dirty.moved, files: dirty.files, left: dirty.left }, { ok: true, moved: 0, files: false, left: true });
  assert.match(dirty.said.join("\n"), /main is 1 commit behind origin\/main, but links\/\S+ has edits that aren't committed/);
  assert.equal(app(), "half-done\n");
  assert.equal(head(repo), before);
  git(repo, "checkout", "-q", "--", "app.txt");

  writeFileSync(join(repo, "local.txt"), "local\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "a commit of its own");
  const own = head(repo);
  const split = await one();
  assert.equal(split.moved, 0);
  assert.match(split.said.join("\n"), /main is 1 commit behind origin\/main and has 1 commit that origin\/main doesn't, so it can't just move forward/);
  assert.equal(head(repo), own, "nothing was merged or thrown away");
  git(repo, "reset", "-q", "--hard", "HEAD~1");
});

test("a run working in the folder holds its files; one in a worktree of its own doesn't", async () => {
  const before = head(repo);
  const held = await withExpedition({ id: "exp-here" }, one);
  assert.equal(held.moved, 0);
  assert.match(held.said.join("\n"), /is working in links\/\S+, so its files were left as they are/);
  assert.equal(head(repo), before);

  const ws = await repos.prepareWorkspaces({ [link.name]: { mode: "new" } }, "Work somewhere else", "abcd1234");
  const free = await withExpedition({ id: "exp-apart", workspaces: ws }, one);
  assert.deepEqual({ moved: free.moved, files: free.files }, { moved: 1, files: true });
  assert.equal(head(repo), head(away, "main"));
});

test("main checked out in a worktree whose folder isn't there (a disk that's away): left as it is, until git is told the worktree is gone", async () => {
  // The folder goes onto a branch of its own, and main into a worktree somewhere else.
  git(repo, "switch", "-q", "-c", "side");
  const tree = join(temp("trees"), "main-tree");
  git(repo, "worktree", "add", "-q", tree, "main");
  pushed();
  const was = head(repo, "main");
  const there = await one();
  assert.match(there.said.join("\n"), /main is 1 commit behind origin\/main, and it's checked out in the worktree \S+main-tree, so it was left as it is\./);

  // Its folder away: git still has main down as checked out there, so main isn't moved under it.
  renameSync(tree, `${tree}-away`);
  const gone = await one();
  assert.deepEqual({ ok: gone.ok, moved: gone.moved, left: gone.left }, { ok: true, moved: 0, left: true });
  assert.match(gone.said.join("\n"), /main is 1 commit behind origin\/main, and git has it checked out in the worktree \S+main-tree, whose folder isn't there right now/);
  assert.equal(head(repo, "main"), was);

  // Back again: the worktree's own files are still at main, as they were left.
  renameSync(`${tree}-away`, tree);
  assert.equal(git(tree, "status", "--porcelain"), "");
  assert.equal(head(tree), was);

  // Gone for good, and git told so: main moves.
  renameSync(tree, `${tree}-away`);
  git(repo, "worktree", "prune");
  const pruned = await one();
  assert.match(pruned.said.join("\n"), /Moved main forward 1 commit, to origin\/main\./);
  assert.equal(head(repo, "main"), head(away, "main"));
  git(repo, "switch", "-q", "main");
  git(repo, "branch", "-q", "-D", "side");
});

test("nothing to compare with says which: on no branch, or with no remote at all", async () => {
  git(repo, "switch", "-q", "--detach");
  const loose = await one();
  assert.deepEqual({ ok: loose.ok, branch: loose.branch, uncompared: loose.uncompared }, { ok: true, branch: "", uncompared: "detached" });
  assert.match(loose.said.join("\n"), /It's on no branch/);
  git(repo, "switch", "-q", "main");

  git(repo, "remote", "rename", "origin", "elsewhere");
  git(repo, "branch", "--unset-upstream");
  const unfollowed = await one();
  assert.deepEqual({ ok: unfollowed.ok, moved: unfollowed.moved, uncompared: unfollowed.uncompared }, { ok: true, moved: 0, uncompared: "upstream" });
  assert.match(unfollowed.said.join("\n"), /It has no remote called origin, and main follows no branch on another/);
  git(repo, "remote", "rename", "elsewhere", "origin");
  git(repo, "branch", "-q", "--set-upstream-to=origin/main");

  const alone = temp("alone");
  git(alone, "init", "-q", "-b", "main");
  mine(alone);
  git(alone, "commit", "-q", "--allow-empty", "-m", "start");
  const none = addLink(alone, "write");
  const r = (await catchUpLinks(none.name))[0];
  assert.deepEqual({ ok: r.ok, moved: r.moved, uncompared: r.uncompared }, { ok: true, moved: 0, uncompared: "remote" });
  assert.match(r.said.join("\n"), /It has no remote, so there's nothing to catch it up from\./);
  removeLink(none.name);
});

test("Outpost's own checkout, linked as a folder: nothing is fetched or moved, and its own update is named instead", async () => {
  pushed();
  const was = head(repo), heard = head(repo, "refs/remotes/origin/main");
  // The linked clone stands in for the folder the code runs from (the real one is this test's own checkout).
  const [r] = await catchUpLinks(link.name, repo);
  assert.deepEqual({ ok: r.ok, branch: r.branch, moved: r.moved, files: r.files, left: r.left, uncompared: r.uncompared }, { ok: true, branch: "main", moved: 0, files: false, left: undefined, uncompared: "own" });
  assert.equal(r.said.length, 1);
  assert.match(r.said[0], new RegExp(`^links/${link.name} is the folder Outpost itself runs from, so nothing was fetched and it was left as it is`));
  assert.match(r.said[0], /Outpost's own update does all three: the star chart's Updates panel, or npm run catch-up in that folder\.$/);
  assert.equal(head(repo), was);
  assert.equal(head(repo, "refs/remotes/origin/main"), heard, "not even fetched");
  assert.equal(app(), `v${n - 1}\n`);
  assert.match(catchUpLine([r]), /Nothing to move in 1 linked folder\./);

  // The same folder under another name for it (a symlink) is still the one.
  const alias = join(temp("alias"), "outpost");
  symlinkSync(repo, alias);
  assert.match((await catchUpLinks(link.name, alias))[0].said[0], /is the folder Outpost itself runs from/);
  assert.equal(head(repo), was);

  // Any other folder is caught up as ever: this one was a commit behind all along.
  const moved = await one();
  assert.deepEqual({ moved: moved.moved, files: moved.files }, { moved: 1, files: true });
  assert.equal(head(repo), head(away));
});

test("a remote that can't be reached: said, and nothing is taken to be up to date", async () => {
  git(repo, "remote", "set-url", "origin", join(tmpdir(), "outpost-no-such-remote.git"));
  const r = await one();
  assert.equal(r.ok, false);
  assert.match(r.said.join("\n"), /Couldn't fetch from origin/);
  assert.match(catchUpLine([r]), new RegExp(`Couldn't catch up links/${link.name}\\.`));
  git(repo, "remote", "set-url", "origin", origin);
});

test("a fetch GitHub refuses says which account it went as, and where to choose another", () => {
  const unseen = "remote: Repository not found. fatal: repository 'https://github.com/acme/app.git/' not found";
  const asOutpost = fetchFailed("origin", unseen, "octo-home");
  assert.match(asOutpost, /^Couldn't fetch from origin as octo-home: remote: Repository not found\./);
  assert.match(asOutpost, /not found\. GitHub says that of a repository the account can't see\. octo-home is this outpost's GitHub account: if another of yours has this repository, choose it in the status menu, then catch up again\.$/);

  // No account chosen: it went as your own git has it, and that's said.
  const asYours = fetchFailed("origin", unseen, null);
  assert.match(asYours, /^Couldn't fetch from origin: remote: Repository not found\./);
  assert.match(asYours, /This outpost has chosen no GitHub account, so the fetch went as your own git has it/);
  assert.match(fetchFailed("origin", "fatal: Authentication failed for 'https://github.com/acme/app.git/'", "octo-home"), /GitHub didn't take the sign-in\. octo-home is this outpost's GitHub account/);

  // Anything else, and any remote that isn't GitHub's, is git's own words and no more.
  assert.equal(fetchFailed("origin", "fatal: unable to access: Could not resolve host: github.com", "octo-home"), "Couldn't fetch from origin as octo-home: fatal: unable to access: Could not resolve host: github.com");
  assert.equal(fetchFailed("origin", unseen), `Couldn't fetch from origin: ${unseen}`);
});
