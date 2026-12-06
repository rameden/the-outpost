// Errors on file: anything that went wrong in the server, in a run or on the page is appended to
// camp/errors.jsonl, so there's something to read afterwards. Until now they went to the console
// only, and were gone as soon as the terminal scrolled or the camp restarted.
//
// One line per error: when, where it came from (a short label), what it said, its stack, the
// commit the app was built from and, inside a run, which run. Credentials are taken out first.
//
// The same error many times over (a timer that fails every few seconds, a page stuck in a render
// loop) would bury everything else, so a repeat within a minute isn't written again: it's
// counted, and when the minute is over the count is written as one more line.
//
// Nothing here throws: logging an error must never be what breaks the thing that reported it.
// No imports from the heavier parts of the camp, so anything can call it.

import { readFileSync, statSync } from "node:fs";
import { archiveText } from "./archive.store.js";
import { appendLine, readJsonl, writeAtomic } from "../utils/atomic.js";
import { currentExpeditionId } from "../services/run/context.service.js";
import { redact, redactDeep } from "../utils/redact.js";
import { appCommit } from "../services/outposts/version.service.js";
import { campFile } from "../config/paths.js";

export const ERRORS_PATH = campFile("errors.jsonl");

// `source` says where it came from: "server", "route:/api/x", "run:<agent id>", "page:render"…
// `repeats` is on a line that stands for the same error coming that many more times in the
// minute after it was first written (that line has no stack: the first one does).
export type ErrorLine = { time: string; source: string; message: string; stack?: string; commit?: string; expedition?: string; repeats?: number; [extra: string]: unknown };

const MAX_MESSAGE = 2_000;
const MAX_STACK = 8_000;
const MAX_SOURCE = 80;
const MAX_EXTRA = 500;            // one extra value, as text
const MAX_EXTRAS = 12;            // how many extra fields one line carries
const REPEAT_WINDOW_MS = 60_000;
const MAX_WATCHED = 200;          // different errors being counted at once
const MAX_FILE_BYTES = 2_000_000;

// The fields the log itself fills in: something passed as extra can't replace them.
// (`expedition` isn't here on purpose: a caller outside the run can say which run it was about.)
const OWN = new Set(["time", "source", "message", "stack", "commit", "repeats"]);

// Cut to n characters with credentials taken out. Redacted before the final cut, so a secret
// isn't cut in half and left looking like nothing; cut roughly first, so a megabyte of text
// isn't scanned for the sake of its first two thousand characters.
function tidy(text: string, n: number): string {
  const out = redact(text.length > n * 4 ? text.slice(0, n * 4) : text);
  return out.length > n ? `${out.slice(0, n - 1)}…` : out;
}

// What an error says and where it was thrown, whatever was thrown: an Error, a string, an object
// with a message (what the page sends), or anything else.
function read(err: unknown): { message: string; stack?: string } {
  if (typeof err === "string") return { message: err };
  if (err && typeof err === "object") {
    const e = err as { message?: unknown; stack?: unknown };
    const stack = typeof e.stack === "string" && e.stack.trim() ? e.stack : undefined;
    if (typeof e.message === "string" && e.message) return { message: e.message, stack };
    let text = "";
    try { text = JSON.stringify(err) ?? ""; } catch { /* something that can't be written as JSON */ }
    return { message: text && text !== "{}" ? text : String(err), stack };
  }
  return { message: String(err) };
}

// An extra field as it's stored: text redacted and cut, numbers and yes/no as they are, anything
// else only if it's small once written out. undefined: leave it off the line.
function extraValue(v: unknown): unknown {
  if (v === undefined || v === null || typeof v === "function" || typeof v === "symbol") return undefined;
  if (typeof v === "string") return tidy(v, MAX_EXTRA);
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "bigint") return String(v);
  const clean = redactDeep(v);
  return JSON.stringify(clean).length <= MAX_EXTRA ? clean : undefined;
}

// ---------- Repeats ----------
// The errors written in the last minute, by source and message: when each was first written, and
// how many more of the same have come since without being written.
type Watched = { first: number; last: number; repeats: number; line: ErrorLine };
const watched = new Map<string, Watched>();
// An error already on file. The same one caught again further up (a run's failure, then the queue
// that ran it) isn't written a second time: the first line is the one nearest to where it happened.
let logged = new WeakSet<object>();
let timer: ReturnType<typeof setTimeout> | null = null;
let onExit = false;

// Write the count for every error whose minute is over (or every one, at exit) and stop watching it.
function settle(now: number, all = false) {
  for (const [key, w] of watched) {
    if (!all && now - w.first < REPEAT_WINDOW_MS) continue;
    watched.delete(key);
    if (!w.repeats) continue;
    const { stack: _stack, ...rest } = w.line; // the first line has the stack: once is enough
    write({ ...rest, time: new Date(w.last).toISOString(), repeats: w.repeats });
  }
}

