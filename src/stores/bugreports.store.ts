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
// deleted: nothing is thrown away to make room), and none kept longer than MAX_REPORT_DAYS after
// it was saved here (those are swept).
//
// The crew's file tools can't open the folder (tools.tool.ts): a report holds what a page said and
// sent, so it reaches them through the bug_report tool, marked as data.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUG_REPORT_VERSION, isFailed, type BugReport, type BugReportSummary } from "../shared/bugreport.js";
import { SHOT_NAME } from "../shared/reportpack.js";
import { readJsonFile, replace, writeJsonAtomic } from "../utils/atomic.js";
import { refuse } from "../utils/http.js";

export const REPORTS_DIR = "camp/bugreports";
export const MAX_REPORTS = 200;
export const MAX_REPORT_BYTES = 1024 * 1024 * 1024; // all of them together
export const MAX_REPORT_DAYS = 90; // since it was saved here
export type ReportLimits = { count: number; bytes: number; days: number };
const LIMITS: ReportLimits = { count: MAX_REPORTS, bytes: MAX_REPORT_BYTES, days: MAX_REPORT_DAYS };
const DAY = 24 * 60 * 60 * 1000;
const UNFINISHED_MS = 10 * 60_000; // how long a half-written folder is left alone (one being written now is younger)
const SWEEP_EVERY_MS = 60 * 60_000;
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
// from (one from a newer Outpost isn't listed), when it was saved here, and the folder's size.
type Kept = BugReportSummary & { version: number; kept: string; bytes: number };
const SUMMARY = "summary.json";

const summary = (r: BugReport): BugReportSummary => ({ id: r.id, title: r.title, created: r.created, url: r.start.url, steps: r.steps.length,
  errors: r.console.filter((l) => l.level === "error").length, failed: r.network.filter(isFailed).length, ...(r.from ? { from: r.from.via } : {}) });
const isKept = (k: any, id: string): k is Kept => !!k && typeof k === "object" && k.id === id && typeof k.version === "number" && typeof k.title === "string" && typeof k.created === "string"
  && typeof k.url === "string" && typeof k.steps === "number" && typeof k.errors === "number" && typeof k.failed === "number" && typeof k.kept === "string" && typeof k.bytes === "number"
  && (k.from === undefined || k.from === "file" || k.from === "link");
const shown = ({ version: _v, kept: _k, bytes: _b, ...s }: Kept): BugReportSummary => s;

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
  let saved = Date.now();
  try { saved = statSync(join(dir, "report.json")).mtimeMs; } catch { /* as now */ }
  const made: Kept = { ...summary(r), version: r.version, kept: new Date(saved).toISOString(), bytes: sizeOf(dir) };
  try { writeJsonAtomic(join(dir, SUMMARY), made); } catch { /* next time */ }
  return made;
}
const ids = (): string[] => { try { return readdirSync(REPORTS_DIR).filter((n) => ID_RE.test(n)); } catch { return []; } };
const everyKept = (): Kept[] => ids().flatMap((id) => keptOf(id) ?? []);

// ---- sweeping ----

// Take away what shouldn't be there: a folder a crash left half-written, and a report kept longer
// than MAX_REPORT_DAYS. Answers how many of each went. (A report.json that can't be read is left
// alone: that isn't something to delete unasked.)
export function sweepReports(now = Date.now(), limits: ReportLimits = LIMITS): { unfinished: number; old: number } {
  swept = now;
  let names: string[] = [];
  try { names = readdirSync(REPORTS_DIR); } catch { return { unfinished: 0, old: 0 }; }
  let unfinished = 0, old = 0;
  for (const name of names) {
    const dir = join(REPORTS_DIR, name);
    try {
      if (NEW_RE.test(name) || (ID_RE.test(name) && !existsSync(join(dir, "report.json")))) {
        if (now - statSync(dir).mtimeMs < UNFINISHED_MS) continue;
        rmSync(dir, { recursive: true, force: true });
        unfinished++;
      } else if (ID_RE.test(name)) {
        const k = keptOf(name);
        if (!k || !(now - Date.parse(k.kept) > limits.days * DAY)) continue;
        rmSync(dir, { recursive: true, force: true });
        old++;
      }
    } catch { /* another time */ }
  }
  return { unfinished, old };
}
let swept = 0;
const sweepIfDue = (now = Date.now()) => { if (now - swept >= SWEEP_EVERY_MS) sweepReports(now); };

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
  sweepIfDue();
  roomForReport(limits);
  const dir = dirOf(report.id), making = join(REPORTS_DIR, `.new-${report.id}`);
  if (existsSync(dir)) throw refuse(409, "There's already a report with that id.");
  rmSync(making, { recursive: true, force: true });
  try {
    mkdirSync(join(making, "shots"), { recursive: true });
    const named = new Set([...report.steps.map((s) => s.shot), report.endShot]);
    for (const [name, data] of shots) if (SHOT_RE.test(name) && named.has(name)) writeFileSync(join(making, "shots", name), data);
    writeJsonAtomic(join(making, "report.json"), report);
    const kept: Kept = { ...summary(report), version: report.version, kept: new Date().toISOString(), bytes: sizeOf(making) };
    writeJsonAtomic(join(making, SUMMARY), kept);
    replace(making, dir);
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
  sweepIfDue();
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
