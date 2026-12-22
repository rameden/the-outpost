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

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import { appendLine, changingFile, readJsonl, rewriteLog, writeAtomic } from "../utils/atomic.js";
import { type Cut, newestOver, trimLog } from "./archive.store.js";
import { redact } from "../utils/redact.js";
import { stripInvisible } from "../utils/injection.js";
import { cleanEntry, fitMemory, parseEntry, type Meaning } from "../services/memory/memfit.service.js";
import { today } from "../utils/helpers.js";
import { w } from "../services/crew/words.service.js";
import { noteWritten } from "../services/memory/searchindex.service.js";
import { externalOrigin, fromKept, recordEvidence } from "./evidence.store.js";
import { agentDir, agentsDir, campDir, campFile, projectsDir } from "../config/paths.js";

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

export const MEMLOG_PATH = campFile("memory-log.jsonl");
export const MEMLOG_MAX = 2000;
const MEMLOG_SLACK = 200;
const DEDUPE_MS = 5000;
// A line by its words alone: no dash, date or pin, so it's the same line whether or not it's pinned.
// Redacted (utils/redact.ts), so a note found by its words is still found once a whole-file write
// has redacted the credential in it, and the same note with or without one is one note.
export const norm = (text: string) => redact(stripInvisible(text)).replace(/^-\s*(\d{4}-\d{2}-\d{2}\s+)?(📌\s*)?/u, "").replace(/\s+/g, " ").trim().toLowerCase();

// The log as last read, with the file's stamp and size then. size: so a line this process adds can
// be added to what's held without reading the file again, when the file grew by just that line.
let cache: { key: string; size: number; lines: KeptLine[] } | null = null;
const stamp = (st: { mtimeMs: number; size: number }) => `${process.cwd()}|${st.mtimeMs}:${st.size}`;
function all(): KeptLine[] {
  if (!existsSync(MEMLOG_PATH)) { cache = null; return []; }
  const st = statSync(MEMLOG_PATH), key = stamp(st);
  if (cache?.key === key) return cache.lines;
  const lines = readJsonl<KeptLine>(MEMLOG_PATH);
  cache = { key, size: st.size, lines };
  return lines;
}

// Every note currently on disk across about-you.md, each crew member's memory.md, and each
// project's notes.md, keyed as "<where>\n<norm(line)>". Matches keeping.service.ts:describePlace.
function liveNoteKeys(): Set<string> {
  const keys = new Set<string>();
  const scan = (where: Where, file: string) => {
    if (!existsSync(file)) return;
    try {
      for (const raw of readFileSync(file, "utf8").split("\n")) {
        if (!parseEntry(raw)) continue;
        const n = norm(raw);
        if (n) keys.add(`${where}\n${n}`);
      }
    } catch { /* unreadable file: skip */ }
  };
  const dirs = (base: string) => { try { return readdirSync(base); } catch { return []; } };
  scan("about", ABOUT_PATH);
  for (const id of dirs(agentsDir())) scan(`agent:${id}`, posix.join(agentDir(id), "memory.md"));
  for (const id of dirs(projectsDir())) scan(`project:${id}`, projectsDir(id, "notes.md"));
  return keys;
}

// Partition memory-log entries when trimming to `max`: preserve the latest provenance entry for
// every note that still exists on disk (so older live notes keep their origin on the Memory page),
// fill the remaining budget up to `max` with the newest other entries, and archive the rest.
// Both returned arrays preserve original chronological order.
function compactMemoryLog(list: KeptLine[], max: number): { kept: KeptLine[]; archived: KeptLine[] } {
  const cap = Math.max(0, max);
  if (list.length <= cap) return { kept: list, archived: [] };
  const live = liveNoteKeys();
  const latestLive = new Map<string, number>();
  for (let i = 0; i < list.length; i++) {
    const k = `${list[i].where}\n${norm(list[i].text)}`;
    if (live.has(k)) latestLive.set(k, i);
  }
  const keepIdx = new Set<number>(latestLive.values());
  let budget = Math.max(0, cap - keepIdx.size);
  for (let i = list.length - 1; i >= 0 && budget > 0; i--) {
    if (keepIdx.has(i)) continue;
    keepIdx.add(i);
    budget--;
  }
  const kept: KeptLine[] = [];
  const archived: KeptLine[] = [];
  for (let i = 0; i < list.length; i++) {
    if (keepIdx.has(i)) kept.push(list[i]);
    else archived.push(list[i]);
  }
  return { kept, archived };
}

