// A run's plan and which of its steps have finished, kept on disk beside the run's transcripts
// (runstore.store.ts), so a run that's picked up again (after a restart, a crash) doesn't take a
// finished step for one that was never sent. The transcript holds what each model knew and the
// journal (oplog.service.ts) what each tool changed; this holds where the plan stood.
//
// One file per conversation: camp/runs/<thread>_plan-board.json, written whole each time the plan
// stands, a quest comes back or full work goes out, and removed when the run ends on its own terms,
// as its transcripts are. When another run of the conversation saves a board over one a run left
// (a reply to an earlier turn, or a trigger's run after one you stopped, which takes nothing of it
// up: kept.service.ts), the one left is moved first to a file of its own run's,
// <thread>_plan-board_<run>.json, and found there by a reply to that run as it would be in the main
// file. It goes the same ways: with its run's records when they're let go, and with the runs a run
// that ends on its own terms carried, since it took them up. A run that broke off leaves it, and so does one you stopped (kept.service.ts
// has the rule, and says who may take it up), and it's restored under the transcripts' rule: only by
// a run that replies to the one that left it, and never while that one is still going in this
// process. With no file (none was left, or the run broke off before this was kept), a run is picked
// up the way it always was.
//
// approved: whether you had approved the plan that stands (a small change that went straight out
// stands as a plan nobody was asked about). A run you stopped and then Resume carries on under the
// plan you approved, without being asked again; any other pick-up doesn't read it.
//
// It also holds what the review before the report needs of the work done so far (review): which runs
// did it, whether any of it went out as full work, whether the Warden has reviewed it, the folders
// nothing checked and the models that wrote it. A run's checkpoints and those notes are kept under
// its own id, and a run that picks this one up has a new one, so without them a change made before
// the break would go out unreviewed. It's here because this is the one file that is left only when
// a run broke off with work under way (a reply to a run that finished finds nothing, so work already
// reported isn't reviewed again), is taken up only by the run that picks it up, and goes when the
// work ends. Where plans are asked for, nobody is sent to change a file before one stands, so where
// there is work to review there is a board (a run with no plan, where plans aren't asked for, is
// still reviewed on its own changes alone). A board saved without it is picked up as before: only
// the run's own changes count.
//
// Two more things of the run go with it, for the same reason. sessions: for each step that came back,
// who did it and where their transcript of it was kept (camp/agents/<id>/sessions/, memory.service.ts),
// so a fix that follows that step goes back with it: the step's own saved run (runstore) is gone once
// it finished. Only the file's name is here, never the transcript. named: the crew member the user asked
// for by name in the message that started the work, since the reply that picks it up doesn't say it
// again. A board saved without them is picked up as before: the fix starts cold, and only the reply's
// own message names anyone. The name starts with the conversation's id, so the file moves
// and is cleared away with the conversation's transcripts (handover.service.ts, cleanup.service.ts),
// and one nobody came back for is removed with them (pruneRuns); no crew member's id has a dash in
// it, so it is never taken for a transcript.
//
// Where each step's work is goes with it (work, on every step that came back: planboard.service.ts,
// StepWork): in the folder and at which commit, kept on which branch, nothing to bring in, and how
// its checks ended. "Done" here means finished: back done, its checks not failing, its work in the
// folder. A step that came back any other way on its own terms (a check that still fails, work kept
// on its branch, out of turns) is in `unfinished`, with why, so the run that picks this up neither
// takes it for finished nor sends it out cold. A board saved before this was kept has `done` steps
// with no `work`: where their work is isn't known, and they are read as that, never as in the
// folder (boardFrom; stepwork.service.ts then asks git). A `work` that doesn't read right is left
// out the same way.

import { rmSync } from "node:fs";
import { readJsonFile, readJsonOr, writeJsonAtomic } from "../utils/atomic.js";
import type { PlanStepLine } from "../services/run/plans.service.js";
import type { StepWork } from "../services/run/planboard.service.js";
import { RUNS_DIR } from "./runstore.store.js";

