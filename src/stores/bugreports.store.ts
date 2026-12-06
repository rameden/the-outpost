// Bug reports on disk (camp/bugreports/<id>/): one folder per report, holding report.json
// (src/shared/bugreport.ts), its pictures in shots/, and summary.json, the line the list shows of
// it. The folder is the whole record: nothing in it points outside itself or names this machine,
// so it can be copied or sent as it is.
//
// A report is written whole or not at all: its files go into a folder beside the others
// (.new-<id>), which is renamed into place once they're all there. What a crash leaves behind is
// swept: a .new- folder nobody finished, and a folder with pictures and no report.json (which is
// what a crash left before reports were written this way).
//
// The list reads each report's summary.json, a few hundred bytes, and not its report.json, which
// with request bodies runs to megabytes. A report saved before summaries were kept gets one the
// first time it's listed.
//
// Three limits, since a report holds what a page said and sent: no more than MAX_REPORTS of them,
// no more than MAX_REPORT_BYTES together (past either, a new one is refused until some are
// deleted: nothing is thrown away to make room), and none kept longer than MAX_REPORT_DAYS.
//
// The days are counted from when this outpost first had the report: saved it, or first found its
// folder here. Those times are the outpost's own, kept beside the folders (.listed.json) and not
// inside them, so a folder copied in from elsewhere starts its days when it arrives, whatever its
// files' dates and its own summary say. Nothing here sweeps by itself: saving and listing delete
// nothing. sweepReports is called by the clock (ticks.service.ts, through tidyReports in
// reportkeeping.service.ts, which says what went and holds back a report something still refers to).
//
// cuts.json, beside report.json, is what you chose to leave out of what's made from the report
// (ReportCut), kept when you said to keep it with the report: a later ticket's draft starts from
// it, and the crew's reading of the report is cut the same way (reportcut.service.ts). The report
// and its pictures are never changed by it.
//
// The crew's file tools can't open the folder (tools.tool.ts): a report holds what a page said and
// sent, so it reaches them through the bug_report tool, marked as data.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUG_REPORT_VERSION, isFailed, MAX_REPORTS, MAX_REPORT_BYTES, MAX_REPORT_DAYS, type BugReport, type BugReportSummary } from "../shared/bugreport.js";
import { SHOT_NAME } from "../shared/reportpack.js";
import { writeJsonAtomic } from "../utils/atomic.js";
import { refuse } from "../utils/http.js";
import { campDir } from "../config/paths.js";

export const REPORTS_DIR = campDir("bugreports");
export { MAX_REPORTS, MAX_REPORT_BYTES, MAX_REPORT_DAYS };
export type ReportLimits = { count: number; bytes: number; days: number };
const LIMITS: ReportLimits = { count: MAX_REPORTS, bytes: MAX_REPORT_BYTES, days: MAX_REPORT_DAYS };
const DAY = 24 * 60 * 60 * 1000;
const UNFINISHED_MS = 10 * 60_000; // how long a half-written folder is left alone (one being written now is younger)
const ID_RE = /^br-[a-z0-9]{8}$/;
const NEW_RE = /^\.new-br-[a-z0-9]{8}$/;
const SHOT_RE = SHOT_NAME;

export const newReportId = () => `br-${randomBytes(6).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "0").slice(0, 8)}`;
const dirOf = (id: string) => join(REPORTS_DIR, id);

const isReport = (r: any): r is BugReport => !!r && typeof r === "object" && typeof r.id === "string" && ID_RE.test(r.id) && typeof r.version === "number"
  && typeof r.title === "string" && typeof r.created === "string" && Array.isArray(r.steps) && Array.isArray(r.console) && Array.isArray(r.network)
  && !!r.start && typeof r.start.url === "string" && !!r.viewport;

// ---- the summary kept beside each report ----

// The list's line of a report, with what the limits go by: the version of the report it was made
// from (one from a newer Outpost isn't listed), the folder's size, and which report.json and
// which pictures it was made from (`of`: the file's size and time, and the time of the pictures'
// folder), so a summary is made again when the report under it has changed.
type Kept = BugReportSummary & { version: number; bytes: number; of: { size: number; mtime: number; shots: number } };
const SUMMARY = "summary.json";

