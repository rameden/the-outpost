// What a run leaves when it is over, and who may take it up: the one rule.
//
// A run can be carried on from three records: each crew member's saved transcript
// (runstore.store.ts), the journal of what their tools changed (oplog.service.ts), and the plan's
// board (planboard.store.ts), with the chain of runs it was itself carrying (runchain.store.ts).
//   - It ended on its own terms (done, out of turns, over budget, something for you…): nothing of
//     it is continued, and they go.
//   - It broke off (it failed, or the outpost closed under it): they stay, and whatever replies to
//     it picks them up: a message of yours, Resume, or the outpost by itself after the restart.
//   - A card of it lapsed: nobody answered it in a day (ask.service.ts, CARD_LIMIT_MS), and the run
//     ended there, waiting on you. It is kept as a break is, for whatever replies: Resume, or a
//     message of yours, carries on from where it was, and nothing it finished is done again. It
//     ended while the outpost was up, so it isn't among what a restart picks up by itself (that
//     would only put the card up again).
//   - You stopped it: they stay, for Resume alone, which carries on from where it was. The outpost
//     never picks a stopped run up by itself (queuefile.store.ts, planRestore), and a new message
//     of yours that comes after it in its conversation starts clean and lets them go, so Stop still
//     means "leave this".
//     Nothing else lets them go: a trigger, a job's next run in the conversation or a goal's round
//     (in a plain chat too) starts clean and leaves them for Resume, as an aside does. Leaving them
//     means working beside them: such a run's crew overtakes nothing in the journal (oplog.service.ts,
//     openRuns) and keeps a transcript of its own (runstore.store.ts), so Resume after it still has
//     what the stopped run did. The same holds for what a run that broke off left.
//     A message of yours comes after a stopped run when it replies to it, or to a turn that followed
//     it without being yours (the chain keeps which: runchain.store.ts, `then`). So with a job's
//     turn between your Stop and your next message, that message lets the stopped run go all the
//     same, and Resume on the older turn then starts over. One that replies to a turn from before
//     the stopped run doesn't come after it, and leaves it for Resume.
//     That it was you is said when Stop is pressed (youStopped), not worked out when the run
//     closes; a run that ends stopped with nobody having stopped it (an ACP runner that cancelled
//     by itself, a quest whose CLI crashed) is a break.
// Left alone, what a stopped run kept goes once its journal has sat untouched for the keeping time
// (a week on the outpost's clock: pruneJournals), and its transcripts, board and chain then go with
// the runs folder's own sweep (pruneRuns).

import { endRunsOf, stopRunsOf, stoppedInJournal } from "./oplog.service.js";
import { runSignal } from "./context.service.js";
import { closeBoard, forgetBoard } from "../../stores/planboard.store.js";
import { closeCarried, forgetCarried, markStopped, onRecord, stoppedBefore, stoppedByYou } from "../../stores/runchain.store.js";
import { forgetRuns } from "../../stores/runstore.store.js";

// false: nothing is kept. "broke-off": kept for whatever replies. "stopped": kept for Resume.
export type Left = false | "broke-off" | "stopped";

// That it was you who stopped a run is said when Stop is pressed, not worked out when the run
// closes: the run takes a moment to wind down (longer with a command to kill or a CLI to end), and
// the outpost can close, or be killed, in that moment.
//   - The run's signal is remembered as stopped by you, so a closing that follows doesn't make it a break.
//   - Its conversation's chain is marked there and then (runchain.store.ts), so the mark is on disk
//     if the outpost is killed before the run closes, and a message that arrives while it winds
//     down starts clean instead of picking up what has already closed. The run is still going, and
//     is marked as that: what it leaves is let go of once it has closed (letGoOf), whether or not
//     it had replied to anything.
// A quest a CLI's run sent has a signal of its own, made of the run's and its call's
// (context.service.ts, stopsWithCall): it is read here as the run's, on which all of this is said.
const yours = new WeakSet<AbortSignal>();
export function youStopped(signal: AbortSignal, thread?: string, run?: string) {
  yours.add(runSignal(signal));
  if (thread && run) markStopped(thread, run, true);
}
// A card of the run lapsed, and the queue is ending the run for it (queue.service.ts): said on the
// run's signal before it's aborted, so the run's other cards come down as lapsed too and what it
// leaves is a break's, whoever closes it.
const lapsed = new WeakSet<AbortSignal>();
export const cardLapsed = (signal: AbortSignal) => { lapsed.add(runSignal(signal)); };
export const lapsedRun = (signal?: AbortSignal) => !!signal && lapsed.has(runSignal(signal));

