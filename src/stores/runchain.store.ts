// Which earlier runs a run carries on, kept on disk so the records a run left to be carried on (its
// crew's saved transcripts, runstore.store.ts, and their journal runs, oplog.service.ts) stay within
// reach through any number of pick-ups, not just the first.
//
// Those records are found by a run that replies to the run that left them. A run that picks one up
// and breaks off in its turn before it sends that work again (a plan card waiting, a step waiting
// for another) has taken nothing over, so the records still carry the first run's id; the run that
// replies to it next looks here for the runs it was carrying, and searches those too, nearest first.
// The plan's board (planboard.store.ts) needs none of this: the picking-up run writes it down again
// as its own at once.
//
// One file per conversation: camp/runs/<thread>_carried-on.json, the runs of it that may still be
// carried on, each with the runs it carries. A run that replies to another is written in when it
// starts. One that ends on its own terms (done, out of turns…) is taken out with every run it
// carried: nothing of them is continued after it. One that broke off (it failed, or the outpost
// closed under it) stays. So does one you stopped, written in if it wasn't, and marked: that mark
// is how a reply knows the run it follows was stopped by you, and so is Resume's alone to carry on
// (kept.service.ts has the rule). The mark is made when Stop is pressed, while the run is still
// winding down, so it is there whatever becomes of the outpost before the run closes. A run still going in this process is never carried
// through: its own records are its own, and what it carries is still its to pick up. The name starts
// with the conversation's id, so the file moves and is cleared away with the conversation's
// transcripts (handover.service.ts, cleanup.service.ts) and one nobody came back for is removed with
// them (pruneRuns); no crew member's id has a dash in it, so it is never taken for a transcript. With
// no file (none written yet, or a run that broke off before this was kept), a run picks up from the
// run it replies to and no other, as it always did.

import { rmSync } from "node:fs";
import { mustHaveRead, readJsonOr, writeJsonAtomic } from "../utils/atomic.js";
import { emit } from "../services/run/events.service.js";
import { RUNS_DIR } from "./runstore.store.js";
import { setCarriedOn } from "./threads.store.js";

// stopped: you stopped it, and what it left is kept for Resume.
// then: the runs that came after a run you stopped without being a message of yours and without
// taking it up (a job's or a trigger's turn, a goal's round, someone stepping in, the outpost
// picking one of those up): a message of yours that replies to one of them comes after the stopped
// run just as a reply to it does (stoppedBefore).
type Carried = { carries: string[]; at: number; stopped?: true; then?: string[] };
type SavedChain = { v: 1; runs: Record<string, Carried> };

const MOST_RUNS = 50; // a conversation's runs kept here, newest first: past that, an old break nobody came back for is let go
// (A run you stopped is counted apart, up to as many again: a mark dropped for room would make what
// it left look like a break, for any message to pick up.)
const MOST_CARRIED = 50; // and how far back one run carries

const live = new Set<string>(); // runs going in this process that are written here
const pathOf = (thread: string) => `${RUNS_DIR}/${`${thread}_carried-on`.replace(/[^\w.-]+/g, "_").slice(0, 140)}.json`;
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
// (One that can't be opened says nothing, and write leaves it as it is.)
function read(thread: string): Record<string, Carried> {
  const saved = readJsonOr(pathOf(thread), null) as SavedChain | null;
  if (!saved || saved.v !== 1 || !saved.runs || typeof saved.runs !== "object") return {};
  return Object.fromEntries(Object.entries(saved.runs).filter(([, c]) => !!c && ids(c.carries) && typeof c.at === "number")
    .map(([run, c]) => [run, { carries: c.carries, at: c.at, ...(c.stopped === true ? { stopped: true as const, ...(ids(c.then) && c.then.length ? { then: c.then } : {}) } : {}) }]));
}
function write(thread: string, runs: Record<string, Carried>) {
  const newest = Object.entries(runs).sort((a, b) => b[1].at - a[1].at);
  const kept = [...newest.filter(([, c]) => c.stopped).slice(0, MOST_RUNS), ...newest.filter(([, c]) => !c.stopped).slice(0, MOST_RUNS)];
  mustHaveRead(pathOf(thread));
  if (!kept.length) { rmSync(pathOf(thread), { force: true }); return; }
  writeJsonAtomic(pathOf(thread), { v: 1, runs: Object.fromEntries(kept) } satisfies SavedChain);
}

// The runs whose left records a run that replies to `replyTo` may pick up, nearest first: that run,
// then the runs it was carrying when it broke off (none while it is still going here).
export function pickUpFrom(thread: string, replyTo: string): string[] {
  const carried = live.has(replyTo) ? [] : read(thread)[replyTo]?.carries ?? [];
  return [...new Set([replyTo, ...carried])].slice(0, MOST_CARRIED);
}

