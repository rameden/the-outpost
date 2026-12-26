// The Expedition: one run of the Quartermaster's state, and how it crosses a restart, a Stop and a
// Resume on the plan's board (planboard.store.ts). Plain functions of the record: the tools that
// change it (submit_plan, dispatch, start_project) close over it in quartermaster.service.ts.
import type { CheckRan } from "../../stores/threads.store.js";
import { ROSTER } from "../../config/roster.js";
import type { CrewId } from "../crew/crew.service.js";
import { readSession } from "../memory/memory.service.js";
import type { AgentResult, Carried } from "./agent.service.js";
import type { Steering } from "./context.service.js";
import type { NextStep } from "./nextstep.service.js";
import type { ChoicesOffer } from "../../shared/choices.js";
import type { PlanStepLine } from "./plans.service.js";
import { boardFrom, boardToKeep, emptyBoard, type PlanBoard } from "./planboard.service.js";
import { forgetBoard, saveBoard, type KeptReview, type KeptSession, type SavedBoard } from "../../stores/planboard.store.js";

// parked: a plan you approved to start later (its text and its card). The run ends without
// dispatching anyone, and the plan is kept with the conversation until you start it.
// thread: the conversation this run is in (a plan card asks about one already waiting there).
// id: the run's own id. board: the plan that stands, and where each of its steps is (see PlanBoard).
// It is kept on disk as it changes (keepBoard), so the run that picks this one up has it.
// reviewed: the Warden has reviewed this run's changes. unchecked: the linked folders a quest
// changed that had no checks to run, each with the likely ones found there. earlier: the runs this
// one picked its plan up from, oldest first: their changes are this work's too, and are reviewed
// with it. These (and full and authors) cross a restart on the board (planboard.store.ts, review),
// as do where each step's transcript was kept (sessions) and who was named (carrySessions).
// checks: each folder's checks after the last change to it, and how each ended (verify.service.ts), for the run's turn.
// out: how many quests this run has out now. linked: folders this run linked itself (start_project),
// kept with the conversation so its next turns have them too.
export type Expedition = { planApproved: boolean; job?: string; parked?: { text: string; ask: string }; thread?: string; id?: string; project?: string; shown?: string;
  board?: PlanBoard; reviewed?: boolean; authors?: Set<string>; full?: boolean; // full: a {quest} went out that wasn't sent as a small change
  earlier?: string[];
  unchecked?: Map<string, string[]>; checks?: Map<string, CheckRan[]>; out?: number; linked?: string[];
  // What each plan step's {member} had in front of them when they finished it (their transcript),
  // so a fix to that step goes back to whoever did it, with it (dispatch's "follows"). file: where
  // that transcript was kept (memory.service.ts, recordSession), which crosses a restart on the board;
  // a run that picks this one up reads it back from there when a fix needs it (backWith).
  sessions?: Map<number, { who: string; name: string; carried: Carried; file?: string }>;
  widened?: boolean;    // a plan that was one long chain has been sent back once to be made wider
  carrying?: boolean; // sending an offered next step, with no turn of the Quartermaster's (quartermaster.service.ts, carryOut)
  named?: { id: string; name: string }; // the {member} the user asked for by name in their message (@testpilot), if any
  unlinkedTold?: Set<string>;
  next?: NextStep; // the next step offered for the user to send with a button (nextstep.service.ts), if one was
  choices?: ChoicesOffer; // choices offered for the user to pick from with a button (choices.service.ts), if any were
  // What the last {quest} dispatch sent came back with: a run that carries out an offered step answers with it.
  sentBack?: { who: string; name: string; emoji: string; status: AgentResult["status"]; text: string };
  // The way back into this run from outside the Quartermaster's turn, for a plan step the user sends
  // again from the page (quartermaster.service.ts, retryStep): the run's own context (enter), its
  // steering, what each step was last sent with, and the steps sent again that are out now.
  // out: those steps' work, which the run waits for before it ends. closed: the run is past the
  // point where anything can be sent again in it. late: what came back from a step after whoever
  // leads the run had finished (they ran out of turns while it was out, say), for the run's reply.
  reentry?: Reentry };