// A step that came back done: who did it, and what they reported (shortened, as it is handed on to
// the steps that waited for it).
// work: where its work is and how its checks ended; missing from a board saved before it was kept.
export type DoneStep = { n: number; who: string; report: string; work?: StepWork };
// A step that came back and isn't finished, and why.
export type LeftStep = DoneStep & { why: string };
// What review needs of the work so far. runs: the runs before this board's own that this work was
// picked up from, oldest first (each broke off with this plan standing; their changes are in their
// own checkpoints). full: some of it went out that wasn't sent as a small change. reviewed: the
// Warden came back with a review after files had changed. unchecked: the linked folders a quest
// changed that had no checks to run, with the likely ones found there. authors: the models that
// changed a linked folder (the review is given to another, when that's on).
export type KeptReview = { runs: string[]; full?: boolean; reviewed?: boolean; unchecked?: { link: string; found: string[] }[]; authors?: string[] };
// A step's transcript: the step, the crew member who did it (their id) and the file it is in.
export type KeptSession = { n: number; who: string; file: string };
export type Named = { id: string; name: string };
export type SavedBoard = {
  v: 1;
  run: string;          // the run (expedition) whose plan this is
  savedAt: number;
  steps: PlanStepLine[];
  done: DoneStep[];
  unfinished?: LeftStep[]; // missing from a board saved before it was kept, as the next four are
  approved?: boolean;
  review?: KeptReview;  // missing from a board saved before it was kept
  sessions?: KeptSession[]; // these two as well
  named?: Named;
};
type Kept = { steps: PlanStepLine[]; done: DoneStep[]; unfinished?: LeftStep[]; approved?: boolean; review?: KeptReview; sessions?: KeptSession[]; named?: Named };

const live = new Set<string>(); // runs going in this process that have a board on disk: never someone else's to take over
// Runs whose board was closed in this process (the latest of them): what is written for one of
// these comes from a quest that outlived its run (saveBoard).
const over = new Set<string>();
const MOST_OVER = 500;
const overKey = (thread: string, run: string) => `${thread}\n${run}`;
const pathOf = (thread: string) => `${RUNS_DIR}/${`${thread}_plan-board`.replace(/[^\w.-]+/g, "_").slice(0, 140)}.json`;
const asideOf = (thread: string, run: string) => `${RUNS_DIR}/${`${thread}_plan-board_${run}`.replace(/[^\w.-]+/g, "_").slice(0, 200)}.json`;
// Where the board this run saved is now: the main file, or the one of its own it was moved to.
function whereIs(thread: string, run: string): string | null {
  for (const path of [pathOf(thread), asideOf(thread, run)]) {
    const saved = readJsonOr(path, null);
    if (valid(saved) && saved.run === run) return path;
  }
  return null;
}
const stepOk = (s: any) => !!s && Number.isInteger(s.n) && typeof s.text === "string" && (s.after === undefined || (Array.isArray(s.after) && s.after.every(Number.isInteger)));
const valid = (v: any): v is SavedBoard => !!v && v.v === 1 && typeof v.run === "string" && Array.isArray(v.steps) && v.steps.every(stepOk)
  && Array.isArray(v.done) && v.done.every((d: any) => !!d && Number.isInteger(d.n) && typeof d.who === "string" && typeof d.report === "string");
const PLACES = new Set(["folder", "branch", "nothing", "lost", "landing"]), MARKS = new Set(["✓", "✗", "⚠", "⊘"]);
const optText = (v: any) => v === undefined || typeof v === "string";
const workOk = (v: any): v is StepWork => !!v && typeof v.status === "string" && optText(v.unknown) && optText(v.looked)
  && Array.isArray(v.places) && v.places.every((p: any) => !!p && typeof p.link === "string" && PLACES.has(p.at) && [p.branch, p.tip, p.base, p.commit, p.why].every(optText) && (p.at !== "branch" || typeof p.branch === "string") && (p.earlier === undefined || p.earlier === true))
  && (v.checks === undefined || (!!v.checks && typeof v.checks === "object" && !Array.isArray(v.checks)
    && Object.values(v.checks).every((ran: any) => Array.isArray(ran) && ran.every((c: any) => !!c && MARKS.has(c.mark) && typeof c.command === "string"))));
