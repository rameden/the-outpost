// What a conversation leaves behind, and taking it away when the conversation is deleted.
//
// Deleting a conversation from your history used to only hide it: everything its runs made stayed
// on disk with nothing left pointing at it. This finds, for one conversation:
//
//   - the worktrees the camp cut for it (they go; their branches stay, a pull request may name one);
//   - files its file tools made from nothing that are still there, as its runs left them: in a
//     crew member's outputs folder, or untracked in a linked repository (a file git tracks has been
//     committed, so it's part of the project now and stays; so does one that has changed since,
//     which is someone's work now, and one there's no record of how the run left);
//   - uploads only it was sent;
//   - the camp's own records of its runs: transcripts, side-effect journals and Undo copies.
//
// The page shows the list before you confirm (footprintOf), and the same list is worked out again
// when you do (clearFootprint), so nothing is deleted that you weren't shown. A run that a fork of
// this conversation carries on from is left alone, with what it made: the fork still uses it.

import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { allTurns } from "../../stores/threads.store.js";
import { RUNS_DIR, flushRuns } from "../../stores/runstore.store.js";
import { OPS_DIR } from "../run/oplog.service.js";
import { CHECKPOINTS_DIR, filesCreatedBy, forgetCheckpoint, stillAsLeft } from "../run/checkpoints.service.js";
import { dropUploadsOf, uploadsOnlyIn } from "../outposts/uploads.service.js";
import { removeWorkspace, tryGit } from "./repos.service.js";
import { history } from "./conversations.service.js";
import { canon } from "../../utils/platform.js";
import { agentsDir, outpostPath } from "../../config/paths.js";

export type Footprint = {
  worktrees: { link: string; path: string; branch: string }[];
  files: { path: string; abs: string }[];
  changed: number; // files it made that would go, but have changed since its runs left them (or nothing says how they were left): they stay
  uploads: { name: string; files: number; bytes: number }[];
  unsure?: string; // why some uploads it may have been sent stay
  records: number; // files of the camp's own about its runs
};

const AGENTS_DIR = outpostPath(agentsDir()); // (as it was when this module loaded, like CAMP_ROOT in tools.tool.ts)
const inside = (abs: string, dir: string) => canon(abs).startsWith(canon(dir) + sep);

// A file in a crew member's outputs folder is the camp's; one elsewhere goes only if git doesn't track it.
async function mayDelete(abs: string): Promise<boolean> {
  if (inside(abs, AGENTS_DIR)) return canon(abs).split(sep).includes("outputs");
  const status = await tryGit(dirname(abs), ["status", "--porcelain", "--", abs]);
  return status.split("\n").some((l) => l.startsWith("?? "));
}

function recordFiles(runs: string[]): string[] {
  flushRuns(); // a transcript still on its way to disk is counted, and isn't written back after it's removed
  const out: string[] = [];
  for (const dir of [RUNS_DIR, OPS_DIR]) {
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const run of runs) for (const n of names) if (n.startsWith(`${run}_`)) out.push(join(dir, n));
  }
  return out;
}

// The conversation's runs, less any a fork carries on from: a fork's runs are copies named after
// the run they came from (forkConversation), and those runs stay.
function runsOf(thread: string): { runs: string[]; others: string[] } {
  const turns = allTurns();
  const others = turns.filter((t) => t.thread !== thread).map((t) => t.expedition);
  const runs = turns.filter((t) => t.thread === thread).map((t) => t.expedition).filter((id) => !others.some((o) => o.startsWith(`${id.slice(0, 60)}-f`)));
  return { runs, others };
}

export async function footprintOf(thread: string): Promise<Footprint> {
  const turns = allTurns();
  const mine = turns.filter((t) => t.thread === thread);
  const { runs, others } = runsOf(thread);
  // Files more than one conversation touched aren't this one's alone.
  const elsewhere = new Set(others.flatMap((id) => filesCreatedBy(id).map((f) => canon(f.abs))));

  const seen = new Set<string>();
  const worktrees: Footprint["worktrees"] = [];
  for (const t of mine) for (const w of Object.values(t.workspaces ?? {})) {
    if (!w.created || seen.has(canon(w.path)) || !existsSync(w.path)) continue;
    seen.add(canon(w.path));
    worktrees.push({ link: w.link, path: w.path, branch: w.branch });
  }
  // Still in use by another conversation (one carried on in the same worktree): it stays.
  const busy = new Set(turns.filter((t) => t.thread !== thread).flatMap((t) => Object.values(t.workspaces ?? {}).map((w) => canon(w.path))));
  const trees = worktrees.filter((w) => !busy.has(canon(w.path)));

  const files: Footprint["files"] = [];
  const taken = new Set<string>();
  let changed = 0;
  for (const run of runs) for (const f of filesCreatedBy(run)) {
    const key = canon(f.abs);
    if (taken.has(key) || elsewhere.has(key)) continue;
    if (trees.some((w) => inside(f.abs, w.path))) continue; // goes with its worktree
    taken.add(key);
    if (!(await mayDelete(f.abs))) continue;
    // Edited since (by you, or by another conversation's run), or nothing says how it was left: it stays.
    if (stillAsLeft(runs, f.abs)) files.push(f); else changed++;
  }

  const sent = await uploadsOnlyIn(thread);
  const uploads = sent.uploads.map((b) => ({ name: b.name, files: b.files, bytes: b.bytes }));
  const records = recordFiles(runs).length + runs.filter((r) => existsSync(join(CHECKPOINTS_DIR, r))).length;
  return { worktrees: trees, files, changed, uploads, records, ...(sent.unsure ? { unsure: sent.unsure } : {}) };
}

// Delete what footprintOf finds now. Returns what went and what couldn't (a worktree with
// uncommitted changes: git refuses, and it's left as it is).
export async function clearFootprint(thread: string): Promise<{ removed: number; kept: string[] }> {
  const fp = await footprintOf(thread);
  const live = new Set(history().conversations.map((c) => c.id));
  if (live.has(thread)) throw new Error("Only a deleted conversation's files are cleared.");
  let removed = 0;
  const kept: string[] = [];
  for (const w of fp.worktrees) {
    try { await removeWorkspace({ link: w.link, path: w.path }); removed++; }
    catch (e: any) { kept.push(`${w.path}: ${e.message}`); }
  }
  for (const f of fp.files) {
    try { if (statSync(f.abs).isFile()) { rmSync(f.abs); removed++; } } catch { /* gone already */ }
  }
  // (Looked at again as they go: one that something else has come to refer to stays.)
  const uploads = await dropUploadsOf(thread, fp.uploads.map((u) => u.name));
  removed += uploads.dropped;
  const unsure = uploads.unsure ?? fp.unsure;
  if (unsure) kept.push(unsure);
  const { runs } = runsOf(thread);
  for (const p of recordFiles(runs)) { try { rmSync(p, { force: true }); removed++; } catch { /* next time */ } }
  for (const r of runs) if (forgetCheckpoint(r)) removed++;
  return { removed, kept };
}
