// Bug reports on disk (camp/bugreports/<id>/): one folder per report, holding report.json
// (src/shared/bugreport.ts) and its pictures in shots/. The folder is the whole record: nothing in
// it points outside itself or names this machine, so it can be copied or sent as it is.
//
// The crew's file tools can't open the folder (tools.tool.ts): a report holds what a page said and
// sent, so it reaches them through the bug_report tool, marked as data.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUG_REPORT_VERSION, isFailed, type BugReport, type BugReportSummary } from "../shared/bugreport.js";
import { SHOT_NAME } from "../shared/reportpack.js";
import { readJsonFile, writeJsonAtomic } from "../utils/atomic.js";
import { refuse } from "../utils/http.js";

export const REPORTS_DIR = "camp/bugreports";
export const MAX_REPORTS = 200;
const ID_RE = /^br-[a-z0-9]{8}$/;
const SHOT_RE = SHOT_NAME;

export const newReportId = () => `br-${randomBytes(6).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "0").slice(0, 8)}`;
const dirOf = (id: string) => join(REPORTS_DIR, id);

const isReport = (r: any): r is BugReport => !!r && typeof r === "object" && typeof r.id === "string" && ID_RE.test(r.id) && typeof r.version === "number"
  && typeof r.title === "string" && typeof r.created === "string" && Array.isArray(r.steps) && Array.isArray(r.console) && Array.isArray(r.network)
  && !!r.start && typeof r.start.url === "string" && !!r.viewport;

// Save a new report with its pictures (name → JPEG): those a step names, or the report as the
// page was left, and no others. Refused once there are too many: delete some first.
export function saveReport(report: BugReport, shots: Map<string, Buffer>): void {
  if (!ID_RE.test(report.id)) throw refuse(400, "That isn't a report's id.");
  if (listReports().length >= MAX_REPORTS) throw refuse(409, `There are already ${MAX_REPORTS} bug reports: delete some you no longer need first.`);
  const dir = dirOf(report.id);
  mkdirSync(join(dir, "shots"), { recursive: true });
  const named = new Set([...report.steps.map((s) => s.shot), report.endShot]);
  for (const [name, data] of shots) if (SHOT_RE.test(name) && named.has(name)) writeFileSync(join(dir, "shots", name), data);
  writeJsonAtomic(join(dir, "report.json"), report);
}

// One report, or nothing if it's gone. One written by a newer Outpost is refused, not half-read.
export function loadReport(id: unknown): BugReport | undefined {
  if (typeof id !== "string" || !ID_RE.test(id)) return undefined;
  const r = readJsonFile(join(dirOf(id), "report.json"), null);
  if (!isReport(r) || r.id !== id) return undefined;
  if (r.version > BUG_REPORT_VERSION) throw refuse(409, "That report was made by a newer Outpost than this one: update to read it.");
  return r;
}

const summary = (r: BugReport): BugReportSummary => ({ id: r.id, title: r.title, created: r.created, url: r.start.url, steps: r.steps.length,
  errors: r.console.filter((l) => l.level === "error").length, failed: r.network.filter(isFailed).length, ...(r.from ? { from: r.from.via } : {}) });

// Every report, newest first.
export function listReports(): BugReportSummary[] {
  let ids: string[] = [];
  try { ids = readdirSync(REPORTS_DIR).filter((n) => ID_RE.test(n)); } catch { return []; }
  const out: BugReportSummary[] = [];
  for (const id of ids) { try { const r = loadReport(id); if (r) out.push(summary(r)); } catch { /* a newer one: not listed */ } }
  return out.sort((a, b) => b.created.localeCompare(a.created));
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
