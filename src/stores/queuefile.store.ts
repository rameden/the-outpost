// The queue on disk: requests waiting their turn are kept in camp/queue.json, so a restart (or a
// crash) doesn't lose them. Mission control writes it whenever the queue changes: a request
// added, taken off, reworded, released or started.
//
// Each request is kept with everything needed to start it later (what was said, what was
// attached, where it works), not as the closure the running camp holds. The runs that were going
// are kept too, so that when the camp comes back up it can tell three cases apart:
//   - a request taken off the queue whose run never got as far as being recorded: it goes back on
//     the queue, at the front, so it's neither dropped nor run twice;
//   - a run that was recorded as started: it's on record as cut off, and isn't started again from
//     here. It's picked up as a resume (send.service.ts): by the outpost itself, or when you say;
//   - a request queued behind a run that was cut off: it waits ("restarted") until that run is
//     resumed, or you start it anyway. Everywhere else the queue carries on by itself, in order.
//
// No imports from the rest of the camp but types, so the server and the tests can use it freely.

import { readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import type { Attachment } from "../services/run/attachments.service.js";
import type { Workspace } from "../services/run/context.service.js";
import type { Trigger, TriggerItem } from "../services/jobs/triggers.service.js";
import type { Panel } from "../services/run/panel.service.js";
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
// now). inThread: the conversation it was sent in, if any. resume: it is a Resume of the run it
// replies to (yours, or the outpost's own after a restart), not a new message after it: a run you
// stopped is carried on only by one (kept.service.ts). by, unattended: what started the run it
// resumes, when that wasn't you typing, and that nobody was there for it (a trigger, a scheduled
// job): a Resume carries that on (send.service.ts), so it is kept here and on the run's turn.
// panel: the message goes to several of the crew at once, each reading alone, and the Quartermaster
// compares their reports (panel.service.ts): its seats (who, and on which model when one was
// named), and on a Resume the brief they were first sent.
export type SentRequest = {
  kind: "chat" | "direct" | "expedition";
  to?: string;
  named?: string;
  text: string;
  attachments: Attachment[];
  replyTo?: string;
  resume?: boolean;
  by?: string;
  unattended?: boolean;
  after?: string;
  inThread?: string;
  isNew: boolean;
  where: { project: string; links: string[]; without?: string[]; jira?: string; linear?: string; ticket?: string; model?: string };
  workspaces?: Record<string, Workspace>;
  review?: boolean;
  plan?: { text: string; ask: string };
  step?: { id: string; who: string; brief: string; label: string; size?: "small" | "full" }; // a next step offered at the end of a run, sent with its button (nextstep.service.ts)
  handed?: string; // the request a crew member passed on to a teammate, sent with its button: that offer's id (nextstep.service.ts, redirectStep)
  aside?: boolean;
  editable: boolean;
  goal?: { thread: string; set: string };
  hookContext?: string; // what the camp's UserPromptSubmit hooks gave for this message (hooks.service.ts), for its run's system prompt
  panel?: Panel;
};

// A trigger's run (trigger-work.service.ts), as asked for: the trigger as it was (without what it
// has seen), the item, the worktrees made for it and who started it. The trigger has already
// counted the item as seen, so this is what starts it after a restart.
export type SavedTrigger = { trigger: Pick<Trigger, "name" | "kind" | "task"> & Partial<Pick<Trigger, "link" | "describe" | "project" | "worktree">>;
  item: TriggerItem; workspaces?: Record<string, Workspace>; by: string };

// One piece of work as kept on disk. request: a message sent from the page; trigger: a trigger's
// run (above). Other work (a scheduled job, a goal's next round) is kept by its own means, and is
// listed here only so a run of it that was going counts as cut off. job: a scheduled job's run, with the
// slot it was handed (jobs.service.ts), which is handed back if the run never finished.
// stopped: you had stopped this run, and it was still winding down when this was written.
// lapsed: a card of it lapsed (nobody answered it in a day), which ended it waiting on you, and it was
// still winding down: a break, not your Stop (kept.service.ts), but not one to pick up by itself either.
// resumedFrom: this is a run the outpost picked up by itself after a restart cut one off, and how
// many times in a row that work has now been picked up. resumedAt: when it last started (or, until
// it has, when it was put in the queue). restored: how many messages of the cut-off run's
// transcript were kept, for the feed to say.
// unread: what you said to this run while it was going that whoever leads it hadn't read yet
// (context.service.ts, listener), oldest first. A restart puts each in the queue as a reply behind
// the run (queue.service.ts, restoreQueue), so it is read in the next turn and not lost.
export type SavedWork = { id: string; label: string; task?: string; after?: string; held?: string; thread?: string; request?: SentRequest; trigger?: SavedTrigger;
  job?: { name: string; stamp: string; before?: string };
  stopped?: boolean; lapsed?: boolean; resumedFrom?: number; resumedAt?: number; restored?: number; unread?: string[] };
export type SavedQueue = { queued: SavedWork[]; running: SavedWork[] };

const EMPTY: SavedQueue = { queued: [], running: [] };

export function loadQueue(path = QUEUE_PATH): SavedQueue {
  const raw = readJsonFile(path, EMPTY) as Partial<SavedQueue> | null;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((w): w is SavedWork => !!w && typeof w === "object" && typeof (w as SavedWork).id === "string" && typeof (w as SavedWork).label === "string") : []);
  return { queued: list(raw?.queued), running: list(raw?.running) };
}