export type Reentry = { enter: <R>(fn: () => R) => R; steering?: Steering;
  sent: Map<number, { who: string; task: string; size?: string }>; again: Set<number>;
  out: Set<Promise<void>>; closed?: boolean; late: string[] };  // repositories a dispatch was held for because a pull request in them can't be read (not linked): held once each
// What one {quest} needs of the run that sent it (quartermaster.service.ts, sendQuest).
export type QuestHome = Pick<Expedition, "job" | "unchecked" | "checks" | "reviewed" | "authors" | "earlier" | "carrying">;

// A plan stands (approved now, or held earlier and started now). A revised plan keeps, for the
// steps that are in it unchanged (same number, same words), how they stood under the last one:
// finished, or back unfinished with why, and either way where their work is and what they reported.
// (A step whose work is kept on a branch is still that after the plan is revised.)
// The same holds for a plan picked up from a run that broke off: its board is what was (runExpedition).
// A step it keeps that is out now is out on the new plan too (revisedTo).
export function standPlan(exp: Expedition, steps: PlanStepLine[]) {
  const was = exp.board;
  const unchanged = (s: PlanStepLine) => was?.steps.find((o) => o.n === s.n)?.text === s.text;
  const same = new Set(steps.filter(unchanged).map((s) => s.n));
  const board = emptyBoard(steps);
  if (was) {
    for (const n of same) {
      if (was.done.has(n)) board.done.add(n);
      if (was.out.get(n)) board.out.set(n, was.out.get(n)!);
      // (Unfinished by how it came back, not by a Stop that never let it start: that has no work on record.)
      if (was.work.has(n)) { board.work.set(n, was.work.get(n)!); if (!was.done.has(n) && was.ended.has(n)) board.ended.set(n, was.ended.get(n)!); }
      if (was.reports.has(n) && (was.done.has(n) || was.work.has(n))) board.reports.set(n, was.reports.get(n)!);
    }
    if (was.before) board.before = new Set([...was.before].filter((n) => same.has(n) && (board.done.has(n) || board.ended.has(n))));
    // (How often each has come back unfinished: a revised plan doesn't start that count again.)
    for (const [n, times] of was.tries ?? []) if (same.has(n)) (board.tries ??= new Map()).set(n, times);
  }
  exp.board = board;
  if (was) revisedTo.set(was, exp.board);
  keepBoard(exp);
}
// A plan revised while a step of it is out (a dispatch sent in the same turn as submit_plan starts
// before it): the quest holds the board it went out under. How it comes back lands there and on
// each board that took that one's place keeping the step as it was (same number, same words), so
// the plan that stands knows, and so does the board on disk. A revision that reworded or dropped
// the step ends the trail: the quest finishes without bringing the step back.
const revisedTo = new WeakMap<PlanBoard, PlanBoard>();
export function boardsFor(board: PlanBoard, n: number): PlanBoard[] {
  const text = board.steps.find((s) => s.n === n)?.text;
  const all = [board];
  for (let b = revisedTo.get(board); b && b.steps.find((s) => s.n === n)?.text === text; b = revisedTo.get(b)) all.push(b);
  return all;
}
// The board as it stands goes to disk (planboard.store.ts): when the plan stands, when a quest comes
// back (a step done, a review, a folder nothing checked) and when full work goes out. What review
// needs of the work goes with it, so the run that picks this one up reviews all of it (carryReview).
// A quest can come back after its run is over (a CLI's tool call that was still going when you
// pressed Stop): what it adds still goes on the board the run left (planboard.store.ts, saveBoard).
// Before any plan stands it is kept only if the user named someone: a board with no steps that holds
// who, so a run that breaks off before it plans still hands that on (pickUp takes nothing else of it).
export function keepBoard(exp: Expedition) {
  if (exp.thread && exp.id && exp.board) saveBoard(exp.thread, exp.id, { ...boardToKeep(exp.board), approved: exp.planApproved, review: reviewToKeep(exp),
    sessions: [...(exp.sessions ?? [])].flatMap(([n, s]): KeptSession[] => (s.file ? [{ n, who: s.who, file: s.file }] : [])), named: exp.named });
  else if (exp.thread && exp.id && exp.named) saveBoard(exp.thread, exp.id, { steps: [], done: [], named: exp.named });
}
export const reviewToKeep = (exp: Expedition): KeptReview => ({ runs: exp.earlier ?? [],
  ...(exp.full ? { full: true } : {}), ...(exp.reviewed ? { reviewed: true } : {}),
  ...(exp.unchecked?.size ? { unchecked: [...exp.unchecked].map(([link, found]) => ({ link, found })) } : {}),
  ...(exp.authors?.size ? { authors: [...exp.authors] } : {}) });
