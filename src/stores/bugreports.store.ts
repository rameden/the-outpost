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
// bugreport.service.ts, which says what went and holds back a report something still refers to).
//
// The crew's file tools can't open the folder (tools.tool.ts): a report holds what a page said and
// sent, so it reaches them through the bug_report tool, marked as data.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUG_REPORT_VERSION, isFailed, MAX_REPORTS, MAX_REPORT_BYTES, MAX_REPORT_DAYS, type BugReport, type BugReportSummary } from "../shared/bugreport.js";
import { SHOT_NAME } from "../shared/reportpack.js";
import { readJsonFile, replace, writeJsonAtomic } from "../utils/atomic.js";
import { refuse } from "../utils/http.js";

export const REPORTS_DIR = "camp/bugreports";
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
// from (one from a newer Outpost isn't listed) and the folder's size.
type Kept = BugReportSummary & { version: number; bytes: number };
const SUMMARY = "summary.json";

const summary = (r: BugReport): BugReportSummary => ({ id: r.id, title: r.title, created: r.created, url: r.start.url, steps: r.steps.length,
  errors: r.console.filter((l) => l.level === "error").length, failed: r.network.filter(isFailed).length, ...(r.from ? { from: r.from.via } : {}) });
const isKept = (k: any, id: string): k is Kept => !!k && typeof k === "object" && k.id === id && typeof k.version === "number" && typeof k.title === "string" && typeof k.created === "string"
  && typeof k.url === "string" && typeof k.steps === "number" && typeof k.errors === "number" && typeof k.failed === "number" && typeof k.bytes === "number"
  && (k.from === undefined || k.from === "file" || k.from === "link");
const shown = (k: Kept): BugReportSummary => ({ id: k.id, title: k.title, created: k.created, url: k.url, steps: k.steps, errors: k.errors, failed: k.failed, ...(k.from ? { from: k.from } : {}) });

function sizeOf(dir: string): number {
  let n = 0;
  const add = (path: string) => { try { n += statSync(path).size; } catch { /* gone */ } };
  add(join(dir, "report.json"));
  try { for (const name of readdirSync(join(dir, "shots"))) add(join(dir, "shots", name)); } catch { /* no pictures */ }
  return n;
}

// A report's summary: read, or for a report saved before these were kept, made from the report
// and written beside it. Nothing for a folder that holds no report this Outpost can read.
function keptOf(id: string): Kept | undefined {
  const dir = dirOf(id);
  if (!existsSync(join(dir, "report.json"))) return undefined;
  const k = readJsonFile(join(dir, SUMMARY), null);
  if (isKept(k, id)) return k;
  const r = readJsonFile(join(dir, "report.json"), null);
  if (!isReport(r) || r.id !== id) return undefined;
  const made: Kept = { ...summary(r), version: r.version, bytes: sizeOf(dir) };
  try { writeJsonAtomic(join(dir, SUMMARY), made); } catch { /* next time */ }
  return made;
}
const ids = (): string[] => { try { return readdirSync(REPORTS_DIR).filter((n) => ID_RE.test(n)); } catch { return []; } };
const everyKept = (): Kept[] => { const all = ids().flatMap((id) => keptOf(id) ?? []); firstHere(all.map((k) => k.id)); return all; };

// ---- when each report was first here ----

