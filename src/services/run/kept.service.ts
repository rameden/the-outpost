// What a run leaves when it is over, and who may take it up: the one rule.
//
// A run can be carried on from three records: each crew member's saved transcript
// (runstore.store.ts), the journal of what their tools changed (oplog.service.ts), and the plan's
// board (planboard.store.ts), with the chain of runs it was itself carrying (runchain.store.ts).
//   - It ended on its own terms (done, out of turns, over budget, something for you…): nothing of
//     it is continued, and they go.
//   - It broke off (it failed, or the outpost closed under it): they stay, and whatever replies to
//     it picks them up: a message of yours, Resume, or the outpost by itself after the restart.
//   - You stopped it: they stay, for Resume alone, which carries on from where it was. The outpost
//     never picks a stopped run up by itself (queuefile.store.ts, planRestore), and a new message
//     in its conversation starts clean and lets them go, so Stop still means "leave this".
// Left alone, what a stopped run kept goes after a week: its transcripts, board and chain with the
// runs folder's own sweep (pruneRuns), its journal with pruneJournals.

import { campClosing, endRunsOf } from "./oplog.service.js";
import { closeBoard, forgetBoard } from "../../stores/planboard.store.js";
import { closeCarried, forgetCarried, stoppedByYou } from "../../stores/runchain.store.js";
import { forgetRuns } from "../../stores/runstore.store.js";

// false: nothing is kept. "broke-off": kept for whatever replies. "stopped": kept for Resume.
export type Left = false | "broke-off" | "stopped";

// What a run that came back leaves, by how it ended. "stopped" is how a run ends when its signal
// was aborted: by you, or by the outpost closing under it, which is a break and not your doing.
export const leftBy = (status: string): Left => (status !== "stopped" ? false : campClosing() ? "broke-off" : "stopped");
// And one that never came back (it threw part-way).
export const LEFT_BY_FAILURE: Left = "broke-off";

// A run of a conversation is over: its board and its place in the chain go or stay by what it left.
// (Each crew member's transcript and journal are closed where their run ends: agent.service.ts.)
export function closeRun(thread: string, run: string, left: Left) {
  closeBoard(thread, run, !!left);
  closeCarried(thread, run, left);
}

// A run starts as a reply to `replyTo`. What it takes up of what that run left:
//   picksUp: its records are this run's to carry on (anything a run that broke off left; what a run
//     you stopped left only when this is its Resume).
//   resumed: this is the Resume of a run you stopped, so a plan you had approved still is.
// A new message after a run you stopped is neither: it starts clean, and what the stopped run kept
// is let go of here. aside: someone stepping in for one turn, who takes nothing up and lets nothing
// go (the run can still be resumed after).
export function replyingTo(thread: string, replyTo: string, o: { resume?: boolean; aside?: boolean } = {}): { picksUp: boolean; resumed: boolean } {
  if (!stoppedByYou(thread, replyTo)) return { picksUp: true, resumed: false };
  if (o.resume) return { picksUp: true, resumed: true };
  if (!o.aside) letGoOf(thread, replyTo);
  return { picksUp: false, resumed: false };
}

// What a run left is nobody's to carry on any more: its place in the chain, and of that run and
// each one it was carrying, the board, the transcripts and the journal's open runs.
export function letGoOf(thread: string, run: string) {
  const runs = forgetCarried(thread, run);
  forgetBoard(thread, runs);
  forgetRuns(thread, runs);
  endRunsOf(thread, runs);
}
