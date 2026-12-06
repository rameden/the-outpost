// The queue on disk: requests waiting their turn are kept in camp/queue.json, so a restart (or a
// crash) doesn't lose them. Mission control writes it whenever the queue changes: a request
// added, taken off, reworded, released or started.
//
// Each request is kept with everything needed to start it later (what was said, what was
// attached, where it works), not as the closure the running camp holds. The runs that were going
// are kept too, so that when the camp comes back up it can tell three cases apart:
//   - a request taken off the queue whose run never got as far as being recorded: it goes back on
//     the queue, at the front, so it's neither dropped nor run twice;
//   - a run that was recorded as started: it's on record as cut off, with Resume, and isn't
//     started again from here;
//   - a request queued behind a run that was cut off: it waits ("restarted") until that run is
//     resumed, or you start it anyway. Everywhere else the queue carries on by itself, in order.
//
// No imports from the rest of the camp but types, so the server and the tests can use it freely.

import { readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import type { Attachment } from "../services/run/attachments.service.js";
import type { Workspace } from "../services/run/context.service.js";
import { campFile } from "../config/paths.js";

export const QUEUE_PATH = campFile("queue.json");

// What a request waiting behind a run that the restart cut off is held as. The page says it in words.
export const RESTARTED = "restarted";

// A message sent from the page (/api/send), as it was asked for.
// kind: who answers it. to: the crew member, for a direct one. named: the @name it began with, so
// a reword keeps it with them. text: what was said, in full (a reword changes it). editable: it may
// be reworded while it waits. plan: a plan approved to start later, being started. goal: the goal
// it set on its conversation (which, and when it was set), so a reword rewords the goal too.
// after: the run it was chained to when it was sent (what it's told about, whatever it waits for
// now). inThread: the conversation it was sent in, if any.
export type SentRequest = {
  kind: "chat" | "direct" | "expedition";
  to?: string;
  named?: string;
  text: string;
  attachments: Attachment[];
  replyTo?: string;
  after?: string;
  inThread?: string;
  isNew: boolean;
  where: { project: string; links: string[]; without?: string[]; jira?: string; linear?: string; ticket?: string; model?: string };
  workspaces?: Record<string, Workspace>;
  review?: boolean;
  plan?: { text: string; ask: string };
  aside?: boolean;
  editable: boolean;
  goal?: { thread: string; set: string };
  hookContext?: string; // what the camp's UserPromptSubmit hooks gave for this message (hooks.service.ts), for its run's system prompt
};

// One piece of work as kept on disk. request: only a message sent from the page has one; other
// work (a scheduled job, a goal's next round, a trigger) is kept by its own means, and is listed
// here only so a run of it that was going counts as cut off. job: a scheduled job's run, with the
// slot it was handed (jobs.service.ts), which is handed back if the run never finished.
export type SavedWork = { id: string; label: string; task?: string; after?: string; held?: string; thread?: string; request?: SentRequest;
  job?: { name: string; stamp: string; before?: string } };
export type SavedQueue = { queued: SavedWork[]; running: SavedWork[] };

const EMPTY: SavedQueue = { queued: [], running: [] };

export function loadQueue(path = QUEUE_PATH): SavedQueue {
  const raw = readJsonFile(path, EMPTY) as Partial<SavedQueue> | null;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((w): w is SavedWork => !!w && typeof w === "object" && typeof (w as SavedWork).id === "string" && typeof (w as SavedWork).label === "string") : []);
  return { queued: list(raw?.queued), running: list(raw?.running) };
}

// Written only when something changed, so a queue that's quiet costs nothing.
let last = new Map<string, string>();
export function saveQueue(q: SavedQueue, path = QUEUE_PATH) {
  const text = JSON.stringify(q);
  if (last.get(path) === text) return;
  writeJsonAtomic(path, q);
  last.set(path, text);
}
export const forgetSavedForTests = () => { last = new Map(); };

// What the record says about a run. began: it got as far as being written down as started.
// endedAs: how it ended ("done", "stopped", "running" for one the camp went down under…).
export type RunRecord = { began: (id: string) => boolean; endedAs: (id: string) => string | undefined };

// What to put back on the queue after a restart, in the order it goes. dropped: what can't be
// brought back (it has no request kept, or its run is already on record), for the terminal to say.
// cutOff: the runs the restart cut off, which what's queued behind them waits for.
export function planRestore(saved: SavedQueue, record: RunRecord): { queue: SavedWork[]; dropped: SavedWork[]; cutOff: string[] } {
  const dropped: SavedWork[] = [];
  const cutOff = new Map<string, string>(); // run → its conversation ("" for none)
  const lastCutIn = new Map<string, string>(); // conversation → the latest run in it the restart cut off
  const back: SavedWork[] = [];
  for (const r of saved.running) {
    if (record.began(r.id)) {
      if (record.endedAs(r.id) === "done") continue; // it finished after all, just as the camp went down
      cutOff.set(r.id, r.thread ?? "");
      if (r.thread) lastCutIn.set(r.thread, r.id);
    } else if (r.request) back.push({ ...r }); // taken off the queue, but it never started: it goes again
    else dropped.push(r);
  }
  const seen = new Set<string>();
  const out: SavedWork[] = [];
  for (const w of [...back, ...saved.queued.map((q) => ({ ...q }))]) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    // Never twice: a request whose run is on record has started already, and Resume is the way on.
    if (!w.request || record.began(w.id)) { dropped.push(w); continue; }
    out.push(w);
  }
  const queuedIds = new Set(out.map((w) => w.id));
  for (const w of out) {
    if (w.held) continue; // held already (what it waited on didn't finish cleanly): it stays so
    if (w.after && cutOff.has(w.after)) { w.held = RESTARTED; continue; }
    if (w.after && queuedIds.has(w.after)) continue; // it waits for the one before it in the line
    // In a conversation the restart cut a run off in: it waits behind that run, not beside it.
    const cut = w.thread ? lastCutIn.get(w.thread) : undefined;
    if (cut) { w.after = cut; w.held = RESTARTED; }
  }
  return { queue: out, dropped, cutOff: [...cutOff.keys()] };
}

// A run the restart cut off is being resumed (as `resumedAs`): what was held behind it waits for
// the resumed run instead, and starts once that has finished. Returns how many were moved.
export function followResume(queue: { after?: string; held?: string }[], cutOff: string, resumedAs: string): number {
  let n = 0;
  for (const w of queue) {
    if (w.after !== cutOff || w.held !== RESTARTED) continue;
    w.after = resumedAs;
    delete w.held;
    n++;
  }
  return n;
}