const summary = (r: BugReport): BugReportSummary => ({ id: r.id, title: r.title, created: r.created, url: r.start.url, steps: r.steps.length,
  errors: r.console.filter((l) => l.level === "error").length, failed: r.network.filter(isFailed).length, ...(r.from ? { from: r.from.via } : {}) });
const whole = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const isKept = (k: any, id: string): k is Kept => !!k && typeof k === "object" && k.id === id && typeof k.version === "number" && typeof k.title === "string" && typeof k.created === "string"
  && typeof k.url === "string" && whole(k.steps) && whole(k.errors) && whole(k.failed) && whole(k.bytes)
  && !!k.of && typeof k.of === "object" && whole(k.of.size) && whole(k.of.mtime) && whole(k.of.shots)
  && (k.from === undefined || k.from === "file" || k.from === "link");
const shown = (k: Kept): BugReportSummary => ({ id: k.id, title: k.title, created: k.created, url: k.url, steps: k.steps, errors: k.errors, failed: k.failed, ...(k.from ? { from: k.from } : {}) });

// A JSON file, or nothing: read quietly (these are looked at on every listing, and a file that
// can't be parsed is dealt with by what calls this, not copied aside each time).
function quiet(path: string): unknown {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; }
}
// A folder's report. "broken": the file is there and read, and isn't a report (it doesn't parse,
// or isn't this folder's). Nothing: there's no file, or it can't be read just now, which says
// nothing about what's in it.
// ("unread": there's a report.json and it can't be read, for its permissions or the disk's own
// reasons. What's in it can't be said, and it's there all the same.)
function reportIn(id: string): BugReport | "broken" | "unread" | undefined {
  let text: string;
  try { text = readFileSync(join(dirOf(id), "report.json"), "utf8"); } catch (e) { return (e as NodeJS.ErrnoException)?.code === "ENOENT" ? undefined : "unread"; }
  try { const r = JSON.parse(text); return isReport(r) && r.id === id ? r : "broken"; } catch { return "broken"; }
}

// Everything in a report's folder, as the size limit counts it.
function sizeOf(dir: string): number {
  let n = 0;
  const add = (path: string) => { try { n += statSync(path).size; } catch { /* gone */ } };
  add(join(dir, "report.json"));
  add(join(dir, SUMMARY));
  try { for (const name of readdirSync(join(dir, "shots"))) add(join(dir, "shots", name)); } catch { /* no pictures */ }
  return n;
}
// What a summary is made from, as the files are now.
function madeFrom(dir: string): Kept["of"] | undefined {
  try {
    const st = statSync(join(dir, "report.json"));
    let shots = 0;
    try { shots = Math.round(statSync(join(dir, "shots")).mtimeMs); } catch { /* no pictures */ }
    return { size: st.size, mtime: Math.round(st.mtimeMs), shots };
  } catch { return undefined; }
}
// A summary for a report, with the folder's size: its files, and the summary itself (as near as
// can be said before it's written: never under).
function summarize(r: BugReport, dir: string, of: Kept["of"]): Kept {
  const made: Kept = { ...summary(r), version: r.version, bytes: 0, of };
  let files = 0;
  try { files += statSync(join(dir, "report.json")).size; } catch { /* gone */ }
  try { for (const name of readdirSync(join(dir, "shots"))) { try { files += statSync(join(dir, "shots", name)).size; } catch { /* gone */ } } } catch { /* no pictures */ }
  made.bytes = files + Buffer.byteLength(JSON.stringify(made, null, 2)) + 32;
  return made;
}