// A run picking up one that broke off takes on its work as far as review goes: that run's changes
// (and those it picked up itself) count as this one's, as does whether any went out as full work,
// a review the Warden already made of them, the folders nothing checked and who wrote them.
// A board saved before this was kept has none of it: the run reviews its own changes only, as it always did.
export function carryReview(exp: Expedition, left: SavedBoard) {
  const r = left.review;
  if (!r) return;
  exp.earlier = [...r.runs, left.run];
  if (r.full) exp.full = true;
  if (r.reviewed) exp.reviewed = true;
  for (const u of r.unchecked ?? []) (exp.unchecked ??= new Map()).set(u.link, u.found);
  for (const a of r.authors ?? []) (exp.authors ??= new Set()).add(a);
}
// The rest of what a run picking up one that broke off goes on with: where each finished step's
// transcript is (read back only when a fix follows that step), and who the user asked for by name
// in the message that started the work, unless the reply names someone itself. A board saved before
// these were kept has neither: a fix starts cold, and only the reply's own message names anyone.
export function carrySessions(exp: Expedition, left: SavedBoard) {
  for (const s of left.sessions ?? []) (exp.sessions ??= new Map()).set(s.n, { who: s.who, name: ROSTER[s.who]?.name ?? s.who, carried: {}, file: s.file });
  if (left.named && ROSTER[left.named.id]) exp.named ??= left.named;
}
// The transcript a fix to a step goes back with: in hand, or read back from where it was kept when
// the run was picked up. One that's gone (archived, removed) or doesn't read as a transcript is none: the fix starts cold.
export function backWith(s: { who: string; carried: Carried; file?: string }): Carried {
  if (!s.carried.messages?.length && s.file && ROSTER[s.who]) {
    const session = readSession(s.who as CrewId, s.file), messages = session?.messages;
    if (Array.isArray(messages) && messages.length && messages.every((m: any) => (m?.role === "user" || m?.role === "assistant") && (typeof m.content === "string" || Array.isArray(m.content)))) {
      s.carried.messages = messages;
      if (typeof session.model === "string" && session.model) s.carried.on = [session.model]; // the model it ended on: all a session's file says of where it has been
    }
  }
  return s.carried;
}
// The plan's steps as the page lists them, with the ones already finished (under the plan as it
// was before a change, or before the run was picked up) marked done: nobody is sent for those.
// unfinished: the ones that came back and aren't finished, each with why (a check that still fails,
// work that isn't in the folder), so the list doesn't show them as done or as never sent.
export const planEvent = (exp: Expedition, steps: PlanStepLine[]) => {
  const done = steps.filter((s) => exp.board?.done.has(s.n)).map((s) => s.n);
  const unfinished = steps.filter((s) => !exp.board?.done.has(s.n) && exp.board?.work.has(s.n) && exp.board.ended.has(s.n)).map((s) => ({ n: s.n, why: exp.board!.ended.get(s.n)! }));
  return { type: "plan" as const, steps, ...(done.length ? { done } : {}), ...(unfinished.length ? { unfinished } : {}) };
};

// The run this one replies to left a plan standing (it broke off, or you stopped it and this is its
// Resume: kept.service.ts), and this run takes it up (runExpedition, after exp.thread and exp.id are
// set, so it is saved again as this run's own): the plan as it was, with the steps that had finished
// done; the plan you approved, if this is the Resume of a run you stopped; what review needs of the
// work; where each step's transcript is and who was named.
export function pickUp(exp: Expedition, left: SavedBoard, resumed: boolean) {
  // (One kept before any plan stood has no steps: there is no plan to stand again, nor one you approved.)
  if (left.steps.length) exp.board = boardFrom(left);
  if (resumed && left.approved && left.steps.length) exp.planApproved = true;
  carryReview(exp, left); carrySessions(exp, left); keepBoard(exp);
  if (exp.thread && exp.id) forgetBoard(exp.thread, [left.run]); // (taken up as this run's: the run it was left by has nothing left to pick up)
}
