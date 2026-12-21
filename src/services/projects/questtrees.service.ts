// A worktree per writing quest.
//
// One writer at a time in a linked folder (folderlock.service.ts) is safe, and slow: two quests that
// change code in the same repository run one after the other. So when two or more writing quests
// want the same git folder at once, each gets its own worktree of it, on its own branch
// (outpost/quest-<id>), and they work side by side. A quest alone in a folder works in it as it
// always did, and a folder that isn't a git repository keeps the lock. One that comes to change a
// folder while another quest is changing the folder itself doesn't wait for it either: it moves into
// a worktree of its own then, cut at once (see "Beside").
//
// Cut: the worktree starts from the folder as it is at that moment (HEAD plus what isn't
// committed yet, as a commit of the camp's own on top of HEAD), so work an earlier step left
// uncommitted is there.
//
// Back: everything in the worktree is committed to the quest's branch, and that commit is kept on
// a private ref (refs/outpost/quests/<id>) whatever happens next, so nothing a quest did is lost.
// Then, when the quest finished and its checks didn't fail, its changes are merged into the
// folder as it is by then (a three-way merge against what the worktree was cut from) and arrive
// there as uncommitted changes, exactly as if the quest had worked in the folder. A merge that
// conflicts, a failed check, a stopped or failed quest: nothing lands, and the branch stays for
// you to merge. The worktree is removed either way, unless it still holds files no commit could
// take (secret files, files git ignores that nothing would make again: utils/ignoredfiles.ts, and a
// git repository made inside it), in which case it is left where it is and you're told which.
//
// A merge that conflicts is tried once more before it's given up (meetFolder): the folder as it is
// now is merged into the quest's own worktree, and whoever did the work is sent back there to make
// the two fit, with what they did still in mind. Nobody is briefed cold to redo it.
//
// Sent again: a quest that broke off (you stopped it, it failed, the outpost closed under it) is
// kept on its branch like any other that didn't land, and it is also on record
// (stores/questtrees.store.ts) as left by that work. The quest sent for the same work again (Resume, a
// reply that picks the run up, the step sent a second time) gets a worktree cut from that commit,
// standing on the base the first was cut from, whether or not anyone else wants the folder now:
// so the edits its transcript and its journal say it made are in the folder it works in, and when
// it finishes they land once, with the rest. The branch that kept the work is removed as the new
// worktree is cut (the work goes on on the new quest's branch, and the first quest's private ref
// still names its commit), so one piece of work has one branch at a time, and none once it lands.
// A branch nobody came back for stays for you, as before.
//
// A project the outpost started itself (links.service.ts: campMade) keeps its history: what lands there is
// committed as the outpost, and a branch kept for a quest's unmerged work goes once that work is
// in. Anyone else's repository is never committed to.