// A report's summary. The one in the folder is believed only if this outpost has had the report
// before (known: a folder that has just turned up brings a summary somebody else wrote), it was
// made from the report.json and the pictures that are there now, and its size is one a folder
// holding that report.json could have. Otherwise it's made again from the report and written
// beside it. "broken": the folder's report.json isn't a report. "unread": it can't be read, and
// there's no summary of it to go by. Nothing: no report.json.
function keptOf(id: string, known: boolean): Kept | "broken" | "unread" | undefined {
  const dir = dirOf(id);
  const of = madeFrom(dir);
  if (!of) return undefined;
  if (known) {
    const k = quiet(join(dir, SUMMARY));
    if (isKept(k, id) && k.of.size === of.size && k.of.mtime === of.mtime && k.of.shots === of.shots && k.bytes >= of.size) return k;
  }
  const r = reportIn(id);
  if (r === undefined || r === "broken" || r === "unread") return r;
  const made = summarize(r, dir, of);
  try { writeJsonAtomic(join(dir, SUMMARY), made); } catch { /* next time */ }
  return made;
}
const ids = (): string[] => { try { return readdirSync(REPORTS_DIR).filter((n) => ID_RE.test(n)); } catch { return []; } };

// Every folder with a report.json: the reports, the folders whose report.json isn't one, and the
// ones whose report.json can't be read. The last two aren't listed, but take up room all the
// same, and are counted for the size limit. One that isn't a report goes soon (sweepReports);
// one that can't be read may be a report yet, so it's kept its days like one, from when it was
// first here, and goes when they're up.
type Held = { kept: Kept[]; broken: { id: string; bytes: number }[]; unread: { id: string; bytes: number }[]; notes: Record<string, Note>; fresh: Set<string> };
function everyHeld(now = Date.now()): Held {
  const was = readNotes();
  const kept: Kept[] = [], broken: Held["broken"] = [], unread: Held["unread"] = [];
  for (const id of ids()) {
    const k = keptOf(id, id in was);
    if (k === "broken") broken.push({ id, bytes: sizeOf(dirOf(id)) });
    else if (k === "unread") unread.push({ id, bytes: sizeOf(dirOf(id)) });
    else if (k) kept.push(k);
  }
  return { kept, broken, unread, ...firstHere([...kept.map((k) => k.id), ...unread.map((u) => u.id)], now, was) };
}

// ---- when each report was first here, and last opened ----

// id → when this outpost first had it, and when it was last opened (read, or one of its pictures
// asked for). A report that isn't in it yet is put in as of now, and one whose folder has gone is
// taken out. A file that can't be read starts everyone's days again: that keeps reports longer,
// never shorter.
//
// The clock isn't trusted further than it has to be. A first time that's in the future, or from
// before reports were kept this way, was written while the clock was wrong, and is set again to
// now. While the clock itself says a time from before then, nothing is set and nothing is swept.
// due: when a sweep first found it past its days (it's deleted by a later one: sweepReports).
type Note = { first: string; read?: string; due?: string };
const LISTED = join(REPORTS_DIR, ".listed.json");
export const FIRST_POSSIBLE = Date.parse("2026-12-01T00:00:00.000Z");
const CLOCK_SLACK = 5 * 60_000;
const OPEN_MS = DAY; // a report opened this recently isn't swept: it may be on the page now
const clockOk = (now: number) => now >= FIRST_POSSIBLE;
const timeOk = (at: unknown, now: number): at is string => { const t = typeof at === "string" ? Date.parse(at) : NaN; return Number.isFinite(t) && t >= FIRST_POSSIBLE && t <= now + CLOCK_SLACK; };