// The outpost went down before a run you had stopped got to close (the queue's file says which:
// queuefile.store.ts, `stopped`). At the next start what it left is marked as a stopped run's is
// when it closes: in the chain, and in its journals, which then go after the keeping time.
export function stoppedBeforeItClosed(thread: string, run: string) {
  markStopped(thread, run);
  stopRunsOf(thread, [run]);
}

// What a run that came back leaves, by how it ended. "stopped" is how a run ends when its signal
// was aborted, or when its runner said so by itself. It is one you stopped only when that was said
// of its signal (youStopped: the page's Stop, the terminal's Ctrl+C, a headless run's). Anything
// else is a break and not your doing: a card of it lapsing, the outpost closing under it, an ACP
// runner that answered "cancelled", a quest whose CLI crashed or finished without it, a signal
// something else aborted. A break is the answer that loses nothing: any reply may carry it on,
// where a stopped run's records are deleted by the next message.
// signal: the run's own; or a quest's that a CLI's run sent, which is read as that run's.
export function leftBy(status: string, signal?: AbortSignal): Left {
  if (status !== "stopped") return false;
  return signal && yours.has(runSignal(signal)) ? "stopped" : "broke-off";
}
// And one that never came back (it threw part-way).
export const LEFT_BY_FAILURE: Left = "broke-off";

// A run of a conversation is over: its board and its place in the chain go or stay by what it left.
// (Each crew member's transcript and journal are closed where their run ends: agent.service.ts.)
// One that ends on its own terms takes with it what the runs it carried left (it took them up).
// One you stopped that a message of yours has let go of while it wound down (letGoOf) goes now.
export function closeRun(thread: string, run: string, left: Left) {
  closeBoard(thread, run, !!left);
  const gone = closeCarried(thread, run, left);
  if (!left) forgetBoard(thread, gone);
  if (letGoWhenClosed.delete(`${thread}\n${run}`) && left) letGoOf(thread, run);
}

// A run starts as a reply to `replyTo`. What it takes up of what that run left:
//   picksUp: its records are this run's to carry on (anything a run that broke off left; what a run
//     you stopped left only when this is its Resume).
//   resumed: this is the Resume of a run you stopped, so a plan you had approved still is.
// A new message after a run you stopped is neither: it starts clean, and what the stopped run kept
// is let go of here. aside: someone stepping in for one turn, who takes nothing up and lets nothing
// go (the run can still be resumed after). by: what started this run when it wasn't you typing
// ("trigger:<name>", "job:<name>", "goal"): it starts clean too, and lets nothing go either.
// A new message of yours also comes after the runs you stopped that `replyTo` followed without
// being yours (stoppedBefore): they are let go of as well, whatever `replyTo` itself left.
export function replyingTo(thread: string, replyTo: string, o: { resume?: boolean; aside?: boolean; by?: string } = {}): { picksUp: boolean; resumed: boolean } {
  const message = !o.resume && !o.aside && !o.by; // a new message of yours
  if (message) for (const run of stoppedBefore(thread, replyTo)) letGoOf(thread, run);
  if (!stoppedHere(thread, replyTo)) return { picksUp: true, resumed: false };
  if (o.resume) return { picksUp: true, resumed: true };
  if (message) letGoOf(thread, replyTo);
  // (Known stopped from its journal alone: back on the chain, which is where what follows it is kept.)
  else if (!onRecord(thread, replyTo)) markStopped(thread, replyTo);
  return { picksUp: false, resumed: false };
}
// The chain says whether you stopped a run; with the run not on it (swept a week on while an aside
// kept a journal fresh, say), a journal that still has it stopped and open says so.
const stoppedHere = (thread: string, run: string) =>
  stoppedByYou(thread, run) || (!onRecord(thread, run) && stoppedInJournal(thread, run));

// What a run left is nobody's to carry on any more: its place in the chain, and of that run and
// each one it was carrying, the board, the transcripts and the journal's open runs. A run still
// winding down here (you pressed Stop, and a message came before it had closed) keeps its own
// until it has: what it leaves then goes as it closes (closeRun).
const letGoWhenClosed = new Set<string>();
export function letGoOf(thread: string, run: string) {
  const runs = forgetCarried(thread, run);
  if (!runs.includes(run)) letGoWhenClosed.add(`${thread}\n${run}`);
  forgetBoard(thread, runs);
  forgetRuns(thread, runs);
  endRunsOf(thread, runs);
}