import { existsSync, readFileSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { campGitEnvFor, SECRETS_OUT, workingTree } from "../run/checkpoints.service.js";
import { lockFolders, tryLockFolder } from "./folderlock.service.js";
import { backInSlot, leaveSlot } from "../run/questslots.service.js";
import { replyIn } from "../run/replyin.service.js";
import { OUTPOST } from "../../config/outpost.js";
import { canon as real } from "../../utils/platform.js";
import { UnreadableFile } from "../../utils/atomic.js";
import { gitRunner, type GitRan } from "../../utils/gitrun.js";
import { ignoredFiles } from "../../utils/ignoredfiles.js";
import { savedFor } from "../run/oplog.service.js";
import type { Work } from "../run/context.service.js";
import { noteTree, treesLeft, type LeftTree } from "../../stores/questtrees.store.js";

export const TREES_SUFFIX = "-outpost-quests";
export const questBranch = (id: string) => `outpost/quest-${id.slice(0, 8)}`;
export const questRef = (id: string) => `refs/outpost/quests/${id}`;

const { git: once } = gitRunner({ maxBuffer: 200_000_000, env: (cwd, args) => campGitEnvFor(cwd, args) }); // (asked for at each run, as before)

// Adding, removing or listing worktrees, or deleting a branch, git reads what the repository has on
// every worktree (.git/worktrees/<name>/), and stops at one another git is adding or removing at
// that moment ("failed to read .git/worktrees/<name>/commondir"). Quests cut and close theirs side by
// side, so that happens; a moment later the same command works. So it's asked again, for up to 1.6 s.
const HALF_MADE = /(failed to read|Invalid path) .*\/worktrees\//;
async function git(cwd: string, args: string[]): Promise<GitRan> {
  for (let wait = 25; ; wait *= 2) {
    const ran = await once(cwd, args);
    if (ran.ok || wait > 800 || !HALF_MADE.test(ran.err)) return ran;
    await new Promise((ok) => setTimeout(ok, wait));
  }
}
async function must(cwd: string, args: string[]): Promise<string> {
  const ran = await git(cwd, args);
  if (!ran.ok) throw new Error(`git ${args[0]} failed: ${ran.err.split("\n")[0]}`);
  return ran.out;
}
// The branch is made first and by itself: `worktree add -b` that stops as above has made it already,
// and asked again would refuse because it's there.
async function addWorktree(root: string, branch: string, path: string, commit: string): Promise<void> {
  await must(root, ["update-ref", `refs/heads/${branch}`, commit, ""]); // ("": only if there's none by that name)
  try { await must(root, ["worktree", "add", "-q", path, branch]); }
  catch (e) { await git(root, ["update-ref", "-d", `refs/heads/${branch}`, commit]); throw e; }
}

// Whether a folder is the top of a git working tree with at least one commit: the only kind a
// worktree can be cut from. (A folder inside a repository, or a repository with no commit yet,
// keeps the folder lock.)
export async function isGitTop(root: string): Promise<boolean> {
  if (!existsSync(root)) return false;
  const top = await git(root, ["rev-parse", "--show-toplevel"]);
  if (!top.ok || real(top.out) !== real(root)) return false;
  return (await git(root, ["rev-parse", "--verify", "-q", "HEAD^{commit}"])).ok;
}

// ---------- Who wants a folder ----------
// Every writing quest says which folders it wants before it decides how to work in them, and
// quests sent in one turn all say so before any of them decides (see settle()). A folder wanted by
// more than one is worked in from worktrees; a quest alone in a folder, or one that arrives while
// another is working in the folder itself, works in the folder, taking it when it first changes
// something there (folderclaims.service.ts).
// takesUp: the folders it has a worktree to take up in (see "Sent again"): there it works in a
// worktree whoever else is about, since that is where its work so far is. (Nothing of the folder is
// read to cut it, and its changes wait for the folder to land, so one working in the folder itself
// is not in its way.)
//
// Beside: a quest working in the folder itself takes it only when it first changes something there,
// and one that comes to change it while someone else holds it never waits for them: it moves into a
// worktree of its own ("beside"), cut at once (cutQuestTree), and works there from then on (sendQuest
// in quartermaster.service.ts). So a quest that only pushes from its own worktree of one repository of a
// project never waits for another's quest that changes a different one, and two quests never wait on
// each other. The worktree is cut from the folder as it is (HEAD and what isn't committed yet), which
// may hold part of what the other quest is changing; only what this quest changes lands (the merge is
// against what it was cut from), and that waits for the folder, as any landing does. One with nothing
// to land never waits.
type Mode = "undecided" | "tree" | "place";
const wanting = new Map<string, Map<symbol, Mode>>();
export type Want = { decide: (canTree: (key: string) => boolean, takesUp?: (key: string) => boolean) => Map<string, "tree" | "place">; leave: () => void };
export function wantFolders(keys: string[]): Want {
  const me = Symbol("quest");
  const mine = [...new Set(keys)];
  for (const k of mine) (wanting.get(k) ?? wanting.set(k, new Map()).get(k)!).set(me, "undecided");
  return {
    // One step, nothing awaited: two quests deciding one after the other see each other's choice.
    decide: (canTree, takesUp) => {
      const out = new Map<string, "tree" | "place">();
      for (const k of mine) {
        const others = [...(wanting.get(k) ?? [])].filter(([who]) => who !== me).map(([, mode]) => mode);
        const mode = canTree(k) && (takesUp?.(k) || (others.length > 0 && !others.includes("place"))) ? "tree" : "place";
        wanting.get(k)?.set(me, mode);
        out.set(k, mode);
      }
      return out;
    },
    leave: () => {
      for (const k of mine) {
        const at = wanting.get(k);
        at?.delete(me);
        if (at && !at.size) wanting.delete(k);
      }
    },
  };
}
// Long enough for every quest sent in the same turn to have said what it wants (they start within
// a few milliseconds of each other; through Claude Code, a little more), short beside a quest.
// It starts once the reply that sent the quest is all in: Claude Code starts each dispatch as soon
// as its part of the reply has arrived, so two sent in one reply came 1.8 s apart, while the model
// wrote the second brief, and the first had decided long before the second asked (replyin.service.ts).
export async function settle(): Promise<void> {
  await replyIn();
  await new Promise<void>((ok) => setTimeout(ok, Number(process.env.OUTPOST_QUEST_SETTLE_MS ?? 120)));
}
export const questTreesForTests = {
  wanting: () => [...wanting].map(([key, at]) => ({ key, modes: [...at.values()] })),
  killed: (path: string) => open.delete(real(path)), // the process that cut this worktree is gone, and never closed it
};

// ---------- Cut ----------
// link: the linked folder's name. root: the folder the quest would have worked in (the top of a
// git working tree). path, branch: its own worktree. base: the commit it was cut from.
// lockKey: what stands for the folder in the folder lock (the folder itself, or a quest's own hold on it).
export type QuestTree = { id: string; link: string; root: string; lockKey: string; path: string; branch: string; base: string };

// Beside the repository itself (never inside it, and not in <repo>-camp/, a conversation's own):
// <repo>-outpost-quests/<id>. One left there by a quest that never closed it, housekeeping offers to
// remove. A folder that is already a worktree (a conversation's own, or a sender's when a helper is
// cut from it) is traced back to its repository.
async function treePath(root: string, id: string): Promise<string> {
  const common = await git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const repo = common.ok && basename(common.out) === ".git" ? dirname(common.out) : root;
  return join(dirname(repo), basename(repo) + TREES_SUFFIX, id.slice(0, 8));
}

// The folder as it is now, as a commit on top of `parent` (or `parent` itself when nothing differs).
async function commitOfFolder(root: string, parent: string, what: string): Promise<string> {
  const tree = await workingTree(root);
  if (tree === (await must(root, ["rev-parse", `${parent}^{tree}`]))) return parent;
  return must(root, ["commit-tree", tree, "-p", parent, "-m", `${OUTPOST.name}: ${what} (not a branch; safe to delete)`]);
}

// The quest worktrees a quest is working in right now, in this process: from the moment one is cut
// until it's closed for good. One in <repo>-outpost-quests/ that isn't here was left by a quest
// that ended without closing it (the camp stopped mid-quest), and housekeeping may offer it.
const open = new Set<string>();
export const questTreeOpen = (path: string) => open.has(real(path));

// A worktree of `root` for one quest, cut from the folder as it is now, without waiting for it: a
// quest that has started never waits for a folder (folderlock.service.ts). When the folder is free
// it's held while the worktree is cut, so what it starts from is never half of someone's change;
// when someone holds it (beside, or found held), it's cut from the folder as it is, half of their
// change and all (see "Beside"). null: the run was stopped.
// from: what a quest sent for this work before left (takeUpTree). The worktree is cut from that
// commit instead, on the base that one was cut from, so it is as that quest left it and what lands
// is measured from where the work began. The folder isn't read, so it isn't waited for.
export async function cutQuestTree(want: { id: string; link: string; root: string; lockKey: string; who: string; from?: TakenUp; beside?: boolean }, signal?: AbortSignal): Promise<QuestTree | null> {
  if (want.from) {
    const { from } = want;
    const path = await treePath(want.root, want.id), branch = questBranch(want.id);
    await addWorktree(want.root, branch, path, from.final);
    open.add(real(path));
    // The branch that kept the work has done its job: it goes on on this one. (Only while it still
    // names that work: one you've moved since is yours. One checked out in a worktree that was left
    // where it is can't be removed, and stays with it.)
    if (from.branch !== branch && (await git(want.root, ["rev-parse", "-q", "--verify", `refs/heads/${from.branch}`])).out === from.final) await git(want.root, ["branch", "-D", from.branch]);
    return { id: want.id, link: want.link, root: want.root, lockKey: want.lockKey, path: real(path), branch, base: from.base };
  }
  if (signal?.aborted) return null;
  const free = (!want.beside && tryLockFolder(want.lockKey, want.who)) || (() => {});
  try {
    const head = await must(want.root, ["rev-parse", "HEAD"]);
    const base = await commitOfFolder(want.root, head, "the folder as a worktree was cut from it");
    const path = await treePath(want.root, want.id), branch = questBranch(want.id);
    await addWorktree(want.root, branch, path, base);
    open.add(real(path));
    return { id: want.id, link: want.link, root: want.root, lockKey: want.lockKey, path: real(path), branch, base };
  } finally {
    free();
  }
}

// ---------- Sent again ----------
// Which worktrees on record a quest takes up, by linked folder: its crew member's, in this
// conversation, left for the same work
// - by a run this one carries on (the one it replies to, and the ones that one carried), under the
//   rule its saved transcript and its journal go by (savedFor): the same work, and of those the
//   ones with its brief word for word when there are any;
// - or by this run itself, an earlier try at it: the same work and the same brief, word for word
//   (a failed step sent again from its row, or by the Quartermaster as it was).
// The latest one for each folder. A run that carries nothing on (a new message after one you
// stopped) takes nothing up, as it takes no transcript.
export function treesLeftFor(at: { thread?: string; agent: string; work: Work; run?: string; carries: string[] }): Map<string, LeftTree> {
  const out = new Map<string, LeftTree>();
  if (!at.thread) return out;
  const theirs = treesLeft(at.thread).filter((t) => t.agent === at.agent);
  const carried = savedFor(theirs.filter((t) => at.carries.includes(t.exp)), at.work).filter((t) => t.work === at.work.key);
  const mine = theirs.filter((t) => t.exp === at.run && t.work === at.work.key && t.brief === at.work.brief);
  for (const t of [...carried, ...mine].sort((a, b) => a.at - b.at)) out.set(t.link, t);
  return out;
}

// What the quest sent again starts from: the commit the work was kept as, the base it was cut from
// and the branch that kept it. null: there is nothing to start from (the work isn't in this
// repository any more, or a quest is in that worktree right now), and it's given a worktree, or
// the folder, the usual way.
// A worktree with no commit on record was left by an outpost that was killed while a quest worked
// in it: what it holds is committed and kept now, as it would have been had the quest come back
// (and the record says so from here on, if `thread` is given), and the worktree is removed.
// left, leftFiles: that worktree, when it had to stay for files no commit could take (TreeEnd).
export type TakenUp = { base: string; final: string; branch: string; left?: string; leftFiles?: string[] };
export async function takeUpTree(left: Pick<LeftTree, "id" | "link" | "branch" | "base" | "final" | "path">, root: string, who: string, thread?: string): Promise<TakenUp | null> {
  let final = left.final;
  let stays: Pick<TakenUp, "left" | "leftFiles"> = {};
  if (!final) {
    if (!existsSync(left.path) || questTreeOpen(left.path)) return null;
    const end = await closeQuestTree({ id: left.id, link: left.link, root, lockKey: root, path: real(left.path), branch: left.branch, base: left.base }, who, { keep: "the outpost closed before it finished" })
      .catch((): TreeEnd | null => null);
    if (!end?.final || end.state !== "kept") return null;
    final = end.final;
    if (end.left) stays = { left: end.left, ...(end.leftFiles ? { leftFiles: end.leftFiles } : {}) };
    // (A record that can't be read just now is no reason to leave the work behind: it's committed, and in hand.)
    try { const rec = thread && treesLeft(thread).find((t) => t.id === left.id && t.link === left.link); if (thread && rec) noteTree(thread, { ...rec, final }); }
    catch (e) { if (!(e instanceof UnreadableFile)) throw e; }
  }
  for (const commit of [final, left.base]) if (!(await git(root, ["cat-file", "-e", `${commit}^{commit}`])).ok) return null;
  return { base: left.base, final, branch: left.branch, ...stays };
}

// ---------- Back ----------
export type TreeEnd = { link: string; branch: string; state: "merged" | "kept" | "unchanged"; reason?: string;
  files: string[];      // what landed in the folder (paths inside it), when merged
  base: string;         // what the worktree was cut from
  final?: string;       // the quest's work as a commit (also on its private ref)
  commit?: string;      // the folder's new commit, when what landed was committed there (commitFolder)
  left?: string;        // the worktree, when it couldn't be removed without losing something
  leftFiles?: string[]; // and the files that would have been lost (paths inside it), when that's why
  open?: boolean };     // kept because the merge conflicted, with its worktree still there to try again (opts.stay)

// Everything in the worktree, committed to whatever it has checked out. Returns that commit.
// (A merge under way there, see meetFolder, is concluded by it: the commit is that merge.)
async function commitWork(path: string, message: string): Promise<string> {
  await must(path, ["add", "-A", "--", ".", ...SECRETS_OUT]);
  const merging = (await git(path, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])).ok;
  if (merging || (await git(path, ["diff", "--cached", "--quiet"])).code === 1) {
    await must(path, ["commit", "-q", "--no-verify", "--no-gpg-sign", "-m", message]);
  }
  return must(path, ["rev-parse", "HEAD"]);
}
const commitAll = (tree: QuestTree, who: string) => commitWork(tree.path, `${who}'s work (${OUTPOST.name})`);