function readNotes(): Record<string, Note> {
  const read = quiet(LISTED);
  const out: Record<string, Note> = {};
  if (!read || typeof read !== "object" || Array.isArray(read)) return out;
  for (const [id, v] of Object.entries(read as Record<string, unknown>)) {
    if (!ID_RE.test(id)) continue;
    if (typeof v === "string") out[id] = { first: v }; // (as it was first kept: the time alone)
    else if (v && typeof v === "object" && typeof (v as Note).first === "string") out[id] = { first: (v as Note).first, ...(typeof (v as Note).read === "string" ? { read: (v as Note).read } : {}), ...(typeof (v as Note).due === "string" ? { due: (v as Note).due } : {}) };
  }
  return out;
}
// fresh: the reports whose first time was set by this call (new here, or set again).
function firstHere(have: string[], now = Date.now(), was = readNotes()): { notes: Record<string, Note>; fresh: Set<string> } {
  const notes: Record<string, Note> = {}, fresh = new Set<string>();
  let changed = Object.keys(was).length !== have.length;
  for (const id of have) {
    const n = was[id];
    if (n && (timeOk(n.first, now) || (!clockOk(now) && Number.isFinite(Date.parse(n.first))))) { notes[id] = n; continue; }
    notes[id] = { first: new Date(now).toISOString(), ...(n?.read ? { read: n.read } : {}) };
    fresh.add(id);
    changed = true;
  }
  if (changed) try { writeJsonAtomic(LISTED, notes); } catch { /* next time */ }
  return { notes, fresh };
}
// A report was opened: kept here at once, and in the file no more than once an hour.
const opened = new Map<string, number>();
function noteOpened(id: string, now = Date.now()): void {
  const last = opened.get(id) ?? 0;
  opened.set(id, now);
  if (now - last < 60 * 60_000 && now >= last) return;
  try {
    const notes = readNotes();
    if (!notes[id]) return;
    notes[id] = { ...notes[id], read: new Date(now).toISOString() };
    writeJsonAtomic(LISTED, notes);
  } catch { /* it's still kept here */ }
}
const lastOpened = (id: string, n: Note | undefined, now: number): number => Math.max(opened.get(id) ?? 0, timeOk(n?.read, now) ? Date.parse(n!.read!) : 0);

// What this run of the server has listed or opened, and when by a clock that can't be set: how
// long the process has been up (performance.now). A report seen in the last day by that clock
// isn't swept, whatever the date says: it may be on the page now, and a date that's wrong by a
// year says nothing about that.
const seen = new Map<string, number>();
const sawNow = (ids: string[]) => { const up = performance.now(); for (const id of ids) seen.set(id, up); };
const seenLately = (id: string, up: number): boolean => { const at = seen.get(id); return at !== undefined && up - at < OPEN_MS; };

// When the sweep last ran, by the date then, kept beside the folders. The date having moved on
// from it by more than JUMP_MS isn't taken as that much time gone by: the clock was set forward,
// or the outpost was off, and which can't be told. A week of it is counted, the first times are
// moved on by the rest, and that sweep deletes nothing for age. A sweep with no such note (the
// first one) measures the date against the newest time the store has written instead, a
// report's first-listed or last-opened time, and deletes nothing for age whatever that says; one
// whose note is from a time ahead of the date leaves age alone too. Each writes the note.
//
// And no report is deleted by the first sweep to find it past its days. That sweep only notes
// when (due), and a later one, most of a day on by the notes' own times and with the date not
// having jumped between, deletes it if it's still past them. So one sweep under a wrong date
// deletes nothing, whatever notes it had to go by, and nor do two with a restart between: the
// date has to stay wrong for most of a day with the server running through two sweeps.
const SWEPT = join(REPORTS_DIR, ".swept.json");
export const JUMP_MS = 7 * DAY, DUE_MS = 20 * 60 * 60_000;
const lastSwept = (): number => { const at = (quiet(SWEPT) as { at?: unknown } | undefined)?.at; return typeof at === "string" ? Date.parse(at) : NaN; };

// ---- sweeping ----