// Written only when something changed, so a queue that's quiet costs nothing. again: written all
// the same, for whoever needs to know the file can be written now (a send, before it's taken).
// Throws when it can't be written: the file is as it was.
let last = new Map<string, string>();
export function saveQueue(q: SavedQueue, path = QUEUE_PATH, again = false) {
  const text = JSON.stringify(q);
  if (!again && last.get(path) === text) return;
  writeJsonAtomic(path, q);
  last.set(path, text);
}
export const forgetSavedForTests = () => { last = new Map(); };

// What the record says about a run. began: it got as far as being written down as started.
// endedAs: how it ended ("done", "stopped", "interrupted" for one the camp went down under, or
// "running" when nothing has closed it…).
export type RunRecord = { began: (id: string) => boolean; endedAs: (id: string) => string | undefined };

// A run the outpost may pick up by itself. times: how many times in a row its work will then have
// been picked up. again: it was itself picked up, and cut off within PICKUP_LOOP_MS of starting,
// so whatever cut it off is likely to do so again: it's left for you. lapsed: it had ended waiting
// on you (a card of it lapsed) and was still winding down: it's left for you too.
export type PickUp = { id: string; task?: string; times: number; again: boolean; lapsed?: true };
export const PICKUP_LOOP_MS = 10 * 60_000;

// What to put back on the queue after a restart, in the order it goes. dropped: what can't be
// brought back (it has no request or trigger kept, or its run is already on record), for the terminal to say.
// cutOff: the runs the restart cut off, which what's queued behind them waits for. pickUp: the
// ones of those the restart itself cut off part-way, which can be resumed without asking: not a
// scheduled job's (the scheduler runs it again), not one you had stopped, and not one that ended
// some other way (failed, or with something for you) just as the outpost went down. One whose card
// had lapsed is listed with `lapsed`, to be left for you rather than started.
export function planRestore(saved: SavedQueue, record: RunRecord, now = Date.now()): { queue: SavedWork[]; dropped: SavedWork[]; cutOff: string[]; pickUp: PickUp[] } {
  const dropped: SavedWork[] = [];
  const pickUp: PickUp[] = [];
  const cutOff = new Map<string, string>(); // run → its conversation ("" for none)
  const lastCutIn = new Map<string, string>(); // conversation → the latest run in it the restart cut off
  const back: SavedWork[] = [];
  for (const r of saved.running) {
    if (record.began(r.id)) {
      const ended = record.endedAs(r.id);
      if (ended === "done") continue; // it finished after all, just as the camp went down
      cutOff.set(r.id, r.thread ?? "");
      if (r.thread) lastCutIn.set(r.thread, r.id);
      // ("stopped" is also how a run the outpost closed under is written down, in the moment it has left.)
      if (!r.job && !r.label.startsWith("job:") && !r.stopped && (ended === "running" || ended === "interrupted" || ended === "stopped")) {
        pickUp.push({ id: r.id, ...(r.task ? { task: r.task } : {}), times: (r.resumedFrom ?? 0) + 1,
          again: !!r.resumedFrom && typeof r.resumedAt === "number" && now - r.resumedAt < PICKUP_LOOP_MS, ...(r.lapsed ? { lapsed: true as const } : {}) });
      }
    } else if (r.request || r.trigger) back.push({ ...r }); // taken off the queue, but it never started: it goes again
    else dropped.push(r);
  }
  const seen = new Set<string>();
  const out: SavedWork[] = [];
  for (const w of [...back, ...saved.queued.map((q) => ({ ...q }))]) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    // Never twice: a request whose run is on record has started already, and Resume is the way on.
    if ((!w.request && !w.trigger) || record.began(w.id)) { dropped.push(w); continue; }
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
  return { queue: out, dropped, cutOff: [...cutOff.keys()], pickUp };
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
