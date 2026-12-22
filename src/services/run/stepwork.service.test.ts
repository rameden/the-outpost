// Where each step's work is, asked of git as it is, when a run picks a board up (the other audit's
// finding 18): in real repositories in a temp folder, with nothing timed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import type { StepWork } from "./planboard.service.ts";

enterSandbox("stepwork");
const { whereNow } = await import("./stepwork.service.ts");
const { boardFrom, boardToKeep, goesNow, waitsOn, finishedBefore } = await import("./planboard.service.ts");

const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-stepwork-")));
let made = 0;
// A repository with one commit, and what the tests do in it.
function repo() {
  const root = join(scratch, `repo-${++made}`);
  mkdirSync(root);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(root, "app.txt"), "v1\n");
  git("add", "-A"); git("commit", "-qm", "first");
  // A quest's work kept on a branch: one commit on top of where the folder was, and the folder left as it is.
  const keep = (branch: string, file: string, text: string) => {
    const base = git("rev-parse", "HEAD");
    git("checkout", "-q", "-b", branch);
    writeFileSync(join(root, file), text);
    git("add", "-A"); git("commit", "-qm", `work on ${branch}`);
    const tip = git("rev-parse", "HEAD");
    git("update-ref", `refs/outpost/quests/${branch.replace(/\W/g, "-")}`, tip); // the quest's private ref, which outlives its branch
    git("checkout", "-q", "main");
    return { base, tip };
  };
  return { root, git, keep, write: (file: string, text: string) => writeFileSync(join(root, file), text) };
}
const STEPS = [{ n: 1, text: "a" }, { n: 2, text: "b", after: [1] }, { n: 3, text: "c", after: [2] }];
const done = (n: number, work?: StepWork) => ({ n, who: "Artificer", report: `Step ${n} done.`, ...(work ? { work } : {}) });
const left = (n: number, work: StepWork, why = "kept") => ({ ...done(n, work), why });
const at = (root: string) => ({ links: ["web"], root: (link: string) => (link === "web" ? root : undefined) });
const kept = (branch: string, k: { base: string; tip: string }, why = "its checks failed"): StepWork =>
  ({ status: "done", places: [{ link: "web", at: "branch", branch, tip: k.tip, base: k.base, why }] });

