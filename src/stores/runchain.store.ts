// Which earlier runs a run carries on, kept on disk so the records a broken-off run left (its crew's
// saved transcripts, runstore.store.ts, and their journal runs, oplog.service.ts) stay within reach
// through any number of pick-ups, not just the first.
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
// starts. One that ends on its own terms (done, stopped, out of turns…) is taken out with every run
// it carried: nothing of them is continued after it. One that broke off (it failed, or the outpost
// closed under it) stays. A run still going in this process is never carried through: its own
// records are its own, and what it carries is still its to pick up. The name starts with the
// conversation's id, so the file moves and is cleared away with the conversation's transcripts
// (handover.service.ts, cleanup.service.ts) and one nobody came back for is removed with them
// (pruneRuns); no crew member's id has a dash in it, so it is never taken for a transcript. With no
// file (none written yet, or a run that broke off before this was kept), a run picks up from the run
// it replies to and no other, as it always did.

import { rmSync } from "node:fs";
import { readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import { RUNS_DIR } from "./runstore.store.js";

type Carried = { carries: string[]; at: number };
type SavedChain = { v: 1; runs: Record<string, Carried> };

const MOST_RUNS = 50; // a conversation's runs kept here, newest first: past that, an old break nobody came back for is let go
const MOST_CARRIED = 50; // and how far back one run carries

const live = new Set<string>(); // runs going in this process that are written here
const pathOf = (thread: string) => `${RUNS_DIR}/${`${thread}_carried-on`.replace(/[^\w.-]+/g, "_").slice(0, 140)}.json`;
const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
function read(thread: string): Record<string, Carried> {
  const saved = readJsonFile<SavedChain | null>(pathOf(thread), null) as SavedChain | null;
  if (!saved || saved.v !== 1 || !saved.runs || typeof saved.runs !== "object") return {};
  return Object.fromEntries(Object.entries(saved.runs).filter(([, c]) => !!c && ids(c.carries) && typeof c.at === "number"));
}
function write(thread: string, runs: Record<string, Carried>) {
  const kept = Object.entries(runs).sort((a, b) => b[1].at - a[1].at).slice(0, MOST_RUNS);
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
export function carryOn(thread: string, run: string, replyTo: string): string[] {
  const carries = pickUpFrom(thread, replyTo);
  try {
    write(thread, { ...read(thread), [run]: { carries, at: Date.now() } });
    live.add(run);
  } catch { /* picked up from the run it replies to, as before */ }
  return carries;
}

// The run is over. On its own terms, nothing it carried is continued: it goes, with them (but for
// one still going here, which may yet break off). Broken off, it stays for the run that picks it up.
export function closeCarried(thread: string, run: string, brokeOff: boolean) {
  if (!live.delete(run) || brokeOff) return;
  try {
    const runs = read(thread);
    for (const r of [run, ...(runs[run]?.carries ?? [])]) if (!live.has(r)) delete runs[r];
    write(thread, runs);
  } catch { /* pruned later */ }
}
