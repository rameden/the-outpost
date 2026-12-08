// Where each remembered line came from, and the one note the whole crew shares about you.
//
//   camp/memory-log.jsonl   one line per thing kept: where it went (a crew member's memory, a
//                           project's notes, the note about you), the run it came from, and how
//                           (the crew's own remember, your feedback, a suggestion you approved, you)
//   camp/about-you.md       what's true of you whoever you're working with: how you like answers,
//                           what to call things. Loaded into every crew member's prompt, so you
//                           don't teach each of them the same thing.
//
// This file depends on nothing else in the camp, so memory.service.ts and projects.service.ts can both use it.

import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { appendLine, readJsonl, writeAtomic } from "../utils/atomic.js";
import { redact } from "../utils/redact.js";
import { stripInvisible } from "../utils/injection.js";
import { cleanEntry, fitMemory, type Meaning } from "../services/memory/memfit.service.js";
import { today } from "../utils/helpers.js";
import { w } from "../services/crew/words.service.js";
import { noteWritten } from "../services/memory/searchindex.service.js";
import { fromKept, recordEvidence } from "./evidence.store.js";
import { campDir, campFile } from "../config/paths.js";

// A place things are kept: "agent:<id>", "project:<id>", or "about".
export type Where = string;
export type KeptHow = "remember" | "feedback" | "suggestion" | "you" | "tidy" | "auto"; // auto: kept on its own (the levels: levels.service.ts)
// What a line was distilled from, when it wasn't a run: review comments on merged pull requests
// (prstudy.service.ts), by these reviewers, on these pull requests of that repository.
export type KeptSource = { kind: "pr-review"; repo: string; reviewers: string[]; prs: number[] };
// project: for a crew member's note, the project its conversation was filed under when it was kept
// (the rule engine's placement reads it: rules.service.ts, keptIn).
// from: who suggested it, for a suggested note kept (levels.service.ts, KeepFrom): a PR study's or a
// debrief's makes it external to the rule engine (evidence.store.ts, externalOrigin).
export type KeptLine = { time: string; where: Where; text: string; how: KeptHow; run?: string; source?: KeptSource; project?: string; from?: string; agent?: string };

const LOG = campFile("memory-log.jsonl");
// A line by its words alone: no dash, date or pin, so it's the same line whether or not it's pinned.
// Redacted (utils/redact.ts), so a note found by its words is still found once a whole-file write
// has redacted the credential in it, and the same note with or without one is one note.
export const norm = (text: string) => redact(stripInvisible(text)).replace(/^-\s*(\d{4}-\d{2}-\d{2}\s+)?(📌\s*)?/u, "").replace(/\s+/g, " ").trim().toLowerCase();

// agent: the crew member who wrote it, where that's known (remember, project_remember, a learning review's keep).
// Older lines have none.
export function logKept(where: Where, text: string, how: KeptHow, run?: string, source?: KeptSource, project?: string, from?: string, agent?: string) {
  try {
    const line: KeptLine = { time: new Date().toISOString(), where, text: redact(stripInvisible(text).replace(/\s+/g, " ").trim()).slice(0, 600), how, ...(run ? { run } : {}), ...(source ? { source } : {}), ...(project ? { project } : {}), ...(from ? { from } : {}), ...(agent ? { agent } : {}) };
    appendLine(LOG, JSON.stringify(line));
    recordEvidence(fromKept(line)); // every note kept is evidence for the rules (evidence.store.ts)
  } catch { /* a missing origin is no loss */ }
}

// A line kept from your own feedback that comes close to one already there (memory.service.ts,
// appendMemory). It's kept all the same, as you said it; this is so the duplicate can be seen and
// merged later. camp/memory-near.jsonl, one line each.
const NEAR_LOG = campFile("memory-near.jsonl");
export type NearLine = { time: string; where: Where; text: string; near: { text: string; score: number; by: "words" | "meaning" } };
export function logNear(where: Where, text: string, near: NearLine["near"]) {
  try { appendLine(NEAR_LOG, JSON.stringify({ time: new Date().toISOString(), where, text, near } satisfies NearLine)); } catch { /* no loss */ }
}
export const nearLog = (): NearLine[] => (existsSync(NEAR_LOG) ? readJsonl<NearLine>(NEAR_LOG) : []);

let cache: { key: string; lines: KeptLine[] } | null = null;
function all(): KeptLine[] {
  if (!existsSync(LOG)) return [];
  const st = statSync(LOG);
  const key = `${process.cwd()}|${st.mtimeMs}:${st.size}`;
  if (cache?.key === key) return cache.lines;
  const lines = readJsonl<KeptLine>(LOG);
  cache = { key, lines };
  return lines;
}
// For one place: what's known of each line's origin, by the line's own words (the newest wins).
export function originsOf(where: Where): Map<string, KeptLine> {
  const out = new Map<string, KeptLine>();
  for (const l of all()) if (l.where === where) out.set(norm(l.text), l);
  return out;
}

// ---------- About you ----------
export const ABOUT_PATH = campFile("about-you.md");
export const ABOUT_MAX = 2500; // characters loaded into a prompt
export const ABOUT_FLOOR = 1000; // what's left of it however many camp-wide rules there are (15 long ones would take it all)
// The room the note about you gets in a prompt once the camp-wide rules take theirs: never under ABOUT_FLOOR.
export const aboutRoom = (campRules: number) => Math.max(ABOUT_FLOOR, ABOUT_MAX - campRules);

export function readAbout(): string {
  try { return readFileSync(ABOUT_PATH, "utf8").trim(); } catch { return ""; }
}
export function writeAbout(text: string) {
  const body = redact(stripInvisible(String(text).trim())).slice(0, 20_000);
  writeAtomic(ABOUT_PATH, body + (body ? "\n" : ""));
  noteWritten();
}
export function addAbout(text: string, how: KeptHow = "remember", run?: string) {
  mkdirSync(campDir(), { recursive: true });
  const line = cleanEntry(text);
  if (!line) return; // nothing but a date, or nothing at all: refused
  const prior = existsSync(ABOUT_PATH) ? readFileSync(ABOUT_PATH, "utf8").replace(/\n+$/, "") : "";
  writeAtomic(ABOUT_PATH, (prior ? prior + "\n" : "") + `- ${today()} ${line}\n`);
  noteWritten();
  logKept("about", line, how, run);
}
// For every crew member's prompt. Empty until something's been noted.
// task: the request this run is for, so older lines that bear on it are kept when the note is long.
// meaning: how close a line is to the request by meaning, when that's known (meaning.service.ts).
// room: what's left of ABOUT_MAX once the camp-wide rules are in (aboutRoom; rules.store.ts).
export function aboutBlock(task = "", meaning?: Meaning, room = ABOUT_MAX): string {
  const text = readAbout();
  if (!text) return "";
  const body = fitMemory(text, room, task, meaning).text;
  return `## About the user (${campFile("about-you.md")}: shared by the whole ${w("crew")}; add to it with remember, about "user")\n` + body;
}
