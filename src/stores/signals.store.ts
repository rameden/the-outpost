// Signals: what you did that says how a run went, without being asked. You stopped it, said
// something while it worked, came back with a correction, asked for the same thing again, undid
// its changes, changed or turned down its plan; or the camp itself sent someone back because a
// check or a review failed. Few runs get a thumb; nearly all of them get one of these.
//
// Each is one line in camp/signals.jsonl, written where it happens (the server's routes, and the
// Quartermaster where a plan is answered or someone is sent back), naming the run it's about.
// The reports read them instead of guessing the same thing from how a request is worded.
//
// Recording never throws: a signal that can't be written is lost, and the work goes on.
// No imports from the heavier parts of the camp, so anything can call it.

import { readFileSync, statSync } from "node:fs";
import { archiveText } from "./archive.store.js";
import { fromSignal, recordEvidence } from "./evidence.store.js";
import { appendLine, readJsonl, writeAtomic } from "../utils/atomic.js";
import { currentExpeditionId, currentProjectId, currentThread } from "../services/run/context.service.js";
import { redact } from "../utils/redact.js";
import { campFile } from "../config/paths.js";

export const SIGNALS_PATH = campFile("signals.jsonl");

//   stopped        you stopped a run that was going
//   steered        you sent it a message while it ran
//   followup       your next message in the conversation after a run ended (its run is that one)
//   retry          that message asked for the same thing again, or you sent a step that came back unfinished again (detail.how: "step")
//   undone         you undid a run's changes
//   plan_edited    you answered its plan with changes
//   plan_rejected  you turned its plan down
//   sent_back      a failed check or a review's findings sent someone back to the work
export type SignalKind = "stopped" | "steered" | "followup" | "retry" | "undone" | "plan_edited" | "plan_rejected" | "sent_back";
export type Signal = { time: string; kind: SignalKind; expedition?: string; thread?: string; agent?: string; project?: string; detail?: Record<string, unknown> };

const MAX_FILE_BYTES = 5_000_000;
const MAX_TEXT = 300;        // what someone wrote, as it's kept on a signal
const MAX_STRING = 1_000;    // any text in a detail, whoever recorded it
const MAX_DETAIL = 4_000;    // a whole detail, written out

// On one line, credentials out, cut to length: how a signal keeps what someone wrote.
export const signalText = (text: unknown, n = MAX_TEXT) => {
  const t = redact(String(text ?? "").replace(/\s+/g, " ").trim().slice(0, n * 4));
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// A detail as it's stored: every text in it redacted and cut, nothing deeper than a few levels.
function tidy(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return signalText(value, MAX_STRING);
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= 4 || typeof value !== "object") return undefined;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => tidy(v, depth + 1) ?? null);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const t = tidy(v, depth + 1);
    if (t !== undefined) out[k.slice(0, 40)] = t;
  }
  return out;
}

// ---------- Recording ----------
// `ids` says which run, conversation, crew member and project it's about. Whatever isn't given
// is taken from the run this is called inside, if it is inside one. `now` is for tests.
export function recordSignal(kind: SignalKind, detail?: Record<string, unknown>,
  ids: Partial<Pick<Signal, "expedition" | "thread" | "agent" | "project">> = {}, now = Date.now()): void {
  try {
    const line: Signal = { time: new Date(now).toISOString(), kind };
    const expedition = ids.expedition ?? currentExpeditionId();
    const thread = ids.thread ?? currentThread();
    const project = ids.project ?? currentProjectId();
    if (expedition) line.expedition = String(expedition).slice(0, 120);
    if (thread) line.thread = String(thread).slice(0, 120);
    if (ids.agent) line.agent = String(ids.agent).slice(0, 60);
    if (project) line.project = String(project).slice(0, 60);
    if (detail && typeof detail === "object") {
      const clean = tidy(detail) as Record<string, unknown> | undefined;
      if (clean && Object.keys(clean).length) line.detail = JSON.stringify(clean).length <= MAX_DETAIL ? clean : { dropped: "too large to keep" };
    }
    appendLine(SIGNALS_PATH, JSON.stringify(line));
    recordEvidence(fromSignal(line)); // a correction, a steer, a stop or a retry is evidence for the rules (evidence.store.ts)
    trimSignals();
  } catch { /* never throws */ }
}

// Once the file is large, keep its newer half and put the older half in the archive. Returns
// whether it trimmed.
export function trimSignals(maxBytes = MAX_FILE_BYTES): boolean {
  try {
    if (statSync(SIGNALS_PATH).size <= maxBytes) return false;
    const lines = readFileSync(SIGNALS_PATH, "utf8").split("\n").filter(Boolean);
    const keep = Math.ceil(lines.length / 2);
    if (keep < lines.length) archiveText("signals", "signals", lines.slice(0, lines.length - keep).join("\n") + "\n");
    writeAtomic(SIGNALS_PATH, lines.slice(-keep).join("\n") + "\n");
    return true;
  } catch { return false; }
}

