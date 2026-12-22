// Rule evidence: what the rule engine learns from, one line each in camp/rule-evidence.jsonl.
//
//   correction   a follow-up that reads as a correction, a message sent while a run worked
//                (steered), a stop, or the same thing asked again (retry): from signals.jsonl
//   rating       a thumbs-down, and any rating with a note: from feedback.jsonl
//   kept         a note kept in memory (the crew's remember, your feedback, a suggestion you
//                approved, you): from memory-log.jsonl
//
// Each is written where its record is written (recordSignal, giveFeedback, logKept), so the log
// grows as the camp works; scripts/rule-evidence-backfill.ts built it once from older records.
// A line names the crew member and project it points to, the run, and `ref`, which finds the record
// it came from again: "<file>@<time>" (the record's own time; with the run, that picks it out).
//
// Recording never throws. No imports from the rest of the camp but atomic.ts, redact.ts and the
// archive, so the stores that write evidence can use it without cycles.

import { statSync } from "node:fs";
import { halfOver, trimLog } from "./archive.store.js";
import { appendLine, changingFile, parseJsonl, readJsonl, rewriteLog } from "../utils/atomic.js";
import { redact } from "../utils/redact.js";
import { campFile } from "../config/paths.js";

export const EVIDENCE_PATH = campFile("rule-evidence.jsonl");
const MAX_FILE_BYTES = 5_000_000;
const MAX_TEXT = 600;

export type EvidenceKind = "correction" | "rating" | "kept";
export type EvidenceLine = {
  time: string;
  kind: EvidenceKind;
  how: string;          // which record of that kind: followup / steered / stopped / retry; up / down; remember / feedback / suggestion / you
  text: string;
  agent?: string;
  project?: string;
  run?: string;
  ref: string;          // "signals.jsonl@<time>", "feedback.jsonl@<time>" or "memory-log.jsonl@<time>"
  external?: true;      // a kept note that came from outside: a PR study or a ticket's debrief (externalOrigin)
};