const leftOk = (v: any): v is LeftStep[] => Array.isArray(v) && v.every((d: any) => !!d && Number.isInteger(d.n) && typeof d.who === "string" && typeof d.report === "string" && typeof d.why === "string");
// A step as it reads: with its work if that reads right, without it otherwise (where its work is isn't known then).
const stepRead = <S extends DoneStep>(d: S): S => { const { work, ...rest } = d; return { ...rest, ...(work !== undefined && workOk(work) ? { work } : {}) } as S; };
const strings = (v: any) => Array.isArray(v) && v.every((x) => typeof x === "string");
const reviewOk = (r: any): r is KeptReview => !!r && strings(r.runs) && (r.authors === undefined || strings(r.authors))
  && (r.unchecked === undefined || (Array.isArray(r.unchecked) && r.unchecked.every((u: any) => !!u && typeof u.link === "string" && strings(u.found))));
const sessionsOk = (v: any): v is KeptSession[] => Array.isArray(v) && v.every((s: any) => !!s && Number.isInteger(s.n) && typeof s.who === "string" && typeof s.file === "string");
const namedOk = (v: any): v is Named => !!v && typeof v.id === "string" && typeof v.name === "string";

// The plan as it stands now. Never a reason for the run to fail: without it, a pick-up is as it was before.
export function saveBoard(thread: string, run: string, board: Kept) {
  try {
    // The run is already over here: a quest of its came back after it (a CLI's tool call that was
    // still going when you pressed Stop). What that adds (a step done) goes on the board the run
    // left (wherever it is now), so the run that carries it on doesn't send the step again: not on a
    // board that has gone, and the run isn't taken as going again.
    const late = over.has(overKey(thread, run));
    const path = late ? whereIs(thread, run) : pathOf(thread);
    if (!path) return;
    // (Another run's board, which it left: moved to a file of its own, not written over.)
    const there = late ? null : readJsonFile<SavedBoard | null>(path, null);
    if (valid(there) && there.run !== run) writeJsonAtomic(asideOf(thread, there.run), there);
    const out: SavedBoard = { v: 1, run, savedAt: Date.now(), steps: board.steps, done: board.done, ...(board.unfinished?.length ? { unfinished: board.unfinished } : {}), ...(board.approved ? { approved: true } : {}), ...(board.review ? { review: board.review } : {}),
      ...(board.sessions?.length ? { sessions: board.sessions } : {}), ...(board.named ? { named: board.named } : {}) };
    writeJsonAtomic(path, out);
    if (!late) live.add(run);
  } catch { /* the run goes on without a saved copy */ }
}

// What the run this one replies to left, if it broke off with a plan standing. A review record (or
// the sessions, or who was named) that doesn't read right is left out, as if the board had been saved
// before it was kept: the steps still count. So is a step's work, and the list of unfinished steps:
// a finished step then reads as one whose work isn't known to be in the folder.
export function boardLeftBy(thread: string, run: string): SavedBoard | null {
  if (live.has(run)) return null;
  const path = whereIs(thread, run);
  const saved = path ? readJsonOr(path, null) : null;
  if (!valid(saved)) return null;
  const { review, sessions, named, approved, unfinished, done, ...rest } = saved;
  return { ...rest, done: done.map(stepRead), ...(unfinished !== undefined && leftOk(unfinished) ? { unfinished: unfinished.map(stepRead) } : {}), ...(approved === true ? { approved } : {}), ...(review !== undefined && reviewOk(review) ? { review } : {}),
    ...(sessions !== undefined && sessionsOk(sessions) ? { sessions } : {}), ...(named !== undefined && namedOk(named) ? { named } : {}) };
}

// The run is over. On its own terms (done, out of turns…), nothing of it is continued and its board
// goes; kept (it failed, the outpost closed under it, or you stopped it: kept.service.ts), the board
// stays for the run that carries it on.
export function closeBoard(thread: string, run: string, kept: boolean) {
  over.add(overKey(thread, run));
  if (over.size > MOST_OVER) over.delete(over.values().next().value!);
  if (!live.delete(run) || kept) return;
  const path = whereIs(thread, run);
  try { if (path) rmSync(path, { force: true }); } catch { /* pruned later */ }
}

// What these runs left is let go of (kept.service.ts): the board goes if it is one of theirs, and
// none of them is going here.
export function forgetBoard(thread: string, runs: string[]) {
  for (const run of runs) {
    if (live.has(run)) continue;
    const path = whereIs(thread, run);
    try { if (path) rmSync(path, { force: true }); } catch { /* pruned later */ }
  }
}
