// Where each step's work is now: the board a run picks up (after a restart, a crash, or as the
// Resume of a run you stopped), checked against git as it is.
//
// The board says where each step's work was when it came back (planboard.service.ts, StepWork). By
// the time a run takes it up, that may no longer be so: you merged a kept branch by hand, deleted
// it, put the folder on another branch, or housekeeping took a branch whose work was in. So every
// place on the board is asked of git before anyone is sent:
//   - in the folder, as a commit of the folder's: still so while the folder's branch has that commit.
//     One it no longer has (the folder was reset, or is on another branch) is not in the folder.
//     Work that landed uncommitted has nothing in git to ask: it stands as it was recorded.
//   - kept on a branch: in the folder once that work is there (merged since, or its files in the
//     folder read exactly as the branch has them, for work applied there without a commit); else still on its branch; and with the branch
//     gone and the work not in the folder, lost (the commit is named when it is still there to be
//     brought back).
//   - being brought in when the outpost went down: on its branch while that is there (its worktree
//     may hold more that was never committed), and in the folder once the branch is gone, since the
//     camp removes it only then.
//   - not on record at all (a board saved before this was kept): looked up. With no quest branch in
//     any linked folder holding work the folder lacks, nothing can be apart; with one, whose it is
//     can't be told, and the step is not taken as finished.
// A git that gives no answer changes nothing for the better: what was apart stays apart, and work
// recorded as committed in a folder git won't answer for is not known to be there.
//
// What changes is put on the board (a step is finished, or it isn't, by planboard.service.ts's one
// rule), and said: the lines returned go to the feed.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { gitRunner, isGitCut } from "../../utils/gitrun.js";
import { w } from "../crew/words.service.js";
import { campGitEnvFor } from "./checkpoints.service.js";
import { apart, boardTurned, notFinished, WHERE_UNKNOWN, type Place, type PlanBoard, type StepWork } from "./planboard.service.js";

const MOST_FILES = 400; // a branch that changed more files than this isn't compared with the folder file by file
const BROKE_OFF = new Set(["stopped", "error"]);

type Asked = { git: ReturnType<typeof gitRunner>; root: (link: string) => string | undefined };

// Whether the folder as it is has this commit's work: its branch contains the commit, merging it
// would change nothing, or (base given) every file the work changed reads in the folder as the
// commit has it. null: git gave no answer.
async function inFolder(g: Asked["git"], root: string, commit: string, base?: string): Promise<boolean | null> {
  try {
    if ((await g.ask(root, ["cat-file", "-e", `${commit}^{commit}`])) === null) return false;
    if ((await g.git(root, ["merge-base", "--is-ancestor", commit, "HEAD"])).ok) return true;
    const head = await g.ask(root, ["rev-parse", "-q", "--verify", "HEAD^{tree}"]);
    const merged = await g.git(root, ["merge-tree", "--write-tree", "--no-messages", "HEAD", commit]);
    if (merged.cut) return null;
    if (head && merged.ok && merged.out.split("\n")[0] === head) return true;
    if (!base || (await g.ask(root, ["cat-file", "-e", `${base}^{commit}`])) === null) return false;
    // Each file the work added or changed is in the folder with the commit's content, and each it removed is gone.
    const parts = (await g.must(root, ["diff", "--name-status", "-z", "--no-renames", base, commit])).split("\0").filter(Boolean);
    const changed: { status: string; path: string }[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) changed.push({ status: parts[i], path: parts[i + 1] });
    if (!changed.length || changed.length > MOST_FILES) return false;
    const there = changed.filter((c) => c.status !== "D").map((c) => c.path);
    if (changed.some((c) => c.status === "D" && existsSync(join(root, c.path))) || there.some((f) => !existsSync(join(root, f)))) return false;
    if (!there.length) return true;
    const want = new Map((await g.must(root, ["ls-tree", "-r", "-z", commit, "--", ...there])).split("\0").filter(Boolean).map((l) => [l.slice(l.indexOf("\t") + 1), l.split(/\s+/)[2]]));
    const have = await g.git(root, ["hash-object", "--", ...there]);
    if (have.cut) return null;
    const got = have.out.split("\n");
    return have.ok && got.length === there.length && there.every((f, i) => want.get(f) === got[i]);
  } catch (e) {
    if (isGitCut(e)) return null;
    return false;
  }
}

