// ↑ in an empty message box puts back what you last asked in this conversation; ↑ again goes
// further back, ↓ comes forward, and past the newest the box is empty again. It only steps while
// the box is empty or still shows, untouched, the message it put back: anything you've typed is yours.

import type { FeedNode } from "../feed/reducer.ts";

// What you asked in this conversation, oldest first (not what a scheduled job ran).
export function pastRequests(items: readonly FeedNode[], thread: string): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (it.kind !== "exp" || it.source === "job") continue;
    if (it.thread !== thread && it.expId !== thread) continue;
    const task = it.task.trim();
    if (task && out[out.length - 1] !== task) out.push(task); // the same thing twice running is one step
  }
  return out;
}

// at: which one is in the box, counted from the oldest (null: none, the box is yours).
export type Recall = { at: number | null; shown: string };
export const NO_RECALL: Recall = { at: null, shown: "" };

// One step back (↑) or on (↓) from where the box is. null: the key isn't recall's this time
// (the box holds your own words, there's nothing to bring back, or there's nowhere further to go).
export function recallStep(past: readonly string[], now: Recall, text: string, dir: "back" | "on"): Recall | null {
  const ours = now.at !== null && text === now.shown;
  if (text !== "" && !ours) return null;
  const at = ours ? now.at : null;
  if (dir === "back") {
    if (!past.length) return null;
    const next = at === null ? past.length - 1 : at - 1;
    if (next < 0) return null; // already at the oldest: the caret moves as usual
    return { at: next, shown: past[next] };
  }
  if (at === null) return null;
  return at + 1 < past.length ? { at: at + 1, shown: past[at + 1] } : NO_RECALL;
}