// Take away what shouldn't be there: a folder a crash left half-written, a folder whose
// report.json isn't a report (it's in no list, so nobody would find it to delete), and a report
// this outpost has had for longer than MAX_REPORT_DAYS (one whose report.json can't be read
// included: counted with the broken ones when it goes, there being no line of the list to say).
// Not a report `keep` says something still refers to, nor one opened in the last day, nor one
// this run of the server has listed or opened in the last day it's been up, nor one whose first
// time was only set by this very sweep, nor any at all while the clock says a time from before
// reports were kept this way or has moved on by more than a week since the sweep before.
// Answers what went and what was held back, for whoever called to say so: nothing is deleted
// without a word.
// (up: how long the server has been up, in milliseconds, unless a test says.)
export type Swept = { unfinished: number; broken: number; old: BugReportSummary[]; held: number; open: number };
export function sweepReports(o: { now?: number; up?: number; limits?: ReportLimits; keep?: (id: string) => boolean } = {}): Swept {
  const now = o.now ?? Date.now(), up = o.up ?? performance.now(), limits = o.limits ?? LIMITS;
  const out: Swept = { unfinished: 0, broken: 0, old: [], held: 0, open: 0 };
  let names: string[] = [];
  try { names = readdirSync(REPORTS_DIR); } catch { return out; }
  const { kept, broken, unread, notes, fresh } = everyHeld(now);
  const notReports = new Set(broken.map((b) => b.id));
  for (const name of names) {
    const dir = join(REPORTS_DIR, name);
    try {
      const half = NEW_RE.test(name) || (ID_RE.test(name) && !existsSync(join(dir, "report.json")));
      if (!half && !notReports.has(name)) continue;
      if (now - statSync(dir).mtimeMs < UNFINISHED_MS) continue;
      rmSync(dir, { recursive: true, force: true });
      if (half) out.unfinished++; else out.broken++;
    } catch { /* another time */ }
  }
  if (!clockOk(now)) return out;
  // How far the date has moved on since the sweep before, and whether that's to be believed.
  // (With no note of a sweep before: since the newest time written here that this sweep didn't write.)
  const noted = lastSwept();
  const written = Object.entries(notes).flatMap(([id, n]) => (fresh.has(id) ? [] : [Date.parse(n.first), timeOk(n.read, now) ? Date.parse(n.read!) : NaN])).filter(Number.isFinite);
  const before = Number.isFinite(noted) ? noted : written.length ? Math.max(...written) : NaN, since = now - before;
  try { writeJsonAtomic(SWEPT, { at: new Date(now).toISOString() }); } catch { /* next time */ }
  if (!(since >= 0)) return out; // (nothing to go by, or a time from ahead of the date)
  if (since > JUMP_MS) {
    const moved: Record<string, Note> = {};
    for (const [id, n] of Object.entries(notes)) { const { due: _, ...rest } = n; moved[id] = { ...rest, first: new Date(Math.min(now, Date.parse(n.first) + since - JUMP_MS)).toISOString() }; }
    try { writeJsonAtomic(LISTED, moved); } catch { /* next time */ }
    return out;
  }
  if (!Number.isFinite(noted)) return out;
  const gone = new Set<string>();
  const lines = new Map(kept.map((k) => [k.id, k]));
  let marked = false;
  for (const k of [...kept, ...unread]) {
    const note = notes[k.id];
    if (fresh.has(k.id) || !(now - Date.parse(note.first) > limits.days * DAY)) { if (note.due) { delete note.due; marked = true; } continue; }
    // Past its days: noted by the first sweep to find it so, and deleted by one most of a day after.
    const due = Date.parse(note.due ?? "");
    if (!(due >= FIRST_POSSIBLE && due <= now)) { note.due = new Date(now).toISOString(); marked = true; continue; }
    if (now - due < DUE_MS) continue;
    if (o.keep?.(k.id)) { out.held++; continue; }
    if (seenLately(k.id, up) || now - lastOpened(k.id, notes[k.id], now) < OPEN_MS) { out.open++; continue; }
    try {
      rmSync(dirOf(k.id), { recursive: true, force: true });
      gone.add(k.id); seen.delete(k.id);
      const line = lines.get(k.id);
      if (line) out.old.push(shown(line)); else out.broken++;
    } catch { /* another time */ }
  }
  if (gone.size || marked) {
    for (const id of gone) delete notes[id];
    try { writeJsonAtomic(LISTED, notes); } catch { /* next time */ }
  }
  return out;
}

// ---- saving and reading ----

// Is there room for one more? Says why not, as a refusal: the page shows its words.
export function roomForReport(limits: ReportLimits = LIMITS): void {
  const { kept: all, broken, unread } = everyHeld();
  if (all.length >= limits.count) throw refuse(409, `There are already ${limits.count} bug reports: delete some you no longer need first.`);
  // (A folder whose report.json isn't a report is in no list, and takes up room all the same.)
  if (all.reduce((n, k) => n + k.bytes, 0) + [...broken, ...unread].reduce((n, b) => n + b.bytes, 0) >= limits.bytes) throw refuse(409, `The bug reports already take up ${Math.round(limits.bytes / 1024 / 1024)} MB: delete some you no longer need first.`);
}

