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
  assert.match(board.ended.get(1)!, /NOT in the folder, and the branch that kept it \(outpost\/quest-cccc3333\) is gone \(its work is still there as the commit \w{10}: `git branch outpost\/quest-cccc3333 \w{10}` in that repository brings the branch back\)/);
  assert.match(said.join("\n"), /was kept on the branch outpost\/quest-cccc3333, which is gone, and it isn't in the folder/);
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

test("a step that was being brought in when the outpost went down: on its branch while that is there, in the folder once the branch is gone", async () => {
  const r = repo();
  r.git("branch", "outpost/quest-9999aaaa"); // cut, and nothing committed to it yet: its work is in a worktree
  const saved = { steps: STEPS, done: [], unfinished: [left(1, { status: "done", places: [{ link: "web", at: "landing", branch: "outpost/quest-9999aaaa" }] }, "landing")] };
  let board = boardFrom(saved);
  await whereNow(board, at(r.root));
  assert.equal(board.done.has(1), false, "a branch level with the folder says nothing of a worktree's uncommitted work");
  assert.match(board.ended.get(1)!, /kept on the branch outpost\/quest-9999aaaa .* went down while it was being brought into the folder/);
  r.git("branch", "-D", "outpost/quest-9999aaaa");
  board = boardFrom(saved);
  const said = await whereNow(board, at(r.root));
  assert.ok(board.done.has(1));
  assert.match(said.join("\n"), /taken as in the folder: its branch \(outpost\/quest-9999aaaa\) is gone, and that branch goes only once its work is in/);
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
  // A quest branch there holds work the folder lacks: it may be this step's, so the step isn't finished.
  const dirty = repo();
  dirty.keep("outpost/quest-0000beef", "feature.txt", "someone's work\n");
  board = boardFrom(old);
  await whereNow(board, at(dirty.root));
  assert.equal(board.done.has(1), false);
  assert.match(board.ended.get(1)!, /was not on record when it finished, and work that isn't in the folder is kept on a branch that may be its own: outpost\/quest-0000beef in links\/web/);
  assert.equal(goesNow(board, 2), false);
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