// ---------- Reading ----------
// The reports ask for these again and again, so the parsed file is kept and read again only
// when it has changed (as the quest log is).
let cache: { at: string; key: string; signals: Signal[] } | null = null;
export function allSignals(): Signal[] {
  try {
    const at = `${process.cwd()}|${SIGNALS_PATH}`;
    let key: string;
    try { const st = statSync(SIGNALS_PATH); key = `${st.mtimeMs}:${st.size}`; } catch { cache = null; return []; }
    if (cache && cache.at === at && cache.key === key) return cache.signals;
    const signals = readJsonl<Signal>(SIGNALS_PATH).filter((s) => s && typeof s === "object" && typeof s.kind === "string" && typeof s.time === "string");
    cache = { at, key, signals };
    return signals;
  } catch { return []; }
}

// The signals about one run, oldest first.
export function signalsOf(expedition: string): Signal[] {
  return expedition ? allSignals().filter((s) => s.expedition === expedition) : [];
}

// The signals recorded at or after a moment (milliseconds), oldest first.
export function signalsSince(sinceMs: number): Signal[] {
  return allSignals().filter((s) => Date.parse(s.time) >= sinceMs);
}

// When the signals on file begin (milliseconds), or null if there are none. A run from before
// then has no signals because nobody was recording, not because nothing happened: whoever reads
// them falls back to the wording of the record for those.
export function signalsBegan(): number | null {
  const first = Date.parse(allSignals()[0]?.time ?? "");
  return Number.isFinite(first) ? first : null;
}

// ---------- What a message says ----------
// The page's Fix button on a review's findings sends a message that starts like this
// (ui/src/feed/Findings.tsx). It's how the reports told that a review's findings were sent back,
// before that was recorded as it happened; they still use it for runs from before then.
export const sendsFindingsBack = (text: string) => String(text ?? "").replace(/^\s*@\w+\s+/, "").trimStart().startsWith("Fix these review findings");