// id → when this outpost first had it. A report that isn't in it yet is put in as of now, and one
// whose folder has gone is taken out. A file that can't be read starts everyone's days again:
// that keeps reports longer, never shorter.
const LISTED = join(REPORTS_DIR, ".listed.json");
function firstHere(have: string[], now = Date.now()): Record<string, string> {
  const read = readJsonFile(LISTED, null);
  const was: Record<string, unknown> = read && typeof read === "object" && !Array.isArray(read) ? (read as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  let changed = Object.keys(was).length !== have.length;
  for (const id of have) {
    const at = was[id];
    if (typeof at === "string" && Number.isFinite(Date.parse(at))) out[id] = at;
    else { out[id] = new Date(now).toISOString(); changed = true; }
  }
  if (changed) try { writeJsonAtomic(LISTED, out); } catch { /* next time */ }
  return out;
}

// ---- sweeping ----

// Take away what shouldn't be there: a folder a crash left half-written, and a report this
// outpost has had for longer than MAX_REPORT_DAYS, unless `keep` says something still refers to
// it. Answers what went, by its line of the list, and how many were held back, for whoever called
// to say so: nothing is deleted without a word. A report first found by this very sweep has had no
// days yet, so it stays. (A report.json that can't be read is left alone: that isn't something to
// delete unasked.)
export type Swept = { unfinished: number; old: BugReportSummary[]; held: number };
export function sweepReports(o: { now?: number; limits?: ReportLimits; keep?: (id: string) => boolean } = {}): Swept {
  const now = o.now ?? Date.now(), limits = o.limits ?? LIMITS;
  const out: Swept = { unfinished: 0, old: [], held: 0 };
  let names: string[] = [];
  try { names = readdirSync(REPORTS_DIR); } catch { return out; }
  for (const name of names) {
    const dir = join(REPORTS_DIR, name);
    try {
      if (!NEW_RE.test(name) && !(ID_RE.test(name) && !existsSync(join(dir, "report.json")))) continue;
      if (now - statSync(dir).mtimeMs < UNFINISHED_MS) continue;
      rmSync(dir, { recursive: true, force: true });
      out.unfinished++;
    } catch { /* another time */ }
  }
  const all = ids().flatMap((id) => keptOf(id) ?? []);
  const first = firstHere(all.map((k) => k.id), now);
  for (const k of all) {
    if (!(now - Date.parse(first[k.id]) > limits.days * DAY)) continue;
    if (o.keep?.(k.id)) { out.held++; continue; }
    try { rmSync(dirOf(k.id), { recursive: true, force: true }); out.old.push(shown(k)); } catch { /* another time */ }
  }
  if (out.old.length) { const gone = new Set(out.old.map((r) => r.id)); firstHere(all.flatMap((k) => (gone.has(k.id) ? [] : k.id)), now); }
  return out;
}

// ---- saving and reading ----

// Is there room for one more? Says why not, as a refusal: the page shows its words.
export function roomForReport(limits: ReportLimits = LIMITS): void {
  const all = everyKept();
  if (all.length >= limits.count) throw refuse(409, `There are already ${limits.count} bug reports: delete some you no longer need first.`);
  if (all.reduce((n, k) => n + k.bytes, 0) >= limits.bytes) throw refuse(409, `The bug reports already take up ${Math.round(limits.bytes / 1024 / 1024)} MB: delete some you no longer need first.`);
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
    const kept: Kept = { ...summary(report), version: report.version, bytes: sizeOf(making) };
    writeJsonAtomic(join(making, SUMMARY), kept);
    replace(making, dir);
    everyKept(); // which notes when it was first here
    return shown(kept);
  } catch (e) {
    rmSync(making, { recursive: true, force: true });
    throw e;
  }
}

// One report, or nothing if it's gone. One written by a newer Outpost is refused, not half-read.
export function loadReport(id: unknown): BugReport | undefined {
  if (typeof id !== "string" || !ID_RE.test(id)) return undefined;
  const r = readJsonFile(join(dirOf(id), "report.json"), null);
  if (!isReport(r) || r.id !== id) return undefined;
  if (r.version > BUG_REPORT_VERSION) throw refuse(409, "That report was made by a newer Outpost than this one: update to read it.");
  return r;
}

// Every report, newest first, from their summaries. (One from a newer Outpost isn't listed.)
export function listReports(): BugReportSummary[] {
  return everyKept().filter((k) => k.version <= BUG_REPORT_VERSION).map(shown).sort((a, b) => b.created.localeCompare(a.created));
}

// One of a report's pictures: its bytes, or nothing.
export function reportShot(id: unknown, name: unknown): Buffer | undefined {
  if (typeof id !== "string" || !ID_RE.test(id) || typeof name !== "string" || !SHOT_RE.test(name)) return undefined;
  const path = join(dirOf(id), "shots", name);
  try { return statSync(path).isFile() ? readFileSync(path) : undefined; } catch { return undefined; }
}

export function removeReport(id: unknown): boolean {
  if (typeof id !== "string" || !ID_RE.test(id) || !existsSync(dirOf(id))) return false;
  rmSync(dirOf(id), { recursive: true, force: true });
  return true;
}
