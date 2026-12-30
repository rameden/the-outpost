// The changes the page itself made through a connector, as you (writeFrom in mcp.service.ts: a
// reply posted to Slack from its dialog), written down before and after each one, the way a crew
// member's side-effecting calls are (oplog.service.ts), in camp/page-writes.jsonl. A crew member's
// journal belongs to its run and is picked up by the run that carries it on; a write from the page
// has no run, so these have a file of their own, and what tells two of them apart is the key the
// page sent with its one attempt.
//
// What it's for: a write that was started and has no outcome on record (the outpost went down under
// it) may have gone through, and the same attempt sent again is told so, not made twice; one that
// finished is answered what it answered. And it's the record of what was posted in your name from
// here, and when. What was sent isn't kept (the message's words are in Slack), only what the
// server said back, cut short.

import { campFile } from "../config/paths.js";
import { appendLine, readJsonl, rewriteLog } from "../utils/atomic.js";

export const PAGE_WRITES_PATH = campFile("page-writes.jsonl");
const KEEP = 2_000, TRIM_AT = 3_000, RESULT_MAX = 4_000;

type Rec =
  | { kind: "started"; op: string; server: string; tool: string; at: number }
  // failed: the server refused it, or it never reached the server: nothing was changed.
  | { kind: "done"; op: string; at: number; result: string; failed?: true }
  // It couldn't be made at all (held off after a 429, stopped before it was sent): as if never started.
  | { kind: "not_run"; op: string; at: number };

export type PageWrite = { started: boolean; done?: { result: string; failed?: true } };

const read = (): Rec[] => { try { return readJsonl<Rec>(PAGE_WRITES_PATH).filter((r) => r && typeof r === "object" && typeof r.op === "string"); } catch { return []; } };

// What's on record for an operation: nothing, started with no outcome, or done.
export function pageWrite(op: string): PageWrite | undefined {
  let out: PageWrite | undefined;
  for (const r of read()) {
    if (r.op !== op) continue;
    if (r.kind === "started") out = { started: true };
    else if (r.kind === "not_run") out = undefined;
    else if (r.kind === "done") out = { started: true, done: { result: r.result, ...(r.failed ? { failed: true as const } : {}) } };
  }
  return out;
}

// Before the call. This one throws when it can't be written: a write nobody could find again isn't made.
export function pageWriteStarted(op: string, server: string, tool: string) {
  appendLine(PAGE_WRITES_PATH, JSON.stringify({ kind: "started", op, server, tool, at: Date.now() } satisfies Rec));
}
// After it. Never throws: the "started" line stands, and a repeat of the attempt is told to look.
export function pageWriteDone(op: string, result: string, failed = false) {
  try {
    appendLine(PAGE_WRITES_PATH, JSON.stringify({ kind: "done", op, at: Date.now(), result: result.slice(0, RESULT_MAX), ...(failed ? { failed: true as const } : {}) } satisfies Rec));
    trim();
  } catch { /* left as started */ }
}
export function pageWriteNotRun(op: string) {
  try { appendLine(PAGE_WRITES_PATH, JSON.stringify({ kind: "not_run", op, at: Date.now() } satisfies Rec)); } catch { /* left as started */ }
}

// The newest lines are kept once there are a good many more.
function trim() {
  try {
    rewriteLog(PAGE_WRITES_PATH, (text) => {
      const lines = text.split("\n").filter(Boolean);
      return lines.length > TRIM_AT ? `${lines.slice(-KEEP).join("\n")}\n` : null;
    });
  } catch { /* trimmed another time */ }
}