const clean = (text: unknown) => {
  const t = redact(String(text ?? "").replace(/\s+/g, " ").trim()); // redacted before it's cut, so no half a key is left
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1)}…` : t;
};
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const withIds = (line: EvidenceLine, ids: { agent?: unknown; project?: unknown; run?: unknown }): EvidenceLine => {
  const agent = str(ids.agent), project = str(ids.project), run = str(ids.run);
  return { ...line, ...(agent ? { agent } : {}), ...(project ? { project } : {}), ...(run ? { run } : {}) };
};

// ---------- From each source (pure: the record in, its evidence or null out) ----------
// The record shapes are written out here rather than imported, so this file stays free of the
// stores and services that write them.
type SignalRecord = { time: string; kind: string; expedition?: string; agent?: string; project?: string; detail?: Record<string, unknown> };
type FeedbackRecord = { time: string; expedition: string; agent: string; project?: string; rating: string; note?: string; task?: string };
type KeptRecord = { time: string; where: string; text: string; how: string; run?: string; from?: string; source?: { kind: string }; agent?: string };

// A kept note from outside the camp's own work with you: suggested by a PR study (its reviewers'
// comments) or a ticket's debrief (the ticket's content), or distilled from pull request reviews. The
// rule engine never adds a rule on these alone without asking (levels.service.ts).
export const EXTERNAL_FROM = ["pr-study", "debrief"];
export const externalOrigin = (k: { from?: string; source?: { kind: string } } | undefined): boolean =>
  !!k && ((!!k.from && EXTERNAL_FROM.includes(k.from)) || k.source?.kind === "pr-review");

// judge: a test to read a follow-up's words with again, in place of the mark it was given when
// recorded (the backfill passes looksLikeCorrection, which has improved since older lines were marked).
export function fromSignal(s: SignalRecord, judge?: (text: string) => boolean): EvidenceLine | null {
  if (!s || typeof s.time !== "string") return null;
  const d = s.detail ?? {};
  const said = str(d.text);
  let text: string;
  if (s.kind === "followup") {
    const own = !d.resume && !d.aside; // the camp's words on a resume, or a request to someone else, correct nothing
    if (!said || !own || !(judge ? judge(said) : d.correction === true)) return null;
    text = said;
  }
  else if (s.kind === "steered" || s.kind === "retry") { if (!said) return null; text = said; }
  else if (s.kind === "stopped") text = `Stopped the run${str(d.label) ? ` (${d.label})` : ""}`;
  else return null;
  return withIds({ time: s.time, kind: "correction", how: s.kind, text: clean(text), ref: `signals.jsonl@${s.time}` },
    { agent: s.agent, project: s.project, run: s.expedition });
}

export function fromFeedback(f: FeedbackRecord): EvidenceLine | null {
  if (!f || typeof f.time !== "string" || (f.rating !== "up" && f.rating !== "down")) return null;
  const note = str(f.note?.trim());
  if (f.rating === "up" && !note) return null;
  const text = note ?? `Thumbs-down on "${clean(f.task ?? "").slice(0, 160)}"`;
  return withIds({ time: f.time, kind: "rating", how: f.rating, text: clean(text), ref: `feedback.jsonl@${f.time}` },
    { agent: f.agent, project: f.project, run: f.expedition });
}

// A tidy (lines merged or reworded by the memory care) is the same notes again, not new evidence.
// A project note's agent is whoever wrote it, from the memory log (older lines have none); a note
// about you has none, whoever put it forward.
export function fromKept(k: KeptRecord): EvidenceLine | null {
  if (!k || typeof k.time !== "string" || !str(k.text) || k.how === "tidy") return null;
  const where = String(k.where ?? "");
  return withIds({ time: k.time, kind: "kept", how: String(k.how), text: clean(k.text), ref: `memory-log.jsonl@${k.time}`, ...(externalOrigin(k) ? { external: true as const } : {}) },
    { agent: where.startsWith("agent:") ? where.slice(6) : where.startsWith("project:") && typeof k.agent === "string" && k.agent ? k.agent : undefined, project: where.startsWith("project:") ? where.slice(8) : undefined, run: k.run });
}

// A kept line with a project is that project's note: its agent, if any, is who wrote it, not whose it is.
// What a rule reaches, and where a note is, goes by the project (rules.service.ts, ruleopt.service.ts).
export const isProjectNote = (e: Pick<EvidenceLine, "kind" | "project">) => e.kind === "kept" && !!e.project && e.project !== "general"; // GENERAL (conversations.service.ts): not a project of its own

// A correction that counts against a rule: what "your corrections" are when the rule engine asks
// whether to retire one (ruleopt.service.ts), and what has a run's rules checked (rulecheck.service.ts).
// The same thing asked again says the answer missed, not that a rule was wrong.
export const isCorrection = (e: Pick<EvidenceLine, "kind" | "how">) => e.kind === "correction" && e.how !== "retry";

// ---------- Recording ----------
// Whoever wants to hear of each line as it's written (rulecheck.service.ts: a correction has the
// run's rules checked). A listener that throws is ignored, like a line that can't be written.
type Listener = (line: EvidenceLine) => void;
const listeners: Listener[] = [];
export function onEvidence(fn: Listener): () => void {
  listeners.push(fn);
  return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
}
export function recordEvidence(line: EvidenceLine | null): void {
  if (!line) return;
  try {
    appendLine(EVIDENCE_PATH, JSON.stringify(line));
    trimEvidence();
  } catch { /* never throws: a line of evidence lost is no reason to fail what made it */ }
  for (const fn of listeners) { try { fn(line); } catch { /* nor is a listener */ } }
}

// Once the file is large, keep its newer half and put the older half in the archive.
export function trimEvidence(maxBytes = MAX_FILE_BYTES): boolean {
  try { if (statSync(EVIDENCE_PATH).size <= maxBytes) return false; } catch { return false; }
  return trimLog(EVIDENCE_PATH, "rule-evidence", halfOver(maxBytes));
}

// ---------- Reading ----------
const isEvidence = (e: EvidenceLine) => e && typeof e.time === "string" && typeof e.kind === "string";
export function allEvidence(): EvidenceLine[] {
  try { return readJsonl<EvidenceLine>(EVIDENCE_PATH).filter(isEvidence); }
  catch { return []; }
}

// ---------- Built from the records already on file ----------
// Once, by hand (scripts/rule-evidence-backfill.ts): every signal, rating and kept note in camp/
// that's evidence, merged with what's in the log already (a line already there isn't added twice),
// and the whole log written out again in time order. Returns how many lines it added, by kind.
const SOURCES = { signals: campFile("signals.jsonl"), feedback: campFile("feedback.jsonl"), kept: campFile("memory-log.jsonl") } as const;
const keyOf = (e: EvidenceLine) => `${e.kind}|${e.how}|${e.ref}`;
export function backfillEvidence(judge?: (text: string) => boolean): Record<EvidenceKind, number> {
  const added: Record<EvidenceKind, number> = { correction: 0, rating: 0, kept: 0 };
  const found = [
    ...readJsonl<SignalRecord>(SOURCES.signals).map((s) => fromSignal(s, judge)),
    ...readJsonl<FeedbackRecord>(SOURCES.feedback).map(fromFeedback),
    ...readJsonl<KeptRecord>(SOURCES.kept).map(fromKept),
  ];
  // The log as it is when it's merged, under its lock: a line recorded meanwhile is kept, not written over.
  let there = false;
  const merged = (text: string): string | null => {
    there = true;
    const have = parseJsonl<EvidenceLine>(text).filter(isEvidence);
    const seen = new Set(have.map(keyOf));
    const fresh: EvidenceLine[] = [];
    for (const e of found) {
      if (!e || seen.has(keyOf(e))) continue;
      seen.add(keyOf(e));
      fresh.push(e);
      added[e.kind]++;
    }
    if (!fresh.length) return null;
    return [...have, ...fresh].sort((a, b) => Date.parse(a.time) - Date.parse(b.time)).map((e) => JSON.stringify(e)).join("\n") + "\n";
  };
  rewriteLog(EVIDENCE_PATH, merged);
  // No log yet: its first lines, still under the lock, so two processes starting together don't
  // each write them. Whichever comes second finds the log there by then, and merges into it.
  if (!there) changingFile(EVIDENCE_PATH, () => {
    rewriteLog(EVIDENCE_PATH, merged);
    if (there) return;
    const all = merged("");
    if (all) appendLine(EVIDENCE_PATH, all.trimEnd());
  });
  return added;
}
