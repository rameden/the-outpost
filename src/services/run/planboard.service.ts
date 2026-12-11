// The board of a plan that stands: where each of its steps is. A step dispatched before the steps
// it comes after are back waits its turn (takeTurn), and is then given their reports (handOn).
import { w } from "../crew/words.service.js";
import type { PlanStepLine } from "./plans.service.js";

// The plan that stands for a run, and where each of its steps is: how many quests are out for it
// now, whether one has come back done, and how the last one that didn't ended. This is what makes
// a step's "(after 1, 2)" hold, without the Quartermaster having to be there for it: a dispatch
// for a step whose earlier steps are out (or are themselves waiting) waits, and starts by itself
// the moment they are back done (takeTurn). So every step that can be briefed goes out in one
// turn, and none of them waits for a model to read a report and send the next.
// waiting: dispatches for a step that are waiting for the steps it comes after.
// unmerged: a step that came back done but whose changes aren't in the folder (kept on a branch): why.
// reports: what each finished step reported, shortened: a step that waited for it gets it with its brief.
// turned: whoever is waiting for the board to change.
// before: steps that finished before this run picked the plan up (after a restart, a crash), and
// that haven't been asked for since: the first dispatch for one is answered with its record
// instead of being sent (finishedBefore).
export type PlanBoard = { steps: PlanStepLine[]; out: Map<number, number>; done: Set<number>; ended: Map<number, string>;
  waiting: Map<number, number>; unmerged: Map<number, string>; reports: Map<number, { who: string; text: string }>; turned: Set<() => void>;
  before?: Set<number> };

// A plan as a run that broke off left it (planboard.store.ts), standing again for the run that
// picks it up: the steps that had finished are done, with what they reported, and everything else
// is unsent. Nothing was out or waiting when the run that picks it up began.
export function boardFrom(left: { steps: PlanStepLine[]; done: { n: number; who: string; report: string }[] }): PlanBoard {
  const done = left.done.filter((d) => left.steps.some((s) => s.n === d.n));
  return { steps: left.steps, out: new Map(), done: new Set(done.map((d) => d.n)), ended: new Map(), waiting: new Map(), unmerged: new Map(),
    reports: new Map(done.map((d) => [d.n, { who: d.who, text: d.report }])), turned: new Set(), before: new Set(done.map((d) => d.n)) };
}
// What of a board is kept on disk: its steps, and the ones that are done with what they reported.
export const boardToKeep = (board: PlanBoard) => ({ steps: board.steps,
  done: [...board.done].sort((a, b) => a - b).map((n) => ({ n, who: board.reports.get(n)?.who ?? "", report: board.reports.get(n)?.text ?? "" })) });
// A dispatch for a step that finished before this run picked the plan up: what it is answered with,
// once, in place of being sent. The Quartermaster's restored transcript may not hold that step's
// report (it came back while other steps of the same turn were still out, so the turn never
// closed), and a step sent again does its work again. Asked for a second time, it goes: there is
// more to do on it. follows: the dispatch says it is a fix to earlier work, so it goes at once.
export function finishedBefore(board: PlanBoard, n: number, follows: boolean): string | null {
  if (!board.before?.delete(n) || follows || !board.done.has(n)) return null;
  const r = board.reports.get(n);
  return `Not sent: step ${n} of the plan finished before this ${w("expedition")} was picked up again${r?.who ? ` (${r.who})` : ""}, and what it changed is still in place, ` +
    `so it isn't done a second time. The steps that come after it can go out now.` +
    (r?.text ? `

What it reported then:
${r.text}` : "") +
    `

Only if something more is needed on step ${n}, dispatch it again and say in the brief what is left: it is sent then.`;
}
// The steps this one waits for that haven't finished, each with where it stands.
// coming: it is out, or waiting its own turn, so it may yet come back done.
export function waitsOn(board: (Pick<PlanBoard, "steps" | "out" | "done" | "ended"> & { waiting?: PlanBoard["waiting"] }) | undefined, n: number): { n: number; state: string; coming: boolean }[] {
  const step = board?.steps.find((s) => s.n === n);
  if (!board || !step?.after) return [];
  return step.after.filter((p) => board.out.get(p) || !board.done.has(p)).map((p) => ({
    n: p, coming: !!(board.out.get(p) || board.waiting?.get(p)),
    state: board.out.get(p) ? "still out" : board.waiting?.get(p) ? "waiting its own turn" : board.ended.has(p) ? `came back without finishing: ${board.ended.get(p)}` : "not sent yet" }));
}
const stepList = (held: { n: number; state: string }[]) => held.map((h) => `step ${h.n} (${h.state})`).join(held.length > 2 ? ", " : " and ");
const stepNames = (ns: number[]) => (ns.length > 1 ? `steps ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}` : `step ${ns[0]}`);