// One place, as git has it now. said: what changed, for the feed.
async function placeNow(at: Asked, p: Place): Promise<{ place: Place; said?: string; unknown?: string }> {
  const root = at.root(p.link);
  if (!root || p.at === "nothing") return { place: p };
  const g = at.git;
  const there = `links/${p.link}`;
  if (p.at === "folder" || (p.at === "lost" && p.commit && !p.branch)) {
    if (!p.commit) return { place: p };
    const noAnswer = { place: p, ...(p.at === "folder" ? { unknown: `git gave no answer in ${there}, so whether the commit that work went in as (${p.commit.slice(0, 10)}) is still in the folder isn't known` } : {}) };
    const has = await g.git(root, ["merge-base", "--is-ancestor", p.commit, "HEAD"]);
    if (has.ok) return p.at === "folder" ? { place: p } : { place: { link: p.link, at: "folder", commit: p.commit }, said: `what it changed in ${there} is in the folder again (the commit ${p.commit.slice(0, 10)})` };
    if (has.cut) return noAnswer;
    // (A folder that isn't a repository any more, or one git can't read, is no answer either.)
    try { if ((await g.ask(root, ["rev-parse", "--show-toplevel"])) === null) return noAnswer; }
    catch (e) { if (!isGitCut(e)) throw e; return noAnswer; }
    if (p.at === "lost") return { place: p };
    const why = `it was committed in the folder as ${p.commit.slice(0, 10)}, and the branch the folder is on now doesn't have that commit`;
    return { place: { link: p.link, at: "lost", commit: p.commit, why }, said: `what it changed in ${there} is no longer in the folder: ${why}` };
  }
  // Kept on a branch, lost, or being brought in: by its branch, and the commit that work was kept as.
  let tip: string | null = null, asked = true;
  try { tip = p.branch ? await g.ask(root, ["rev-parse", "-q", "--verify", `refs/heads/${p.branch}^{commit}`]) : null; }
  catch (e) { if (!isGitCut(e)) throw e; asked = false; }
  if (!asked) return { place: p };
  if (p.at === "landing") {
    if (tip) return { place: { link: p.link, at: "branch", branch: p.branch, tip, why: `the ${w("camp")} went down while it was being brought into the folder, and its worktree may hold changes that were never committed` } };
    return { place: { link: p.link, at: "folder" }, said: `what it changed in ${there} is taken as in the folder: its branch (${p.branch}) is gone, and that branch goes only once its work is in` };
  }
  const commit = tip ?? p.tip;
  const here = commit ? await inFolder(g, root, commit, p.base) : false;
  if (here === null) return { place: p };
  if (here) return { place: { link: p.link, at: "folder", tip: commit! }, said: `what it changed in ${there} was kept on the branch ${p.branch}, and is in the folder now` };
  if (tip) return { place: { ...p, at: "branch", branch: p.branch!, tip, why: p.at === "lost" ? "its branch is back" : p.why } };
  const kept = p.tip && (await g.ask(root, ["cat-file", "-e", `${p.tip}^{commit}`]).catch(() => null)) !== null;
  const why = kept ? `its work is still there as the commit ${p.tip!.slice(0, 10)}: \`git branch ${p.branch} ${p.tip!.slice(0, 10)}\` in that repository brings the branch back`
    : "and the commit that kept it is gone too";
  return { place: { link: p.link, at: "lost", ...(p.branch ? { branch: p.branch } : {}), ...(p.tip ? { tip: p.tip } : {}), ...(p.base ? { base: p.base } : {}), why },
    ...(p.at === "lost" ? {} : { said: `what it changed in ${there} was kept on the branch ${p.branch}, which is gone, and it isn't in the folder (${why})` }) };
}