// A count is written when its minute is over, even if nothing else is logged after it: by a
// timer that doesn't keep the process alive, and at exit for the ones still being counted.
function settleLater() {
  if (!onExit) {
    onExit = true;
    process.once("exit", () => { try { settle(Date.now(), true); } catch { /* going down anyway */ } });
  }
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    try {
      settle(Date.now());
      if ([...watched.values()].some((w) => w.repeats)) settleLater();
    } catch { /* never throws */ }
  }, REPEAT_WINDOW_MS + 1_000);
  timer.unref?.();
}

// ---------- The file ----------
function write(line: ErrorLine) {
  appendLine(ERRORS_PATH, JSON.stringify(line));
  trimErrors();
}

// Once the file is large, keep its newer half and put the older half in the archive. Returns
// whether it trimmed.
export function trimErrors(maxBytes = MAX_FILE_BYTES): boolean {
  try {
    if (statSync(ERRORS_PATH).size <= maxBytes) return false;
    const lines = readFileSync(ERRORS_PATH, "utf8").split("\n").filter(Boolean);
    const keep = Math.ceil(lines.length / 2);
    if (keep < lines.length) archiveText("errors", "errors", lines.slice(0, lines.length - keep).join("\n") + "\n");
    writeAtomic(ERRORS_PATH, lines.slice(-keep).join("\n") + "\n");
    return true;
  } catch { return false; }
}

// Put an error on file. `extra` is anything else worth knowing (which view, which job…).
// `now` is for tests.
export function logError(source: string, err: unknown, extra?: Record<string, unknown>, now = Date.now()): void {
  try {
    if (err instanceof Error) { if (logged.has(err)) return; logged.add(err); }
    settle(now);
    const { message, stack } = read(err);
    const line: ErrorLine = {
      time: new Date(now).toISOString(),
      source: tidy(String(source ?? "").replace(/\s+/g, " ").trim() || "unknown", MAX_SOURCE),
      message: tidy(message, MAX_MESSAGE),
    };
    if (stack) line.stack = tidy(stack, MAX_STACK);
    const commit = appCommit(now);
    if (commit) line.commit = commit;
    const expedition = currentExpeditionId();
    if (expedition) line.expedition = expedition;
    let extras = 0;
    for (const [k, v] of Object.entries(extra ?? {})) {
      if (OWN.has(k) || (k === "expedition" && line.expedition)) continue;
      const value = extraValue(v);
      if (value === undefined || extras++ >= MAX_EXTRAS) continue;
      line[k.slice(0, 40)] = value;
    }

    const key = `${line.source}\n${line.message}`;
    const seen = watched.get(key);
    if (seen) { // (anything older than a minute was settled above, so this one is within it)
      seen.repeats++;
      seen.last = now;
      settleLater();
      return;
    }
    if (watched.size >= MAX_WATCHED) settle(now, true); // a flood of different errors: write the counts so far and start again
    watched.set(key, { first: now, last: now, repeats: 0, line });
    write(line);
  } catch { /* never throws */ }
}

// Something failed where nobody is waiting for an answer (a timer, a poll, work off the queue):
// said in the terminal as before, and put on file so it's still there tomorrow.
export function failed(what: string, e: any, extra: Record<string, unknown> = {}) {
  console.error(`💥 ${what}: ${e?.message ?? e}`);
  logError("server", e, { what, ...extra });
}

// The page reports errors of its own (POST /api/client-error). A page stuck failing reports as
// fast as it can, so past a few a minute the rest are dropped.
const PAGE_ERRORS_A_MINUTE = 20;     // more than that in a minute is one fault repeating: the rest are dropped
let pageErrors = { since: 0, count: 0 };
// Is there room for one more this minute? (A new minute starts the count again.)
export function pageErrorRoom(now = Date.now()): boolean {
  if (now - pageErrors.since > 60_000) pageErrors = { since: now, count: 0 };
  return pageErrors.count < PAGE_ERRORS_A_MINUTE;
}
export const countPageError = () => { pageErrors.count++; };

// The newest n errors on file, oldest first (newest last, like the other logs).
export function recentErrors(n = 50): ErrorLine[] {
  try {
    settle(Date.now());
    return n >= 1 ? readJsonl<ErrorLine>(ERRORS_PATH).slice(-Math.floor(n)) : [];
  } catch { return []; }
}

// For tests: forget what's being counted, as a fresh process would.
export function forgetErrorsForTests() {
  watched.clear();
  logged = new WeakSet();
  if (timer) clearTimeout(timer);
  timer = null;
}
