// A run's plan and which of its steps have finished, kept on disk beside the run's transcripts
// (runstore.store.ts), so a run that's picked up again (after a restart, a crash) doesn't take a
// finished step for one that was never sent. The transcript holds what each model knew and the
// journal (oplog.service.ts) what each tool changed; this holds where the plan stood.
//
// One file per conversation: camp/runs/<thread>_plan-board.json, written whole each time the plan
// stands or a step comes back done, and removed when the run ends on its own terms, as its
// transcripts are. A run that broke off leaves it, and it's restored under the transcripts' rule:
// only by a run that replies to the one that broke off, and never while that one is still going in
// this process. With no file (none was left, or the run broke off before this was kept), a run is
// picked up the way it always was. The name starts with the conversation's id, so the file moves
// and is cleared away with the conversation's transcripts (handover.service.ts, cleanup.service.ts),
// and one nobody came back for is removed with them (pruneRuns); no crew member's id has a dash in
// it, so it is never taken for a transcript.

import { rmSync } from "node:fs";
import { readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import type { PlanStepLine } from "../services/run/plans.service.js";
import { RUNS_DIR } from "./runstore.store.js";

// A step that came back done: who did it, and what they reported (shortened, as it is handed on to
// the steps that waited for it).
export type DoneStep = { n: number; who: string; report: string };
export type SavedBoard = {
  v: 1;
  run: string;          // the run (expedition) whose plan this is
  savedAt: number;
  steps: PlanStepLine[];
  done: DoneStep[];
};

const live = new Set<string>(); // runs going in this process that have a board on disk: never someone else's to take over
const pathOf = (thread: string) => `${RUNS_DIR}/${`${thread}_plan-board`.replace(/[^\w.-]+/g, "_").slice(0, 140)}.json`;
const stepOk = (s: any) => !!s && Number.isInteger(s.n) && typeof s.text === "string" && (s.after === undefined || (Array.isArray(s.after) && s.after.every(Number.isInteger)));
const valid = (v: any): v is SavedBoard => !!v && v.v === 1 && typeof v.run === "string" && Array.isArray(v.steps) && v.steps.every(stepOk)
  && Array.isArray(v.done) && v.done.every((d: any) => !!d && Number.isInteger(d.n) && typeof d.who === "string" && typeof d.report === "string");

// The plan as it stands now. Never a reason for the run to fail: without it, a pick-up is as it was before.
export function saveBoard(thread: string, run: string, board: { steps: PlanStepLine[]; done: DoneStep[] }) {
  try {
    const out: SavedBoard = { v: 1, run, savedAt: Date.now(), steps: board.steps, done: board.done };
    writeJsonAtomic(pathOf(thread), out);
    live.add(run);
  } catch { /* the run goes on without a saved copy */ }
}

// What the run this one replies to left, if it broke off with a plan standing.
export function boardLeftBy(thread: string, run: string): SavedBoard | null {
  if (live.has(run)) return null;
  const saved = readJsonFile<SavedBoard | null>(pathOf(thread), null);
  return valid(saved) && saved.run === run ? saved : null;
}

// The run is over. On its own terms (done, stopped, out of turns…), nothing of it is continued and
// its board goes; broken off (it failed, or the outpost closed under it), the board stays for the
// run that picks it up.
export function closeBoard(thread: string, run: string, brokeOff: boolean) {
  if (!live.delete(run) || brokeOff) return;
  try { rmSync(pathOf(thread), { force: true }); } catch { /* pruned later */ }
}