// The quest branches in these folders that hold work their folder doesn't have. null for a folder
// git gave no answer about.
async function branchesApart(at: Asked, links: string[]): Promise<{ apart: string[]; unasked: string[] }> {
  const out: string[] = [], unasked: string[] = [];
  for (const link of links) {
    const root = at.root(link);
    if (!root) continue;
    try {
      if ((await at.git.ask(root, ["rev-parse", "--show-toplevel"])) === null) continue; // not a repository: nothing is kept on a branch there
      const kept = (await at.git.must(root, ["for-each-ref", "--format=%(refname:short)", "refs/heads/outpost/quest-*"])).split("\n").filter(Boolean);
      for (const branch of kept) {
        const here = await inFolder(at.git, root, branch);
        if (here === null) { unasked.push(link); break; }
        if (!here) out.push(`${branch} in links/${link}`);
      }
    } catch (e) {
      if (!isGitCut(e)) throw e;
      unasked.push(link);
    }
  }
  return { apart: out, unasked };
}

// The board, brought up to date with git. links: the linked folders this run can reach. root: where
// each is for this run (its own worktree of it, or the folder that was linked). Returns what to say.
export async function whereNow(board: PlanBoard, o: { links: string[]; root: (link: string) => string | undefined; signal?: AbortSignal }): Promise<string[]> {
  const at: Asked = { git: gitRunner({ maxBuffer: 20_000_000, env: (cwd, args) => campGitEnvFor(cwd, args), signal: () => o.signal }), root: o.root };
  const said: string[] = [];
  let looked: Awaited<ReturnType<typeof branchesApart>> | undefined;
  for (const n of [...board.work.keys()].sort((a, b) => a - b)) {
    const was = board.work.get(n)!;
    if (BROKE_OFF.has(was.status)) continue; // (its own transcript and worktree are kept for the quest sent for it again)
    const places: Place[] = [], unknown: string[] = [];
    for (const p of was.places) {
      const now = await placeNow(at, p);
      places.push(now.place);
      if (now.said) said.push(`Step ${n}: ${now.said}.`);
      if (now.unknown) unknown.push(now.unknown);
    }
    let work: StepWork = { ...was, places };
    delete work.unknown; delete work.looked;
    if (was.unknown && !was.places.length) {
      // Nothing on record of where its work went: look for anything that could be apart.
      looked ??= await branchesApart(at, o.links);
      if (looked.unasked.length) unknown.push(`${WHERE_UNKNOWN}, and git gave no answer in ${looked.unasked.map((l) => `links/${l}`).join(", ")}`);
      else if (looked.apart.length) unknown.push(`${WHERE_UNKNOWN}, and work that isn't in the folder is kept on ${looked.apart.length > 1 ? "branches that may be" : "a branch that may be"} its own: ${looked.apart.slice(0, 6).join(", ")}`);
      else work.looked = `${WHERE_UNKNOWN}, and no branch in the linked folders holds work that isn't in them`;
    } else if (was.unknown) unknown.push(was.unknown);
    if (unknown.length) work = { ...work, unknown: unknown.join("; ") };
    board.work.set(n, work);
    const why = notFinished(work), finished = board.done.has(n);
    if (why) {
      if (finished) said.push(`Step ${n} had finished, and isn't taken as finished now: ${why}.`);
      board.done.delete(n); board.ended.set(n, why);
    } else if (!finished) {
      said.push(`Step ${n} came back unfinished before, and is finished now: ${apart(was).length ? "its work is in the folder" : "nothing of it is apart"}.`);
      board.done.add(n); board.ended.delete(n);
    }
  }
  if (said.length) boardTurned(board);
  return said;
}