test("work committed in the folder is finished while the folder's branch has the commit, and not once it doesn't", async () => {
  const r = repo();
  r.write("b.txt", "step 1\n"); r.git("add", "-A"); r.git("commit", "-qm", "step 1");
  const commit = r.git("rev-parse", "HEAD");
  const saved = { steps: STEPS, done: [done(1, { status: "done", places: [{ link: "web", at: "folder", commit }] })] };
  let board = boardFrom(saved);
  assert.deepEqual(await whereNow(board, at(r.root)), [], "nothing to say: it is where the board says");
  assert.ok(board.done.has(1));
  // The folder is put back to before that commit (or is on another branch now): the work isn't in it.
  r.git("reset", "-q", "--hard", "HEAD~1");
  board = boardFrom(saved);
  const said = await whereNow(board, at(r.root));
  assert.equal(board.done.has(1), false);
  assert.match(board.ended.get(1)!, /NOT in the folder \(it was committed in the folder as \w{10}, and the branch the folder is on now doesn't have that commit\)/);
  assert.match(said.join("\n"), /Step 1 had finished, and isn't taken as finished now/);
  assert.equal(goesNow(board, 2), false, "the step after it doesn't start on work that isn't there");
  // Back again (the reset undone): picked up a second time, it is finished once more.
  r.git("reset", "-q", "--hard", commit);
  const again = boardFrom(JSON.parse(JSON.stringify(boardToKeep(board))));
  await whereNow(again, at(r.root));
  assert.ok(again.done.has(1), "what the board said after one look isn't final: git is asked each time");
});

test("work that landed uncommitted has nothing in git to ask: it stands as it was recorded", async () => {
  const r = repo();
  const board = boardFrom({ steps: STEPS, done: [done(1, { status: "done", places: [{ link: "web", at: "folder", tip: "0".repeat(40) }] }), done(2, { status: "done", places: [{ link: "web", at: "nothing" }] })] });
  assert.deepEqual(await whereNow(board, at(r.root)), []);
  assert.deepEqual([...board.done], [1, 2]);
});

test("a step kept on its branch is still not in the folder after the restart; merged since, by hand, it is", async () => {
  const r = repo();
  const k = r.keep("outpost/quest-aaaa1111", "feature.txt", "the work\n");
  const saved = { steps: STEPS, done: [], unfinished: [left(1, kept("outpost/quest-aaaa1111", k))] };
  let board = boardFrom(saved);
  assert.deepEqual(await whereNow(board, at(r.root)), []);
  assert.equal(board.done.has(1), false, "kept on a branch is not merged");
  assert.match(board.ended.get(1)!, /is NOT in the folder: it is kept on the branch outpost\/quest-aaaa1111/);
  assert.match(finishedBefore(board, 1, false) ?? "", /^Not sent yet: step 1 .* NOT finished/);
  // You merge it yourself, then Resume.
  r.git("merge", "-q", "--no-ff", "-m", "merge the kept work", "outpost/quest-aaaa1111");
  board = boardFrom(saved);
  const said = await whereNow(board, at(r.root));
  assert.ok(board.done.has(1));
  assert.deepEqual(board.work.get(1)!.places, [{ link: "web", at: "folder", tip: k.tip }]);
  assert.match(said.join("\n"), /Step 1: what it changed in links\/web was kept on the branch outpost\/quest-aaaa1111, and is in the folder now\./);
  assert.equal(goesNow(board, 2), true);
});

test("the kept work applied to the folder without a commit counts as in it: its files read as the branch has them", async () => {
  const r = repo();
  const k = r.keep("outpost/quest-bbbb2222", "feature.txt", "the work\n");
  const saved = { steps: STEPS, done: [], unfinished: [left(1, kept("outpost/quest-bbbb2222", k, "it met other work in the same lines"))] };
  r.write("feature.txt", "nearly the work\n");
  let board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.equal(board.done.has(1), false, "a file that differs from the branch's isn't the branch's work");
  r.write("feature.txt", "the work\n"); // as `git diff base branch | git apply` leaves it
  board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.ok(board.done.has(1));
});

test("a kept branch that is gone: in the folder if its work is, lost if it isn't, with the commit named while it still exists", async () => {
  const r = repo();
  const k = r.keep("outpost/quest-cccc3333", "feature.txt", "the work\n");
  r.git("branch", "-D", "outpost/quest-cccc3333"); // clean-up took the branch; the quest's private ref still names the commit
  const saved = { steps: STEPS, done: [], unfinished: [left(1, kept("outpost/quest-cccc3333", k))] };
  let board = boardFrom(saved);
  const said = await whereNow(board, at(r.root));
  assert.equal(board.done.has(1), false);
  assert.equal(board.work.get(1)!.places[0].at, "lost");
  assert.match(board.ended.get(1)!, /NOT in the folder as it was kept \(never brought in, or brought in and changed since\), and the branch that kept it \(outpost\/quest-cccc3333\) is gone \(its work is still there as the commit \w{10}: `git branch outpost\/quest-cccc3333 \w{10}` in that repository brings the branch back\)/);
  assert.match(said.join("\n"), /was kept on the branch outpost\/quest-cccc3333, which is gone, and the folder's files don't read as that work left them: it was never brought in, or it was and has been changed since/);
  assert.equal(goesNow(board, 2), false);
  // Picked up again, still lost, and nothing new to say about it.
  const twice = boardFrom(JSON.parse(JSON.stringify(boardToKeep(board))));
  assert.deepEqual(await whereNow(twice, at(r.root)), []);
  assert.equal(twice.work.get(1)!.places[0].at, "lost");
  // The branch brought back as the note says: it is kept on its branch again.
  r.git("branch", "outpost/quest-cccc3333", k.tip);
  const back = boardFrom(JSON.parse(JSON.stringify(boardToKeep(twice))));
  await whereNow(back, at(r.root));
  assert.equal(back.work.get(1)!.places[0].at, "branch");
  // A branch that went because its work was merged (as the camp's own clean-up removes it): in the folder.
  r.git("merge", "-q", "--no-ff", "-m", "merge", "outpost/quest-cccc3333");
  r.git("branch", "-D", "outpost/quest-cccc3333");
  board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.ok(board.done.has(1));
  // And one whose commit is gone as well: lost, said plainly.
  const gone = boardFrom({ steps: STEPS, done: [], unfinished: [left(1, kept("outpost/quest-dddd4444", { base: k.base, tip: "1".repeat(40) }))] });
  await whereNow(gone, at(r.root));
  assert.match(gone.ended.get(1)!, /is gone \(and the commit that kept it is gone too\)/);
});

test("two steps kept on branches, the second after the first: neither is in, and bringing in the second alone doesn't finish the first", async () => {
  const r = repo();
  const a = r.keep("outpost/quest-eeee5555", "one.txt", "one\n");
  const b = r.keep("outpost/quest-ffff6666", "two.txt", "two\n");
  const saved = { steps: STEPS, done: [], unfinished: [left(1, kept("outpost/quest-eeee5555", a)), left(2, kept("outpost/quest-ffff6666", b))] };
  let board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.deepEqual([...board.done], []);
  assert.deepEqual(waitsOn(board, 3).map((h) => h.n), [2]);
  assert.deepEqual(waitsOn(board, 2).map((h) => h.n), [1]);
  r.git("merge", "-q", "--no-ff", "-m", "merge two", "outpost/quest-ffff6666");
  board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.deepEqual([...board.done], [2], "each step by its own work");
  assert.equal(board.work.get(1)!.places[0].at, "branch");
});

test("a step that was being brought in when the outpost went down: by what its branch holds, the same however many times the board is picked up", async () => {
  const r = repo();
  const base = r.git("rev-parse", "HEAD");
  // Killed before the worktree's work was committed to its branch: the branch is still where it was cut, and the work is in the worktree.
  const tree = join(scratch, `tree-${made}`);
  r.git("worktree", "add", "-q", "-b", "outpost/quest-9999aaaa", tree, base);
  writeFileSync(join(tree, "feature.txt"), "the step's work\n");
  const saved = { steps: STEPS, done: [], unfinished: [left(1, { status: "done", places: [{ link: "web", at: "landing", branch: "outpost/quest-9999aaaa", base }] }, "landing")] };
  let board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.equal(board.done.has(1), false, "a branch level with the folder says nothing of a worktree's uncommitted work");
  assert.match(board.ended.get(1)!, /was being brought into the folder when the \w+ went down, and is NOT known to be there: its changes are in its worktree, .*tree-\d+, not committed and not in the folder \(its branch is outpost\/quest-9999aaaa\)/);
  // Picked up a second time (Resume again, another restart), from what the first wrote: still not in the folder.
  for (let time = 2; time <= 3; time++) {
    board = boardFrom(JSON.parse(JSON.stringify(boardToKeep(board))));
    const said = await whereNow(board, at(r.root));
    assert.equal(board.done.has(1), false, `pick-up ${time}: a branch whose tip is where it was cut holds no work, so the folder having that commit isn't the work being in`);
    assert.doesNotMatch(said.join("\n"), /in the folder now|is finished now/);
    assert.equal(goesNow(board, 2), false);
  }
  // The same as the first pick-up of the build before this kept it (a branch place with no base on record): not "in" either.
  const older = boardFrom({ steps: STEPS, done: [], unfinished: [left(1, { status: "done", places: [{ link: "web", at: "branch", branch: "outpost/quest-9999aaaa", tip: base, why: "the camp went down while it was being brought into the folder" }] }, "landing")] });
  await whereNow(older, at(r.root));
  assert.equal(older.done.has(1), false);
  // Its work committed to the branch before the outpost went down: kept on the branch, to be applied.
  execFileSync("git", ["add", "-A"], { cwd: tree }); execFileSync("git", ["commit", "-qm", "the step's work"], { cwd: tree });
  board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.deepEqual(board.work.get(1)!.places.map((p) => [p.at, p.branch, p.base]), [["branch", "outpost/quest-9999aaaa", base]]);
  assert.match(board.ended.get(1)!, /kept on the branch outpost\/quest-9999aaaa .* went down while it was being brought into the folder/);
  // And merged: in the folder.
  r.git("merge", "-q", "--no-ff", "-m", "merge", "outpost/quest-9999aaaa");
  board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.ok(board.done.has(1));
  // The branch gone: the camp removes it only once its work is in.
  r.git("worktree", "remove", "--force", tree); r.git("branch", "-D", "outpost/quest-9999aaaa");
  board = boardFrom(saved);
  const said = await whereNow(board, at(r.root));
  assert.ok(board.done.has(1));
  assert.match(said.join("\n"), /taken as in the folder: its branch \(outpost\/quest-9999aaaa\) is gone, and that branch goes only once its work is in/);
  // A worktree that is there and clean, its branch where it was cut: the quest changed nothing there.
  const clean = repo(), at0 = clean.git("rev-parse", "HEAD"), cleanTree = join(scratch, `tree-${made}`);
  clean.git("worktree", "add", "-q", "-b", "outpost/quest-bbbb0000", cleanTree, at0);
  board = boardFrom({ steps: STEPS, done: [], unfinished: [left(1, { status: "done", places: [{ link: "web", at: "landing", branch: "outpost/quest-bbbb0000", base: at0 }] }, "landing")] });
  await whereNow(board, at(clean.root));
  assert.deepEqual([board.done.has(1), board.work.get(1)!.places], [true, [{ link: "web", at: "nothing" }]]);
});

test("git asked while the run is being stopped learns nothing and writes nothing; an answer it didn't give before is asked for again, never remembered", async () => {
  const r = repo();
  r.write("b.txt", "step 1\n"); r.git("add", "-A"); r.git("commit", "-qm", "step 1");
  const commit = r.git("rev-parse", "HEAD");
  const landed: StepWork = { status: "done", places: [{ link: "web", at: "folder", commit }] };
  const saved = { steps: STEPS, done: [done(1, landed)] };
  // Resume, then Stop at once: every question is cut off.
  const stop = new AbortController(); stop.abort();
  const board = boardFrom(saved);
  assert.deepEqual(await whereNow(board, { ...at(r.root), signal: stop.signal }), []);
  assert.ok(board.done.has(1), "the board is as it was");
  assert.deepEqual(boardToKeep(board), saved, "and what is kept is what was kept");
  // A board the build before this wrote in that moment, with git's silence kept as the step's state: asked again, and it answers.
  const marked = boardFrom({ steps: STEPS, done: [], unfinished: [left(1, { ...landed, unknown: `git gave no answer in links/web, so whether the commit that work went in as (${commit.slice(0, 10)}) is still in the folder isn't known` }, "git gave no answer")] });
  assert.equal(marked.done.has(1), false);
  await whereNow(marked, at(r.root));
  assert.ok(marked.done.has(1), "one unanswered question doesn't mark a finished step for good");
  assert.equal(marked.work.get(1)!.unknown, undefined);
  assert.equal(goesNow(marked, 2), true);
  // A folder git can't answer for now: not known for this run, kept as it stood, and asked again by the next.
  const plain = join(scratch, "plain-2"); mkdirSync(plain);
  const unasked = boardFrom(saved);
  await whereNow(unasked, at(plain));
  assert.equal(unasked.done.has(1), false);
  assert.match(unasked.work.get(1)!.unasked!, /git gave no answer in links\/web/);
  assert.deepEqual(boardToKeep(unasked), saved);
  const next = boardFrom(JSON.parse(JSON.stringify(boardToKeep(unasked))));
  await whereNow(next, at(r.root));
  assert.ok(next.done.has(1));
});

test("work the folder's branch has, then reverted: not in the folder, for a kept branch that was merged and for a commit of the folder's own", async () => {
  const r = repo();
  const k = r.keep("outpost/quest-abab1212", "feature.txt", "new\n");
  r.git("merge", "-q", "--no-ff", "-m", "merge", "outpost/quest-abab1212");
  const saved = { steps: STEPS, done: [], unfinished: [left(1, kept("outpost/quest-abab1212", k))] };
  let board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.ok(board.done.has(1), "merged: in the folder");
  r.git("revert", "-m", "1", "--no-edit", "HEAD");
  board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.equal(board.done.has(1), false, "merged, then reverted: the folder's branch has the commit and not the work");
  assert.equal(board.work.get(1)!.places[0].at, "branch");
  // Work on top of the merge that leaves its files alone doesn't undo it.
  const s = repo();
  const k2 = s.keep("outpost/quest-cdcd3434", "feature.txt", "new\n");
  s.git("merge", "-q", "--no-ff", "-m", "merge", "outpost/quest-cdcd3434");
  s.write("other.txt", "later\n"); s.git("add", "-A"); s.git("commit", "-qm", "later work");
  board = boardFrom({ steps: STEPS, done: [], unfinished: [left(1, kept("outpost/quest-cdcd3434", k2))] });
  await whereNow(board, at(s.root));
  assert.ok(board.done.has(1));
  // A commit of the folder's own, reverted.
  s.write("own.txt", "step 2\n"); s.git("add", "-A"); s.git("commit", "-qm", "step 2");
  const commit = s.git("rev-parse", "HEAD");
  const own = { steps: STEPS, done: [done(1, { status: "done", places: [{ link: "web", at: "folder", commit }] })] };
  s.git("revert", "--no-edit", "HEAD");
  board = boardFrom(own);
  const said = await whereNow(board, at(s.root));
  assert.equal(board.done.has(1), false);
  assert.match(said.join("\n"), /no longer in the folder: it was committed in the folder as \w{10}, and every file that commit changed reads there now as it did before it/);
});

test("a board saved before where the work is was kept: looked up in git, and finished only when no branch holds work apart", async () => {
  const old = { steps: STEPS, done: [done(1)] };
  const clean = repo();
  let board = boardFrom(old);
  assert.equal(board.done.has(1), false, "not known to be in the folder until git is asked");
  await whereNow(board, at(clean.root));
  assert.ok(board.done.has(1));
  assert.match(board.work.get(1)!.looked!, /was not on record when it finished, and no branch in the linked folders holds work that isn't in them/);
  assert.equal(goesNow(board, 2), true);
  // Said once, as what it is: a step that was never unfinished isn't said to have come back unfinished.
  const both = boardFrom({ steps: STEPS, done: [done(1), done(2)] });
  const told = await whereNow(both, at(clean.root));
  assert.deepEqual([...both.done], [1, 2]);
  assert.equal(told.length, 1);
  assert.match(told[0], /^This plan was saved before where each step's work is was kept with it\. No branch in the linked folders holds work that isn't in them, so steps 1, 2 stand as finished\.$/);
  assert.doesNotMatch(told.join("\n"), /came back unfinished/);
  // A quest branch there holds work the folder lacks: it may be this step's, so the step isn't finished.
  const dirty = repo();
  dirty.keep("outpost/quest-0000beef", "feature.txt", "someone's work\n");
  board = boardFrom(old);
  await whereNow(board, at(dirty.root));
  assert.equal(board.done.has(1), false);
  assert.match(board.ended.get(1)!, /was not on record when it finished; work that isn't in the folder is kept on a branch that may be its own: outpost\/quest-0000beef in links\/web/);
  assert.equal(goesNow(board, 2), false);
  // Kept and picked up again: looked up again, and the record still says only what it never knew.
  const twice = boardFrom(JSON.parse(JSON.stringify(boardToKeep(board))));
  await whereNow(twice, at(dirty.root));
  assert.match(twice.ended.get(1)!, /^where its work is was not on record when it finished; work that isn't in the folder is kept on a branch that may be its own: outpost\/quest-0000beef in links\/web$/);
  // A branch whose work is merged holds nothing apart.
  dirty.git("merge", "-q", "--no-ff", "-m", "merge", "outpost/quest-0000beef");
  board = boardFrom(old);
  await whereNow(board, at(dirty.root));
  assert.ok(board.done.has(1));
});

test("a folder git can't answer for: what was apart stays apart, and a commit there isn't known to be in", async () => {
  const notARepo = join(scratch, "plain");
  mkdirSync(notARepo);
  const board = boardFrom({ steps: STEPS,
    done: [done(1, { status: "done", places: [{ link: "web", at: "folder", commit: "2".repeat(40) }] })],
    unfinished: [left(2, kept("outpost/quest-12341234", { base: "3".repeat(40), tip: "4".repeat(40) }))] });
  await whereNow(board, at(notARepo));
  assert.equal(board.done.has(1), false);
  assert.match(board.ended.get(1)!, /git gave no answer in links\/web, so whether the commit that work went in as \(2222222222\) is still in the folder isn't known/);
  assert.equal(board.done.has(2), false);
  // A link that is gone altogether: the record stands, and nothing is made up.
  const unlinked = boardFrom({ steps: STEPS, done: [done(1, { status: "done", places: [{ link: "web", at: "folder", commit: "2".repeat(40) }] })] });
  assert.deepEqual(await whereNow(unlinked, { links: [], root: () => undefined }), []);
  assert.ok(unlinked.done.has(1));
});
