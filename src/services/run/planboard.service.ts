// The board of a plan that stands: where each of its steps is. A step dispatched before the steps
// it comes after are back waits its turn (takeTurn), and is then given their reports (handOn).
import { w } from "../crew/words.service.js";
import type { CheckRan } from "../../stores/threads.store.js";
import type { PlanStepLine } from "./plans.service.js";

// Where the work of a step that came back is, for one linked folder it worked in.
//   folder:  in the folder itself: made there, or merged back from the step's own worktree.
//            commit: the folder's commit that holds it, where the camp committed it (a project the
//            outpost started). tip: the work as a commit of its own, when it came from a worktree.
//   branch:  kept on its own branch, and not in the folder (tip: that work as a commit; base: what
//            its worktree was cut from). why: why.
//   nothing: it had a worktree there and changed nothing.
//   lost:    the folder doesn't have it any more: it was kept on a branch that is gone now, or it
//            was a commit of the folder's that the folder's branch no longer has. why says which.
//   landing: it was being brought into the folder when this was written (the outpost went down there).
export type Place = { link: string; at: "folder" | "branch" | "nothing" | "lost" | "landing"; branch?: string; tip?: string; base?: string; commit?: string; why?: string };
// How a step came back. status: how its crew member ended (agent.service.ts). places: where its
// work is. checks: how each folder's checks ended after it (verify.service.ts); an empty list for a
// folder it changed where none ran. unknown: where its
// work is isn't on record (a board saved before this was kept), and what a look in git found.
// looked: what a look in git found that changes nothing, said with it.
export type StepWork = { status: string; places: Place[]; checks?: Record<string, CheckRan[]>; unknown?: string; looked?: string };

// The plan that stands for a run, and where each of its steps is: how many quests are out for it
// now, whether it is finished, and how the last one that didn't finish ended. This is what makes
// a step's "(after 1, 2)" hold, without the Quartermaster having to be there for it: a dispatch
// for a step whose earlier steps are out (or are themselves waiting) waits, and starts by itself
// the moment they are back done (takeTurn). So every step that can be briefed goes out in one
// turn, and none of them waits for a model to read a report and send the next.
// done: the steps that are finished: back done, their checks not failing, and their work in the
// folder (or nothing to bring in). A step that came back any other way is in ended, with why.
// waiting: dispatches for a step that are waiting for the steps it comes after.
// work: how each step that came back left things: where its work is, and how its checks ended.
// reports: what each step that came back reported, shortened: a step that waited for it gets it with its brief.
// turned: whoever is waiting for the board to change.
// before: steps that came back before this run picked the plan up (after a restart, a crash), and
// that haven't been asked for since: the first dispatch for one is answered with its record
// instead of being sent (finishedBefore).
// anyway: steps refused once because a step they come after has checks that still fail, with its
// work in the folder: asked for again, they go, and their brief says what failed (takeTurn).
export type PlanBoard = { steps: PlanStepLine[]; out: Map<number, number>; done: Set<number>; ended: Map<number, string>;
  waiting: Map<number, number>; work: Map<number, StepWork>; reports: Map<number, { who: string; text: string }>; turned: Set<() => void>;
  before?: Set<number>; anyway?: Set<number> };
export const emptyBoard = (steps: PlanStepLine[]): PlanBoard => ({ steps, out: new Map(), done: new Set(), ended: new Map(), waiting: new Map(), work: new Map(), reports: new Map(), turned: new Set() });

// ---------- How a step came back ----------
const inLink = (l: string) => `links/${l}`;
const list = (parts: string[]) => (parts.length > 2 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join(" and "));
const short = (commit?: string) => (commit ? commit.slice(0, 10) : "");
// The checks that still fail after a step's work, by linked folder.
export const failing = (work: StepWork | undefined): { link: string; command: string }[] =>
  Object.entries(work?.checks ?? {}).flatMap(([link, ran]) => ran.filter((c) => c.mark === "✗").map((c) => ({ link, command: c.command })));