// Long enough for every dispatch of one turn to have arrived (they start within a few
// milliseconds of each other; through Claude Code, a little more): a step whose earlier step
// isn't out or waiting by then wasn't sent with it.
const stepSettle = () => Number(process.env.OUTPOST_STEP_SETTLE_MS ?? 1500);
export const boardTurned = (board: PlanBoard) => { for (const wake of [...board.turned]) wake(); };
// The board changes, the run is stopped, or (ms given) that long passes: whichever is first.
const boardTurns = (board: PlanBoard, signal?: AbortSignal, ms?: number) => new Promise<void>((ok) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wake = () => { board.turned.delete(wake); signal?.removeEventListener("abort", wake); if (timer) clearTimeout(timer); ok(); };
  board.turned.add(wake);
  signal?.addEventListener("abort", wake, { once: true });
  if (ms !== undefined) timer = setTimeout(wake, ms);
});
// A dispatch for step n takes its turn: at once when nothing holds it, otherwise when the steps it
// comes after are back done. go: it is out from this moment (counted on the board in the same
// breath, so a step waiting for it never sees it as neither out nor waiting), and waited names the
// steps it waited for. Otherwise why it doesn't go: a step it waits for came back unfinished,
// came back with its changes unmerged, or was never sent; or the run was stopped.
// A step nothing holds goes in the tick it was dispatched in, like any dispatch (so a turn's
// dispatches start together, in the order they were sent). true: it's out on the board.
export function goesNow(board: PlanBoard, n: number): boolean {
  if (waitsOn(board, n).length) return false;
  board.out.set(n, (board.out.get(n) ?? 0) + 1);
  boardTurned(board);
  return true;
}
export async function takeTurn(board: PlanBoard, n: number, signal: AbortSignal | undefined, notice: (text: string) => void): Promise<{ go: true; waited: number[] } | { go: false; why: string }> {
  const waited: number[] = [];
  let looked = false, told = false;
  const count = (by: number) => { board.waiting.set(n, (board.waiting.get(n) ?? 0) + by); boardTurned(board); };
  try {
    for (;;) {
      const held = waitsOn(board, n);
      // It waited, and a step it waited for is back but not in the folder: it would start without that work.
      const apart = waited.filter((p) => !held.some((h) => h.n === p) && board.unmerged.has(p));
      if (apart.length) {
        return { go: false, why: `Not sent: step ${n} was waiting for ${stepNames(apart)}, which came back, but with changes that were NOT merged into the folder ` +
          `(${apart.map((p) => board.unmerged.get(p)).join("; ")}), so step ${n} would have started without them. ` +
          `Read ${apart.length > 1 ? "those reports" : "that report"}, get the work into the folder, then dispatch step ${n} again.` };
      }
      if (!held.length) {
        board.out.set(n, (board.out.get(n) ?? 0) + 1);
        boardTurned(board);
        return { go: true, waited };
      }
      if (signal?.aborted) return { go: false, why: `Not sent: the ${w("expedition")} was stopped.` };
      const idle = held.filter((h) => !h.coming);
      if (idle.length && looked) {
        const broke = idle.some((h) => h.state.startsWith("came back"));
        notice(`⏸ Step ${n} isn't sent: it starts after ${stepList(held)}.`);
        return { go: false, why: `Not sent: step ${n} of the plan starts after ${stepList(held)}. ` +
          (broke ? `A step that came back without finishing has to be finished first (dispatch it again, with its step number), or the plan changed (submit_plan). `
            : `Dispatch ${idle.length > 1 ? "those" : "that"} too, each with its step number. `) +
          `Step ${n} can go out in the same turn as the steps it comes after: it waits, and starts by itself when they are back.` };
      }
      if (!looked) {
        looked = true;
        count(1);
        for (const h of held) if (!waited.includes(h.n)) waited.push(h.n);
        // Something isn't out or waiting yet: the rest of this turn's dispatches may still be arriving.
        if (idle.length) { await boardTurns(board, signal, stepSettle()); continue; }
      }
      if (!told) { told = true; notice(`⏸ Step ${n} is ready, and starts by itself once ${stepNames(held.map((h) => h.n))} ${held.length > 1 ? "are" : "is"} back.`); }
      await boardTurns(board, signal);
    }
  } finally {
    if (looked) count(-1);
  }
}
// What a step that waited is given with its brief: the reports of the steps it waited for, since
// its brief was written before they came back.
export const REPORT_HAND_ON = 4000;
export function handOn(board: PlanBoard, waited: number[]): string {
  const got = waited.filter((p) => board.reports.has(p));
  if (!got.length) return "";
  return `\n\n---\n(Added by the ${w("camp")}: this brief was written before ${stepNames(got)} of the plan finished, and it was held until ${got.length > 1 ? "they" : "it"} did. ` +
    `${got.length > 1 ? "Their" : "Its"} changes are in the folder now. What ${got.length > 1 ? "they" : "it"} reported, to build on:)\n\n` +
    got.map((p) => `### Step ${p} (${board.reports.get(p)!.who})\n${board.reports.get(p)!.text}`).join("\n\n");
}
export const shortened = (text: string, keep: number) => (text.length > keep
  ? text.slice(0, Math.floor(keep * 0.7)).trimEnd() + `\n[… ${text.length - keep} characters left out …]\n` + text.slice(-(keep - Math.floor(keep * 0.7))).trimStart() : text);