// Save a new report with its pictures (name → JPEG): those a step names, or the report as the
// page was left, and no others. Written whole or not at all. Refused once there are too many, or
// they take up too much: delete some first. Answers its line of the list.
export function saveReport(report: BugReport, shots: Map<string, Buffer>, limits: ReportLimits = LIMITS): BugReportSummary {
  if (!ID_RE.test(report.id)) throw refuse(400, "That isn't a report's id.");
  roomForReport(limits);
  const dir = dirOf(report.id), making = join(REPORTS_DIR, `.new-${report.id}`);
  if (existsSync(dir)) throw refuse(409, "There's already a report with that id.");
  rmSync(making, { recursive: true, force: true });
  try {
    mkdirSync(join(making, "shots"), { recursive: true });
    const named = new Set([...report.steps.map((s) => s.shot), report.endShot]);
    for (const [name, data] of shots) if (SHOT_RE.test(name) && named.has(name)) writeFileSync(join(making, "shots", name), data);
    writeJsonAtomic(join(making, "report.json"), report);
    const kept = summarize(report, making, madeFrom(making)!);
    writeJsonAtomic(join(making, SUMMARY), kept);
    renameSync(making, dir);
    firstHere([...Object.keys(readNotes()).filter((id) => id !== report.id && existsSync(join(dirOf(id), "report.json"))), report.id]); // when it was first here
    return shown(kept);
  } catch (e) {
    rmSync(making, { recursive: true, force: true });
    throw e;
  }
}

// One report, or nothing if it's gone. One written by a newer Outpost is refused, not half-read.
export function loadReport(id: unknown): BugReport | undefined {
  if (typeof id !== "string" || !ID_RE.test(id)) return undefined;
  const r = reportIn(id);
  if (!r || r === "broken" || r === "unread") return undefined;
  noteOpened(id);
  sawNow([id]);
  if (r.version > BUG_REPORT_VERSION) throw refuse(409, "That report was made by a newer Outpost than this one: update to read it.");
  return r;
}

// Every report, newest first, from their summaries. (One from a newer Outpost isn't listed.)
export function listReports(): BugReportSummary[] {
  const listed = everyHeld().kept.filter((k) => k.version <= BUG_REPORT_VERSION).map(shown).sort((a, b) => b.created.localeCompare(a.created));
  sawNow(listed.map((r) => r.id));
  return listed;
}

// One of a report's pictures: its bytes, or nothing.
export function reportShot(id: unknown, name: unknown): Buffer | undefined {
  if (typeof id !== "string" || !ID_RE.test(id) || typeof name !== "string" || !SHOT_RE.test(name)) return undefined;
  const path = join(dirOf(id), "shots", name);
  try { if (!statSync(path).isFile()) return undefined; const data = readFileSync(path); noteOpened(id); sawNow([id]); return data; } catch { return undefined; }
}

// The cut kept with a report, as it was written (reportcut.service.ts checks it against the
// report before it's used), or nothing if none is kept. "unread": there's one and it can't be read,
// which is never taken as "nothing left out".
const CUTS = "cuts.json";
export function keptCut(id: string): unknown {
  if (!ID_RE.test(id)) return undefined;
  let text: string;
  try { text = readFileSync(join(dirOf(id), CUTS), "utf8"); } catch (e) { return (e as NodeJS.ErrnoException)?.code === "ENOENT" ? undefined : "unread"; }
  try { return JSON.parse(text); } catch { return "unread"; }
}
// Keep a cut with a report, or with nothing, drop the one kept.
export function keepCut(id: string, cut: object | null): void {
  if (!ID_RE.test(id) || !existsSync(join(dirOf(id), "report.json"))) throw refuse(404, "That report isn't there any more.");
  if (cut) writeJsonAtomic(join(dirOf(id), CUTS), cut);
  else rmSync(join(dirOf(id), CUTS), { force: true });
}

export function removeReport(id: unknown): boolean {
  if (typeof id !== "string" || !ID_RE.test(id) || !existsSync(dirOf(id))) return false;
  rmSync(dirOf(id), { recursive: true, force: true });
  return true;
}