// Its work that isn't in the folder: kept on a branch, gone, or not known to have got there.
export const apart = (work: StepWork | undefined): Place[] => (work?.places ?? []).filter((p) => p.at === "branch" || p.at === "lost" || p.at === "landing");
// Where a step's work is, in words. "" when it worked in no linked folder.
export function whereSaid(work: StepWork | undefined): string {
  if (!work) return "";
  const said = work.places.map((p) =>
    p.at === "folder" ? `what it changed in ${inLink(p.link)} is in the folder${p.commit ? ` (committed there as ${short(p.commit)})` : ""}`
    : p.at === "nothing" ? `it changed nothing in ${inLink(p.link)}`
    : p.at === "branch" ? `what it changed in ${inLink(p.link)} is NOT in the folder: it is kept on the branch ${p.branch}${p.tip ? ` (${short(p.tip)})` : ""} of that repository${p.why ? ` (${p.why})` : ""}`
    : p.at === "lost" ? `what it changed in ${inLink(p.link)} is NOT in the folder${p.branch ? `, and the branch that kept it (${p.branch}) is gone` : ""}${p.why ? ` (${p.why})` : ""}`
    : `what it changed in ${inLink(p.link)} was being brought into the folder when the ${w("camp")} went down, and whether it is there isn't known${p.branch ? ` (its branch was ${p.branch})` : ""}`);
  return [...said, ...(work.unknown ? [work.unknown] : []), ...(work.looked ? [work.looked] : [])].join("; ");
}
// How a step's checks ended, in a line. "" when none ran.
export function checksSaid(work: StepWork | undefined): string {
  const ran = Object.entries(work?.checks ?? {}).flatMap(([link, cs]) => !cs.length ? [`none ran in ${inLink(link)} (nothing there checks what it changed)`] : cs.map((c) => `${c.mark} ${c.command}${c.mark === "✗" ? " (FAILED)" : c.mark === "⚠" ? " (failing, as before its work)" : c.mark === "⊘" ? " (not run, so not known)" : ""} in ${inLink(link)}`));
  return ran.join("; ");
}
// Why a step that came back isn't finished, or undefined when it is: its crew member didn't finish,
// its work isn't in the folder (or isn't known to be), or a check still fails after the fixes allowed.
export function notFinished(work: StepWork | undefined): string | undefined {
  if (!work) return undefined;
  const where = whereSaid(work);
  if (work.status !== "done") return `${work.status.replace(/_/g, " ")}${where ? ` (${where})` : ""}`;
  if (apart(work).length || work.unknown) return where;
  const fails = failing(work);
  if (fails.length) return `its checks still fail (${fails.map((f) => `✗ ${f.command} in ${inLink(f.link)}`).join(", ")})${where ? `; ${where}` : ""}`;
  return undefined;
}
// What a plan has open that isn't work still to send: the steps that came back and aren't finished
// (back), and the steps that never started because they come after one of those, or after a step
// held for that reason (held, each with the steps it waits on that are in either list).
export function leftOpen(board: Pick<PlanBoard, "steps" | "done" | "out" | "ended" | "work">): { back: PlanStepLine[]; held: { step: PlanStepLine; after: number[] }[] } {
  const back = board.steps.filter((s) => !board.done.has(s.n) && !board.out.get(s.n) && board.ended.has(s.n) && board.work.has(s.n));
  const open = new Set(back.map((s) => s.n));
  const held: { step: PlanStepLine; after: number[] }[] = [];
  for (let grew = back.length > 0; grew;) {
    grew = false;
    for (const s of board.steps) {
      if (open.has(s.n) || board.done.has(s.n) || board.ended.has(s.n) || board.out.get(s.n)) continue;
      const after = (s.after ?? []).filter((p) => open.has(p));
      if (!after.length) continue;
      open.add(s.n); held.push({ step: s, after }); grew = true;
    }
  }
  return { back, held: held.sort((a, b) => a.step.n - b.step.n) };
}
// A step that isn't finished only because a check still fails, with its work in the folder: a step
// that comes after it can be sent anyway, knowing (takeTurn). Work that isn't there can't be built on.
export const failedInPlace = (board: Pick<PlanBoard, "done" | "work">, n: number): boolean => {
  const work = board.work.get(n);
  return !board.done.has(n) && !!work && work.status === "done" && !apart(work).length && !work.unknown && failing(work).length > 0;
};
// A step is back: what it reported, where its work is and how its checks ended go on the board, and
// it is finished or it isn't (notFinished). The last time it came back is the one that counts: a
// fix to a finished step that comes back with a check failing leaves the step unfinished.
export function cameBack(board: PlanBoard, n: number, back: { who: string; text: string; work: StepWork }) {
  board.work.set(n, back.work);
  board.reports.set(n, { who: back.who, text: shortened(back.text, REPORT_HAND_ON) });
  const why = notFinished(back.work);
  if (why) { board.done.delete(n); board.ended.set(n, why); } else { board.done.add(n); board.ended.delete(n); }
  board.anyway?.delete(n);
}
// A folder's checks ran again after later work there (the last to change it has the word): a step
// held only for checks that failed there, every one of which passes now, is finished.
export function checksNow(board: PlanBoard, latest: Map<string, CheckRan[]> | undefined): boolean {
  let changed = false;
  for (const [n, work] of board.work) {
    if (!failedInPlace(board, n)) continue;
    if (!failing(work).every((f) => latest?.get(f.link)?.some((c) => c.command === f.command && c.mark === "✓"))) continue;
    const checks = { ...work.checks };
    for (const link of Object.keys(checks)) if (latest?.has(link)) checks[link] = latest.get(link)!;
    board.work.set(n, { ...work, checks });
    board.done.add(n); board.ended.delete(n);
    changed = true;
  }
  if (changed) boardTurned(board);
  return changed;
}