// Keep the latest origin for every note still on disk plus the newest entries up to `max`;
// older superseded or removed-note entries go to the archive.
export function trimMemoryLog(max = MEMLOG_MAX, slack = 0): boolean {
  try {
    const list = all();
    if (list.length <= max + slack || !compactMemoryLog(list, max).archived.length) return false; // a look first, with no lock taken
    const done = trimLog(MEMLOG_PATH, "memory-log", cutKept(max, slack));
    if (done) cache = null;
    return done;
  } catch { cache = null; return false; }
}
// compactMemoryLog for trimLog: asked under the log's lock, of the lines the file has then, which
// stay as they were written. A line that can't be read goes to the archive with the rest.
const cutKept = (max: number, slack: number): Cut => (lines) => {
  if (lines.length <= max + slack) return null;
  const rows = new Map<KeptLine, string>();
  const drop: string[] = [];
  for (const line of lines) {
    let at: KeptLine | null = null;
    try { at = JSON.parse(line); } catch { /* a torn line */ }
    if (at && typeof at === "object" && typeof at.text === "string") rows.set(at, line); else drop.push(line);
  }
  const { kept, archived } = compactMemoryLog([...rows.keys()], max);
  return { keep: kept.map((l) => rows.get(l)!), drop: [...drop, ...archived.map((l) => rows.get(l)!)] };
};

// agent: the crew member who wrote it, where that's known (remember, project_remember, a learning review's keep).
// Older lines have none.
export function logKept(where: Where, text: string, how: KeptHow, run?: string, source?: KeptSource, project?: string, from?: string, agent?: string) {
  try {
    const line: KeptLine = { time: new Date().toISOString(), where, text: redact(stripInvisible(text).replace(/\s+/g, " ").trim()).slice(0, 600), how, ...(run ? { run } : {}), ...(source ? { source } : {}), ...(project ? { project } : {}), ...(from ? { from } : {}), ...(agent ? { agent } : {}) };
    const sameRecent = (prev: KeptLine | undefined) => !!prev
      && prev.where === line.where
      && norm(prev.text) === norm(line.text)
      && prev.how === line.how
      && (prev.run ?? "") === (line.run ?? "")
      && Math.abs(Date.parse(line.time) - Date.parse(prev.time)) < DEDUPE_MS;
    // An immediate follow-up for the same keep (e.g. keeping.service.ts enriching an external keep
    // with source/from right after addLine): merge provenance onto the one entry instead of writing
    // a duplicate row. Emit evidence only if it upgraded to external so rules.service.ts marks the
    // kept piece external. Looked for among the last few lines as this process last read them, and
    // then changed under the log's lock, from the file as it is then: another process may have
    // added lines after it since, and it's still that keep's line that is merged, where it stands.
    if (all().slice(-MERGE_LOOK).some(sameRecent)) {
      let was: KeptLine | null = null, merged: KeptLine | null = null;
      try {
        rewriteLog(MEMLOG_PATH, (text) => {
          const rows = text.split("\n").filter(Boolean);
          for (let at = rows.length - 1; at >= Math.max(0, rows.length - MERGE_LOOK); at--) {
            let prev: KeptLine | undefined;
            try { prev = JSON.parse(rows[at]); } catch { continue; /* a torn line */ }
            if (!prev || typeof prev !== "object" || !sameRecent(prev)) continue;
            was = prev;
            merged = { ...prev, ...line };
            rows[at] = JSON.stringify(merged);
            return rows.join("\n") + "\n";
          }
          return null;
        });
      } catch { was = merged = null; /* the lock couldn't be had: a line of its own, below, as before there was a lock */ }
      cache = null;
      if (was && merged) {
        if (externalOrigin(merged) && !externalOrigin(was)) recordEvidence(fromKept(merged));
        return;
      }
    }
    addToLog(line);
    recordEvidence(fromKept(line)); // every note kept is evidence for the rules (evidence.store.ts)
  } catch { cache = null; /* a missing origin is no loss */ }
}
const MERGE_LOOK = 20; // how far back from the end a keep's own line is looked for: other processes' lines can have come after it