// A quest's worktree, put back for a moment to what it was cut from, to learn whether something (a
// failing check) was already so before the quest changed anything. Its work so far is committed
// to its branch first, as it is when the quest comes back, so nothing is lost; afterwards the
// branch is checked out again (what fn changed in files git tracks is dropped). Only ever a
// quest's own worktree, never a folder of yours. null: it couldn't be done, and nothing moved.
export async function asItWas<T>(at: { path: string; branch: string; base: string }, fn: () => Promise<T>): Promise<T | null> {
  if (!at.branch.startsWith("outpost/quest-") || !existsSync(at.path)) return null;
  const on = await git(at.path, ["symbolic-ref", "-q", "--short", "HEAD"]);
  if (!on.ok || on.out !== at.branch) return null; // the quest moved off its branch: left alone
  try {
    await commitWork(at.path, `Work so far (${OUTPOST.name})`);
    await must(at.path, ["checkout", "-q", "--detach", at.base]);
  } catch {
    await git(at.path, ["checkout", "-q", at.branch]);
    return null;
  }
  try {
    return await fn();
  } finally {
    await git(at.path, ["checkout", "-q", "-f", at.branch]);
  }
}

// A quest's changes couldn't be merged into the folder: other work got there first and changed the
// same lines. Its worktree (still there: closeQuestTree's stay) is brought up to the folder as it
// is now, by a real merge of that state into the quest's work, in the worktree. Files both changed
// are left with conflict markers for whoever did the work to resolve; closing the tree again
// commits the result as that merge and lands it. Returns the tree as it stands now (cut, in
// effect, from the folder as it is now) and the files in conflict (none: the merge went through
// and only has to land). null: no merge could be started, and the worktree is as it was.
// The quest gave its slot back when it first came to land (closeTree). With files in conflict it is
// about to work again, so it takes a slot again here, the folder let go of first: a run stopped
// while it waits gets the conflicts back as they are, for its caller to undo.
export async function meetFolder(tree: QuestTree, who: string, signal?: AbortSignal): Promise<{ tree: QuestTree; conflicts: string[] } | null> {
  if (!existsSync(tree.path)) return null;
  leaveSlot(tree.id);
  const free = await lockFolders([tree.lockKey], who, signal);
  if (!free) return null;
  let now: string;
  try {
    now = await commitOfFolder(tree.root, tree.base, "the folder as a worktree's changes were merged with it");
  } catch {
    return null;
  } finally {
    free();
  }
  if (now === tree.base) return { tree, conflicts: [] };
  const m = await git(tree.path, ["merge", "--no-commit", "--no-ff", now]);
  const conflicts = (await git(tree.path, ["diff", "--name-only", "--diff-filter=U", "-z"])).out.split("\0").filter(Boolean);
  if (!m.ok && !conflicts.length) { await git(tree.path, ["merge", "--abort"]); return null; }
  if (conflicts.length) await backInSlot(tree.id, signal);
  return { tree: { ...tree, base: now }, conflicts };
}
// The merge couldn't be finished: the worktree goes back to the quest's own work (final), as it
// was before meetFolder, so what stays on its branch is that and not a half-made merge.
export async function leaveMeeting(tree: QuestTree, final: string): Promise<void> {
  if (!existsSync(tree.path)) return;
  await git(tree.path, ["merge", "--abort"]);
  await git(tree.path, ["reset", "-q", "--hard", final]);
}
// Of those files, the ones that still hold conflict markers: a merge nobody finished doesn't land.
export const markersLeft = (tree: QuestTree, files: string[]): string[] =>
  files.filter((f) => { try { return /^(<{7}|>{7}) /m.test(readFileSync(join(tree.path, f), "utf8")); } catch { return false; } });