// A plan as a run that broke off left it (planboard.store.ts), standing again for the run that
// picks it up: the steps that had finished are done, with what they reported and where their work
// was; the ones that came back unfinished are that, with why; and everything else is unsent.
// Nothing was out or waiting when the run that picks it up began.
// A finished step with no record of where its work is (a board saved before that was kept) is not
// taken as in the folder: it stands as not known until git has been asked (stepwork.service.ts).
type Left = { steps: PlanStepLine[]; done: { n: number; who: string; report: string; work?: StepWork }[];
  unfinished?: { n: number; who: string; report: string; why: string; work?: StepWork }[] };
export const WHERE_UNKNOWN = "where its work is was not on record when it finished";
export function boardFrom(left: Left): PlanBoard {
  const on = (n: number) => left.steps.some((s) => s.n === n);
  const board = emptyBoard(left.steps);
  board.before = new Set();
  for (const d of left.done.filter((d) => on(d.n))) {
    const work: StepWork = d.work ?? { status: "done", places: [], unknown: WHERE_UNKNOWN };
    board.work.set(d.n, work);
    board.reports.set(d.n, { who: d.who, text: d.report });
    const why = notFinished(work);
    if (why) board.ended.set(d.n, why); else board.done.add(d.n);
    board.before.add(d.n);
  }
  for (const u of (left.unfinished ?? []).filter((u) => on(u.n) && !board.work.has(u.n))) {
    if (u.work) board.work.set(u.n, u.work);
    board.reports.set(u.n, { who: u.who, text: u.report });
    board.ended.set(u.n, (u.work && notFinished(u.work)) || u.why);
    board.before.add(u.n);
  }
  return board;
}
// What of a board is kept on disk: its steps; the ones that are finished, with what they reported
// and where their work is; and the ones that came back unfinished on their own terms, the same way,
// with why. A step that broke off (stopped, failed) isn't among them: its own transcript, journal
// and worktree are kept for the quest that is sent for it again (kept.service.ts).
const BROKE_OFF = new Set(["stopped", "error"]);
export const boardToKeep = (board: PlanBoard) => {
  const of = (n: number) => ({ n, who: board.reports.get(n)?.who ?? "", report: board.reports.get(n)?.text ?? "", ...(board.work.has(n) ? { work: board.work.get(n)! } : {}) });
  const unfinished = [...board.ended.keys()].filter((n) => !board.done.has(n) && board.work.has(n) && !BROKE_OFF.has(board.work.get(n)!.status)).sort((a, b) => a - b)
    .map((n) => ({ ...of(n), why: board.ended.get(n)! }));
  return { steps: board.steps, done: [...board.done].sort((a, b) => a - b).map(of), ...(unfinished.length ? { unfinished } : {}) };
};
// A dispatch for a step that came back before this run picked the plan up: what it is answered with,
// once, in place of being sent. The Quartermaster's restored transcript may not hold that step's
// report (it came back while other steps of the same turn were still out, so the turn never
// closed), and a step sent again does its work again. Asked for a second time, it goes: there is
// more to do on it. follows: the dispatch says it is a fix to earlier work, so it goes at once.
// A step that came back unfinished is answered the same way, with why and where its work is, so
// whoever leads decides what is left with that in front of them.
export function finishedBefore(board: PlanBoard, n: number, follows: boolean): string | null {
  if (!board.before?.delete(n) || follows) return null;
  const r = board.reports.get(n), work = board.work.get(n);
  const told = r?.text ? `

What it reported then:
${r.text}` : "";
  const checks = checksSaid(work);
  if (board.done.has(n)) {
    const where = whereSaid(work);
    return `Not sent: step ${n} of the plan finished before this ${w("expedition")} was picked up again${r?.who ? ` (${r.who})` : ""}${where ? `, and ${where}` : ""}, ` +
      `so it isn't done a second time. The steps that come after it can go out now.` + (checks ? `
Its checks then: ${checks}.` : "") + told +
      `

Only if something more is needed on step ${n}, dispatch it again and say in the brief what is left: it is sent then.`;
  }
  if (!board.ended.has(n) || !work) return null;
  return `Not sent yet: step ${n} of the plan came back before this ${w("expedition")} was picked up again${r?.who ? ` (${r.who})` : ""}, and it is NOT finished: ${board.ended.get(n)}. ` +
    `It isn't sent again as it was, since what it did then may still be there.` + (checks ? `
Its checks then: ${checks}.` : "") + told +
    `

${toFinish(board, n)} Dispatched again, it is sent.`;
}
// What finishing an unfinished step takes, said to whoever leads.
function toFinish(board: PlanBoard, n: number): string {
  const work = board.work.get(n);
  const away = apart(work);
  if (away.some((p) => p.at === "branch")) {
    return `To finish step ${n}: get that work into the folder (dispatch step ${n} again, with follows: ${n}, to have whoever did it redo it on top of what's there now, or to apply the branch), then the steps after it can go.`;
  }
  if (away.length || work?.unknown) return `To finish step ${n}: have someone look at what the folder holds, then dispatch step ${n} again and say in the brief what is left.`;
  if (failing(work).length) return `To finish step ${n}: dispatch it again with follows: ${n} and say which check to fix; when the checks pass, it is finished.`;
  return `To finish step ${n}: dispatch it again, with its step number, and say in the brief what is left.`;
}
// The steps this one waits for that haven't finished, each with where it stands.
// coming: it is out, or waiting its own turn, so it may yet come back done.
// A step asked for again after it was refused for one whose checks still fail, with its work in
// the folder, no longer waits for that one (anyway): it goes, and is told (standingNote).
type Standing = Pick<PlanBoard, "steps" | "out" | "done" | "ended"> & { waiting?: PlanBoard["waiting"]; work?: PlanBoard["work"]; anyway?: PlanBoard["anyway"] };
export function waitsOn(board: Standing | undefined, n: number): { n: number; state: string; coming: boolean }[] {
  const step = board?.steps.find((s) => s.n === n);
  if (!board || !step?.after) return [];
  const past = (p: number) => !!board.anyway?.has(n) && !!board.work && failedInPlace({ done: board.done, work: board.work }, p);
  return step.after.filter((p) => board.out.get(p) || (!board.done.has(p) && !past(p))).map((p) => ({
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
// comes after are back finished. go: it is out from this moment (counted on the board in the same
// breath, so a step waiting for it never sees it as neither out nor waiting), and waited names the
// steps it waited for. Otherwise why it doesn't go: a step it waits for came back unfinished (its
// crew member didn't finish, its work isn't in the folder, a check still fails) or was never sent;
// or the run was stopped. Held only for steps whose checks still fail with their work in the
// folder, it can be sent anyway: asked for again it goes, and its brief says what failed.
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
      if (!held.length) {
        board.out.set(n, (board.out.get(n) ?? 0) + 1);
        boardTurned(board);
        return { go: true, waited };
      }
      if (signal?.aborted) return { go: false, why: `Not sent: the ${w("expedition")} was stopped.` };
      const idle = held.filter((h) => !h.coming);
      if (idle.length && looked) {
        const broke = idle.filter((h) => h.state.startsWith("came back"));
        notice(`Step ${n} isn't sent: it starts after ${stepList(held)}.`);
        // Every step in its way is back with its work in the folder and a check failing: it can be sent knowing that.
        const anyway = held.length === broke.length && broke.every((h) => failedInPlace(board, h.n));
        if (anyway) (board.anyway ??= new Set()).add(n);
        return { go: false, why: `Not sent: step ${n} of the plan starts after ${stepList(held)}. ` +
          (broke.length ? `A step that came back without finishing has to be finished first, or the plan changed (submit_plan). ${broke.map((h) => toFinish(board, h.n)).join(" ")} `
            : `Dispatch ${idle.length > 1 ? "those" : "that"} too, each with its step number. `) +
          (anyway ? `Or, if step ${n} should go ahead on that work as it is (the failure isn't that step's doing, say), dispatch step ${n} again: it is sent then, and its brief is told which checks fail. `
            : "") +
          `Step ${n} can go out in the same turn as the steps it comes after: it waits, and starts by itself when they are back finished.` };
      }
      if (!looked) {
        looked = true;
        count(1);
        for (const h of held) if (!waited.includes(h.n)) waited.push(h.n);
        // Something isn't out or waiting yet: the rest of this turn's dispatches may still be arriving.
        if (idle.length) { await boardTurns(board, signal, stepSettle()); continue; }
      }
      if (!told) { told = true; notice(`Step ${n} is ready, and starts by itself once ${stepNames(held.map((h) => h.n))} ${held.length > 1 ? "are" : "is"} back.`); }
      await boardTurns(board, signal);
    }
  } finally {
    if (looked) count(-1);
  }
}
// What a step that waited is given with its brief: the reports of the steps it waited for, since
// its brief was written before they came back, each with where its work is and how its checks ended.
export const REPORT_HAND_ON = 4000;
const handed = (board: PlanBoard, p: number) => {
  const r = board.reports.get(p)!, work = board.work.get(p);
  const where = whereSaid(work), checks = checksSaid(work);
  return `### Step ${p} (${r.who})\n` + (where || checks ? `(${[where && `Where its work is: ${where}`, checks && `Its checks: ${checks}`].filter(Boolean).join(". ")}.)\n` : "") + r.text;
};
export function handOn(board: PlanBoard, waited: number[]): string {
  const got = waited.filter((p) => board.done.has(p) && board.reports.has(p));
  if (!got.length) return "";
  return `\n\n---\n(Added by the ${w("camp")}: this brief was written before ${stepNames(got)} of the plan finished, and it was held until ${got.length > 1 ? "they" : "it"} did. ` +
    `What ${got.length > 1 ? "they" : "it"} reported, to build on, with where ${got.length > 1 ? "each one's" : "its"} work is:)\n\n` +
    got.map((p) => handed(board, p)).join("\n\n");
}
// What anyone sent is told about the plan's steps that came back unfinished and left something
// behind: a check that still fails with the work in the folder (their own checks may fail for it),
// and work that isn't in the folder at all. n: the step being sent (not told about itself).
// A step this one comes after is given with its report: this one was sent anyway, to build on it.
export function standingNote(board: PlanBoard | undefined, n?: number): string {
  if (!board) return "";
  const after = new Set(board.steps.find((s) => s.n === n)?.after ?? []);
  const lines: string[] = [];
  for (const p of [...board.work.keys()].sort((a, b) => a - b)) {
    if (p === n || board.done.has(p) || board.out.get(p)) continue;
    const work = board.work.get(p)!;
    const fails = failing(work), away = apart(work);
    if (!fails.length && !away.length && !work.unknown) continue;
    const who = board.reports.get(p)?.who;
    lines.push(`- Step ${p}${who ? ` (${who})` : ""} is NOT finished: ${board.ended.get(p) ?? notFinished(work)}.` +
      (fails.length && !away.length ? ` A check you run in ${list([...new Set(fails.map((f) => inLink(f.link)))])} may fail because of that work and not yours: if one does, say which in your report rather than passing it off, and fix it only if your brief asks for that.` : "") +
      (away.length ? ` Don't rely on that work being in the folder: look before you build on it.` : "") +
      (after.has(p) && board.reports.get(p)?.text ? `\n  What it reported:\n${board.reports.get(p)!.text.split("\n").map((l) => `  ${l}`).join("\n")}` : ""));
  }
  if (!lines.length) return "";
  return `\n\n---\n(Added by the ${w("camp")}: not everything the plan did before this is finished.)\n${lines.join("\n")}`;
}
export const shortened = (text: string, keep: number) => (text.length > keep
  ? text.slice(0, Math.floor(keep * 0.7)).trimEnd() + `\n[… ${text.length - keep} characters left out …]\n` + text.slice(-(keep - Math.floor(keep * 0.7))).trimStart() : text);