// One more line at the end of the log, archiving the oldest once it's past MEMLOG_MAX + MEMLOG_SLACK.
// What this process holds of the log is kept, with the line added, only when the file has grown by
// exactly this line since it was read: then nobody else has written to it. Otherwise it's let go,
// and the next reader takes the file as it is, another process's lines included.
function addToLog(line: KeptLine) {
  const had = cache;
  const text = JSON.stringify(line);
  appendLine(MEMLOG_PATH, text); // added first, in one write: then the oldest make way, under the log's lock
  cache = null;
  if (had) {
    try {
      const st = statSync(MEMLOG_PATH);
      if (st.size === had.size + Buffer.byteLength(text) + 1) cache = { key: stamp(st), size: st.size, lines: [...had.lines, line] };
    } catch { /* read again next time */ }
  }
  trimMemoryLog(MEMLOG_MAX, MEMLOG_SLACK);
}

// A note's words were changed by hand (keeping.service.ts, editLine): what's known of where it came
// from goes with it, under its new words, with the time it was first kept. It isn't a new keep, so
// it's no new evidence for the rules (and the backfill in evidence.store.ts, which goes by that time,
// takes it for the keep it already has). A note whose origin was never known stays that way.
export function carryOrigin(where: Where, from: string, to: string) {
  try {
    const was = originsOf(where).get(norm(from));
    const text = redact(stripInvisible(to).replace(/\s+/g, " ").trim()).slice(0, 600);
    if (!was || !text || norm(text) === norm(was.text)) return;
    all(); // (so what's held is the log as it is now, for addToLog to add to)
    addToLog({ ...was, text });
  } catch { cache = null; /* a missing origin is no loss */ }
}

// A line kept from your own feedback that comes close to one already there (memory.service.ts,
// appendMemory). It's kept all the same, as you said it; this is so the duplicate can be seen and
// merged later. camp/memory-near.jsonl, one line each.
export const NEAR_LOG_PATH = campFile("memory-near.jsonl");
export const NEAR_MAX = 500;
const NEAR_SLACK = 50;
export type NearLine = { time: string; where: Where; text: string; near: { text: string; score: number; by: "words" | "meaning" } };
export function trimNearLog(max = NEAR_MAX, slack = 0): boolean {
  try {
    if (!existsSync(NEAR_LOG_PATH) || readJsonl<NearLine>(NEAR_LOG_PATH).length <= max + slack) return false;
    return trimLog(NEAR_LOG_PATH, "memory-near", newestOver(max, slack));
  } catch { return false; }
}
export function logNear(where: Where, text: string, near: NearLine["near"]) {
  try {
    const entry: NearLine = {
      time: new Date().toISOString(),
      where,
      text: redact(stripInvisible(text).replace(/\s+/g, " ").trim()).slice(0, 600),
      near: { ...near, text: redact(stripInvisible(near.text).replace(/\s+/g, " ").trim()).slice(0, 600) },
    };
    appendLine(NEAR_LOG_PATH, JSON.stringify(entry)); // added first, in one write: then the oldest make way, under the log's lock
    trimNearLog(NEAR_MAX, NEAR_SLACK);
  } catch { /* no loss */ }
}
export const nearLog = (): NearLine[] => (existsSync(NEAR_LOG_PATH) ? readJsonl<NearLine>(NEAR_LOG_PATH) : []);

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
// All of it, however long: forgetting or editing one note writes the whole file again, so a cut here
// would drop the newest. aboutBlock fits it to its room when it's read.
export function writeAbout(text: string) {
  const body = redact(stripInvisible(String(text).trim()));
  writeAtomic(ABOUT_PATH, body + (body ? "\n" : ""));
  noteWritten();
}
// The note about you is read, changed and written back under its lock, as each crew member's memory is.
export const changingAbout = <T>(fn: () => T): T => changingFile(ABOUT_PATH, fn);
export function addAbout(text: string, how: KeptHow = "remember", run?: string) {
  return changingAbout(() => {
    mkdirSync(campDir(), { recursive: true });
    const line = cleanEntry(text);
    if (!line) return; // nothing but a date, or nothing at all: refused
    const prior = existsSync(ABOUT_PATH) ? readFileSync(ABOUT_PATH, "utf8").replace(/\n+$/, "") : "";
    writeAtomic(ABOUT_PATH, (prior ? prior + "\n" : "") + `- ${today()} ${line}\n`);
    noteWritten();
    logKept("about", line, how, run);
  });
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