// A patch comes out as git apply reads it, whatever your git config says: diff.noprefix would have a
// new file land in the wrong folder, diff.context=0 leaves nothing to place a change by, and colour
// goes into the text. (diff.external and textconv would write something else altogether.)
const AS_A_PATCH = ["--binary", "--full-index", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", "--unified=3", "--inter-hunk-context=0"];

// The quest's changes, merged into the folder as it is now and left there uncommitted. Returns the
// files that changed, or why nothing was done (the folder is untouched then).
async function land(tree: QuestTree, final: string, beforeLanding?: () => Promise<void>): Promise<{ files: string[] } | { conflict: string }> {
  const { root } = tree;
  const now = await commitOfFolder(root, tree.base, "the folder as changes came back to it");
  let merged = final;
  if (now !== tree.base) {
    // Both moved since the cut: a three-way merge, worked out as a tree (nothing is checked out or staged).
    const m = await git(root, ["merge-tree", "--write-tree", "--name-only", "--no-messages", now, final]);
    if (m.code === 1) return { conflict: `it changed the same lines as work that got there first (${m.out.split("\n").slice(1).filter(Boolean).slice(0, 5).join(", ")})` };
    if (!m.ok) return { conflict: `git couldn't merge it (${m.err.split("\n")[0]})` };
    merged = m.out.split("\n")[0];
  }
  const names = (await must(root, ["diff", "--name-only", "--no-renames", "-z", now, merged])).split("\0").filter(Boolean);
  if (!names.length) return { files: [] };
  const file = join(tmpdir(), `outpost-tree-${randomUUID()}.patch`);
  try {
    // (Written by git itself: read here, it would be trimmed, and a patch may end in a blank line.)
    await must(root, ["diff", ...AS_A_PATCH, `--output=${file}`, now, merged]);
    const check = await git(root, ["apply", "--check", "--whitespace=nowarn", file]);
    if (!check.ok) return { conflict: `the folder changed while it was being brought back (${check.err.split("\n")[0]})` };
    await beforeLanding?.(); // the run's Diff and Undo cover what lands (a snapshot of the folder, taken once)
    const done = await git(root, ["apply", "--whitespace=nowarn", file]);
    if (!done.ok) return { conflict: `git couldn't apply it (${done.err.split("\n")[0]})` };
  } finally {
    rmSync(file, { force: true });
  }
  return { files: names };
}

// ---------- A project of the outpost's own keeps its history ----------
// The folder as it is, committed as the outpost: for work that is in the folder and whose checks
// didn't fail, in a project the outpost started. Callers say so only for such a folder. Nothing is
// done while the folder is in the middle of something done by hand (a merge, a rebase, no branch
// checked out). who, what: whose work it was and what it was for, as the commit's first line.
// Returns the new commit, or null when nothing was committed. Call it holding the folder.
export async function commitFolder(root: string, who: string, what: string): Promise<string | null> {
  if (!(await isGitTop(root))) return null;
  if (!(await git(root, ["symbolic-ref", "-q", "HEAD"])).ok) return null;
  for (const mid of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"]) {
    const at = await git(root, ["rev-parse", "--path-format=absolute", "--git-path", mid]);
    if (at.ok && existsSync(at.out)) return null;
  }
  await must(root, ["add", "-A", "--", ".", ...SECRETS_OUT]);
  if ((await git(root, ["diff", "--cached", "--quiet"])).code !== 1) return null;
  const line = what.replace(/\s+/g, " ").trim();
  const subject = line ? `${who}: ${line.length > 100 ? `${line.slice(0, 99)}…` : line}` : `${who}'s work`;
  await must(root, ["commit", "-q", "--no-verify", "--no-gpg-sign", "-m", subject, "-m", `Committed by Outpost ${OUTPOST.name} when this work was in the folder and its checks had not failed.`]);
  const commit = await must(root, ["rev-parse", "HEAD"]);
  await pruneQuestBranches(root).catch(() => []);
  return commit;
}

// Branches kept for work that wasn't merged back (a failed check, a conflict) have done their job
// once that work is in: when merging one into HEAD would change nothing, it is removed (the
// quest's private ref still names its commit). One that holds work HEAD doesn't have stays, and so
// does one checked out in a worktree (a quest still working, or files no commit could take).
// Returns the branches removed.
export async function pruneQuestBranches(root: string): Promise<string[]> {
  const kept = (await must(root, ["for-each-ref", "--format=%(refname:short)", "refs/heads/outpost/quest-*"])).split("\n").filter(Boolean);
  if (!kept.length) return [];
  const inUse = new Set((await must(root, ["worktree", "list", "--porcelain"])).split("\n").filter((l) => l.startsWith("branch refs/heads/")).map((l) => l.slice("branch refs/heads/".length)));
  const head = await must(root, ["rev-parse", "HEAD^{tree}"]);
  const gone: string[] = [];
  for (const branch of kept) {
    if (inUse.has(branch)) continue;
    const m = await git(root, ["merge-tree", "--write-tree", "--no-messages", "HEAD", branch]);
    if (!m.ok || m.out.split("\n")[0] !== head) continue;
    if ((await git(root, ["branch", "-D", branch])).ok) gone.push(branch);
  }
  return gone;
}

// A quest is back from its worktree. bring: why its changes should stay on the branch (a failed
// check, a stopped quest), or nothing to merge them into the folder. beforeLanding runs just
// before the folder is changed, and only if it will be. commit: what the quest was for, when the
// folder is a project the outpost started and what lands should be committed there.
// stay: when the merge conflicts, the worktree is left as it is (open) so the merge can be made in
// it (meetFolder) and the tree closed again.
type CloseOpts = { keep?: string; beforeLanding?: () => Promise<void>; signal?: AbortSignal; commit?: string; stay?: boolean };
export async function closeQuestTree(tree: QuestTree, who: string, opts: CloseOpts = {}): Promise<TreeEnd> {
  let end: TreeEnd | undefined;
  try { return (end = await closeTree(tree, who, opts)); }
  finally { if (!end?.open) open.delete(tree.path); } // left open (opts.stay) to make the merge fit: still in use
}
// The git repositories made or moved on in a quest's worktree: folders in it with a repository of
// their own. The commit names the commit each is at and holds nothing that's in them, so all of it
// (files and history) would go with the worktree, with nothing in `git status` to say so.
async function reposInside(tree: QuestTree, final: string): Promise<string[]> {
  const parts = (await must(tree.path, ["diff-tree", "-r", "-z", "--raw", "--no-renames", "--ignore-submodules=none", tree.base, final])).split("\0");
  const found: string[] = []; // each change is two parts: ":<mode before> <mode now> …" and its path
  for (let i = 0; i + 1 < parts.length; i += 2) if (parts[i].split(" ")[1] === "160000" && existsSync(join(tree.path, parts[i + 1], ".git"))) found.push(parts[i + 1]);
  return found;
}
async function closeTree(tree: QuestTree, who: string, opts: CloseOpts): Promise<TreeEnd> {
  const end = (state: TreeEnd["state"], more: Partial<TreeEnd> = {}): TreeEnd => ({ link: tree.link, branch: tree.branch, state, files: [], base: tree.base, ...more });
  if (!existsSync(tree.path)) return end("kept", { reason: "its worktree was removed while it worked" });
  let final: string;
  try {
    final = await commitAll(tree, who);
    await must(tree.root, ["update-ref", questRef(tree.id), final]);
  } catch (e: any) {
    // Nothing could be recorded: the worktree stays exactly as it is.
    return end("kept", { reason: `its changes couldn't be recorded (${e.message}), so its worktree is left as it is`, left: tree.path });
  }
  // What no commit takes: secret files, files git ignores that nothing would make again, and
  // repositories made inside it. The worktree stays, with them in it. (And when git can't say, it stays too.)
  let secret: string[] = [], left: Pick<TreeEnd, "left" | "leftFiles"> = {};
  try {
    secret = (await must(tree.path, ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"])).split("\0").filter(Boolean).map((l) => l.replace(/^[^/]{1,2} /, ""));
    const repos = (await reposInside(tree, final)).filter((r) => !secret.includes(r)).map((r) => `${r}/`);
    const files = [...secret, ...repos, ...(await ignoredFiles(tree.path, tree.root, must))];
    if (files.length) left = { left: tree.path, leftFiles: files };
  } catch {
    left = { left: tree.path };
  }
  const remove = async (keepBranch: boolean) => {
    if (!left.left) {
      await git(tree.root, ["worktree", "remove", "--force", tree.path]);
      try { if (!readdirSync(dirname(tree.path)).length) rmdirSync(dirname(tree.path)); } catch { /* still in use */ }
    }
    // The branch names the quest's work for as long as it's wanted (the quest may have moved it, or left it).
    if (keepBranch) { if (!left.left) await git(tree.root, ["branch", "-f", tree.branch, final]); }
    else if (!left.left) await git(tree.root, ["branch", "-D", tree.branch]);
  };
  const unchanged = (await must(tree.root, ["rev-parse", `${final}^{tree}`])) === (await must(tree.root, ["rev-parse", `${tree.base}^{tree}`]));
  if (unchanged) {
    await remove(false);
    if (!left.left) await git(tree.root, ["update-ref", "-d", questRef(tree.id)]);
    return end("unchanged", { final, ...left });
  }
  if (opts.keep) { await remove(true); return end("kept", { reason: opts.keep, final, ...left }); }
  // The folder is held while the changes land, so they meet a folder nobody is half-way through changing.
  // Waiting for it, the quest holds nothing: its folders were let go of before this (sendQuest),
  // and its slot goes back here, its work being over. Whoever holds the folder may be waiting for a
  // slot, and a quest that waited for them on one would wait for ever (questslots.service.ts).
  leaveSlot(tree.id);
  const free = await lockFolders([tree.lockKey], who, opts.signal);
  if (!free) { await remove(true); return end("kept", { reason: "the run was stopped before its changes were brought back", final, ...left }); }
  let landed: Awaited<ReturnType<typeof land>>;
  let commit: string | null = null;
  try {
    landed = await land(tree, final, opts.beforeLanding).catch((e: Error) => ({ conflict: e.message }));
    // Still holding the folder: the commit is of what just landed, not of half of someone's next change.
    if (!("conflict" in landed) && landed.files.length && opts.commit !== undefined) commit = await commitFolder(tree.root, who, opts.commit).catch(() => null);
  } finally {
    free();
  }
  if ("conflict" in landed) {
    // (Ignored files and repositories inside don't end it here: they're still there when the tree is closed again.)
    if (opts.stay && !secret.length) return end("kept", { reason: landed.conflict, final, open: true });
    await remove(true);
    return end("kept", { reason: landed.conflict, final, ...left });
  }
  await remove(false);
  return end("merged", { files: landed.files.map((f) => join(tree.root, f)), final, ...(commit ? { commit } : {}), ...left });
}