// A run in a conversation starts, replying to `replyTo`: what it may pick up from, written down as
// what it carries, for the run that replies to it if it breaks off too. Never a reason for the run
// to fail: without the file it picks up from `replyTo` alone.
// clean: it picks nothing up (it follows a run you stopped, and isn't its Resume): it carries none.
// This file forgets a run once one that carried it ends well, so that each was carried on is also
// written on the run's own turn, which stays: Resume is refused on it from then on (send.service.ts),
// and its card is told, so it stops offering it.
export function carryOn(thread: string, run: string, replyTo: string, clean = false): string[] {
  const carries = clean ? [] : pickUpFrom(thread, replyTo);
  try {
    write(thread, { ...after(read(thread), run, replyTo, carries), [run]: { carries, at: Date.now() } });
    live.add(run);
  } catch { /* picked up from the run it replies to, as before */ }
  for (const id of carries) {
    try { if (setCarriedOn(id, run)) emit({ type: "carried_on", id, by: run, expeditionId: id }); }
    catch { /* it can be resumed again, as before this was kept */ }
  }
  return carries;
}

// A run starts as a reply to `replyTo` without taking a stopped run up: each run you stopped that
// `replyTo` is, or that `replyTo` came after in this way, has this run after it too.
const MOST_AFTER = 50; // how many are kept for one stopped run, the latest: a reply goes to the latest turn
function after(runs: Record<string, Carried>, run: string, replyTo: string, carries: string[]): Record<string, Carried> {
  for (const [id, c] of Object.entries(runs)) {
    if (!c.stopped || carries.includes(id) || !(id === replyTo || c.then?.includes(replyTo))) continue;
    runs[id] = { ...c, then: [...new Set([...(c.then ?? []), run])].slice(-MOST_AFTER) };
  }
  return runs;
}
// The same for a run that isn't written in here: someone stepping in for a turn, who carries nothing.
export function followed(thread: string, run: string, replyTo: string) {
  try { write(thread, after(read(thread), run, replyTo, [])); } catch { /* a reply to it then lets nothing go: the stopped run waits for Resume */ }
}
// The runs you stopped that `replyTo` came after without being a message of yours: a message of
// yours that replies to it is a new message after them (kept.service.ts, replyingTo).
export const stoppedBefore = (thread: string, replyTo: string): string[] =>
  Object.entries(read(thread)).filter(([, c]) => c.stopped && c.then?.includes(replyTo)).map(([run]) => run);

// The run is over, and what it left is: nothing (it ended on its own terms), so it goes, with the
// runs it carried (but for one still going here, which may yet break off); or what whoever replies
// picks up ("broke-off"), so it stays; or what only Resume picks up ("stopped"), so it stays, marked
// (and is written in now if it replied to nothing, so there is a mark to find). Says which runs
// went, so what they left can go too (kept.service.ts).
export function closeCarried(thread: string, run: string, left: false | "broke-off" | "stopped"): string[] {
  const mine = live.delete(run);
  try {
    if (left === "stopped") { markStopped(thread, run); return []; }
    if (left) return [];
    const runs = read(thread);
    // (One that replied to nothing is here only if Stop marked it, just as it finished: the mark goes too.)
    if (!mine && !runs[run]) return [];
    const gone = [run, ...(runs[run]?.carries ?? [])].filter((r) => !live.has(r));
    for (const r of gone) delete runs[r];
    write(thread, runs);
    return gone;
  } catch { return []; /* pruned later */ }
}

// You stopped this run: marked, and written in if it replied to nothing. Done when Stop is pressed
// (kept.service.ts, youStopped), while the run is still winding down, and again when it closes: so
// the mark is on disk whatever becomes of the outpost in between, and a message that arrives
// meanwhile finds it. Never a reason for anything to fail.
// going: Stop was pressed on it just now, so it is still going here. A run that replied to nothing
// was never written in as going (carryOn), and is from here: letting go of what it left
// (forgetCarried) leaves it out until it has closed, mark and all, as it does a run that replied.
export function markStopped(thread: string, run: string, going = false) {
  if (going) live.add(run);
  try {
    const runs = read(thread);
    write(thread, { ...runs, [run]: { carries: runs[run]?.carries ?? [], at: Date.now(), stopped: true, ...(runs[run]?.then ? { then: runs[run].then } : {}) } });
  } catch { /* it reads as a run that broke off */ }
}

// Whether this run was stopped by you, with what it left (or is still leaving) kept for Resume.
export const stoppedByYou = (thread: string, run: string): boolean => read(thread)[run]?.stopped === true;
// Whether the run is here at all. When it isn't (it replied to nothing and wasn't stopped, it ended on
// its own terms, or the file was swept a week on), the chain can't say whether you stopped it.
export const onRecord = (thread: string, run: string): boolean => !!read(thread)[run];

// What a run left is let go of: it, and the runs it carried, are no longer anyone's to carry on.
// Says which runs those were, so their transcripts, journals and board can go too (kept.service.ts).
export function forgetCarried(thread: string, run: string): string[] {
  const runs = read(thread);
  const gone = [run, ...(runs[run]?.carries ?? [])].filter((r) => !live.has(r));
  try {
    for (const r of gone) delete runs[r];
    write(thread, runs);
  } catch { /* pruned later */ }
  return gone;
}