// Wordings that say the last answer wasn't right. Kept short and plain on purpose: it should
// miss a polite correction rather than call an ordinary next request one. (What was written is
// kept on the signal, so this can be judged again later with a better test.)
const CORRECTIONS = [
  /^(no|nope|nah)\b\s*[,.!:;—-]/i,                                                             // "No, the other file"
  /^(wrong|incorrect|not quite)\b/i,
  /\b(that|this|it)(?:'s|’s| is| was) (?:still )?(?:wrong|incorrect|not right|not correct|broken|not what i (?:asked|meant|wanted))/i,
  /\bnot what i (?:asked|meant|wanted)\b/i,
  /\bstill (?:broken|failing|fails|wrong|not working|not fixed|doesn(?:'|’)?t work|does not work|the same)\b/i,
  /\b(?:doesn(?:'|’)?t|does not|didn(?:'|’)?t|did not) (?:work|compile|build|run|pass|fix)\b/i,
  /\byou (?:missed|forgot|broke|ignored|misunderstood|were supposed to|should(?:n(?:'|’)?t| not)? have)\b/i,
  /\bi (?:said|asked for|asked you to|told you|meant(?! to\b))\b/i,
  /^(?:please )?(?:undo|revert|roll back) (?:that|this|it|your|the)\b/i,
  // Saying what you see instead of what you wanted. Most corrections are put this way: not "that's
  // wrong" but how it still looks, what isn't there, what it should have been.
  /\bstill (?:not|isn(?:'|’)?t|doesn(?:'|’)?t|can(?:'|’)?t|won(?:'|’)?t|no)\b/i,                  // "Still not seeing it as signed"
  /\b(?:i(?:'|’)?m|i am|we(?:'|’)?re|we are) (?:still )?not (?:seeing|getting)\b/i,           // "I'm not seeing the spinner"
  /\b(?:i|we) (?:still )?(?:don(?:'|’)?t|do not|can(?:'|’)?t|cannot) see (?:it|that|this|them|the|any)\b/i,
  // Something "isn't working / set / showing / restorable": a state you found, not one you asked
  // for. "Isn't set up yet" and "isn't done yet" are left out: those are often the next request.
  /\b(?:(?:it|that|this|they)(?:'|’)s not|isn(?:'|’)?t|is not|aren(?:'|’)?t|are not|wasn(?:'|’)?t|was not|weren(?:'|’)?t|were not) (?:still )?(?:working|showing|shown|loading|visible|there|right|correct|fixed|signed|verified|saved|set(?! up)|\w{3,}able)\b(?! yet)/i,
  /^again\b(?!\s*[.!]*$)/i,                                                                      // "again, the header is cut off"
  /^(?:please )?re-?(?:commit|do)\b|\bplease re-?(?:commit|do|write|word|name)\b/i,            // "Please recommit, signed this time"
  /^how come\b/i,                                                                                // "How come it shows twice?"
  // How the thing should have been: "The whole card should be clickable". Only about the thing
  // itself ("the", "this", "it") — "we should add" and "can we" are the next request.
  /^(?:the|this|that|it|its|these|those)\b[^.?!\n]{0,80}\bshould(?:n(?:'|’)?t| not)? (?:be|have|look|show|work|say|use|go|stay)\b/i,
  /^we should (?:have )?be(?:en)? \w+ing\b/i,                                                    // "We should be answering the second one"
  /\b(?:a (?:bit|little|lot) |much |way )?(?:too|less|more) (?:formal|casual|stiff|long|short|verbose|wordy|terse|technical|generic)\b/i,
  /\b(?:a )?(?:deeper|closer|more thorough|more careful|proper|real) (?:pass|look|dig|review|read)\b/i,
  /^(?:we|you) can (?:just )?leave (?:the|that|this|it|those|them)\b|\bleave (?:it|that|this|them) (?:alone|as (?:it|is|they))\b/i,
  // Answering a line of the last answer by quoting it, then going against it: "`We can drop X.`
  // Let's keep X" or "...as well".
  /^\s*(?:>|`|"|“)[^\n]{8,}?(?:`|"|”|\n)\s*[^\n]*\b(?:keep|instead|rather|actually|as well|too|don(?:'|’)?t|do not|no)\b/i,
];
// Does this message correct the answer before it? The one test for it: the follow-up signal and
// the reports both ask here.
export function looksLikeCorrection(text: string): boolean {
  const t = String(text ?? "").replace(/^\s*@\w+\s+/, "").trim();
  if (!t) return false;
  return sendsFindingsBack(t) || CORRECTIONS.some((re) => re.test(t));
}

// The words of a request, for comparing two: lower case, no punctuation, no "@who" in front.
const wordsOf = (s: string) => String(s ?? "").toLowerCase().replace(/^\s*@\w+\s+/, "").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
// Are these two the same request, or nearly? The same words in the same order; or, for requests
// of a few words or more, four words in five shared. Anything very short ("yes", "go on") says
// nothing either way.
export function sameRequest(a: string, b: string): boolean {
  const x = wordsOf(a), y = wordsOf(b);
  const xs = x.join(" "), ys = y.join(" ");
  if (xs.length < 12 || ys.length < 12) return false;
  if (xs === ys) return true;
  if (Math.min(x.length, y.length) < 4) return false;
  const A = new Set(x), B = new Set(y);
  let shared = 0;
  for (const word of A) if (B.has(word)) shared++;
  return shared / (A.size + B.size - shared) >= 0.8;
}
// A message that is nothing but "do that again".
const AGAIN = /^(?:please\s+)?(?:(?:try|do|run)(?:\s+(?:it|that|this))?\s+again|retry(?:\s+(?:it|that|this))?|again|once more|one more time)(?:\s*,?\s*please)?\s*[.!]*$/i;
export const asksAgain = (text: string) => AGAIN.test(String(text ?? "").replace(/^\s*@\w+\s+/, "").trim());

// ---------- A message after a run ----------
// The run a message follows: its id, what it was asked, who answered, and when it ended (if known).
export type Previous = { expedition: string; task: string; agent?: string; endedAt?: number };

// Your next message in a conversation, after the run before it ended: what it says about that
// run. Always a follow-up (how long after, whether it reads as a correction); also a retry when
// it asks for the same thing again; also sent back when it's the page's Fix on a review's
// findings. Each signal's run is the one before, since that's the run it's about. Returns the
// kinds it recorded.
//   resume: you picked the run up where it was cut off (the words are the camp's, not yours).
//   aside: you asked someone else to step in (a second opinion, a review).
export function noteFollowup(text: string, prev: Previous, ids: { thread?: string; project?: string } = {},
  opts: { resume?: boolean; aside?: boolean } = {}, now = Date.now()): SignalKind[] {
  const recorded: SignalKind[] = [];
  try {
    if (!prev?.expedition) return recorded;
    const about = { expedition: prev.expedition, thread: ids.thread, project: ids.project, agent: prev.agent };
    const secondsAfter = typeof prev.endedAt === "number" && Number.isFinite(prev.endedAt) ? Math.max(0, Math.round((now - prev.endedAt) / 1000)) : null;
    const said = signalText(text);
    const own = !opts.resume && !opts.aside; // your own words, to whoever answered before
    recordSignal("followup", { secondsAfter, previous: prev.expedition, correction: own && looksLikeCorrection(text), text: said,
      ...(opts.resume ? { resume: true } : {}), ...(opts.aside ? { aside: true } : {}) }, about, now);
    recorded.push("followup");
    if (own && (sameRequest(text, prev.task) || asksAgain(text))) {
      recordSignal("retry", { secondsAfter, previous: prev.expedition, how: asksAgain(text) ? "asked again" : "same request", text: said }, about, now);
      recorded.push("retry");
    }
    if (own && sendsFindingsBack(text)) {
      recordSignal("sent_back", { why: "review", previous: prev.expedition }, about, now);
      recorded.push("sent_back");
    }
  } catch { /* never throws */ }
  return recorded;
}

// For tests: read the file afresh, as a new process would.
export function forgetSignalsForTests() { cache = null; }
