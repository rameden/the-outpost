// A bug report arriving from outside: a file handed over and imported in the Browser panel, or
// one sent through an upload link (reportlinks.service.ts). Either way it was made on someone
// else's machine (by the recorder extension, extension/recorder, if it's honest), and none of it
// is trusted:
//
//   - the archive is read in memory, entry by entry, within limits (utils/zip.ts), and may hold
//     only report.json and pictures named as a report's are: anything else in it refuses the lot;
//   - report.json must be a version this Outpost knows and have a report's shape, field by field:
//     a step that isn't one, or a list that's too long, refuses the lot. Nothing is copied over
//     that isn't named here;
//   - what's left is put through the same building, masking and redaction as a recording made
//     here (shared/reportbuild.ts), so this outpost's own secrets are taken out of it too;
//   - each picture is checked to be a JPEG and rewritten without what isn't the picture (utils/jpeg.ts);
//   - it gets an id of this outpost's making, and is marked with where it came from.
//
// What's kept is still someone else's account of a page: the crew reads it fenced as data, like
// any report (tools/bugreport.tool.ts), and is told it came from outside.

import { BUG_REPORT_VERSION, type BugReport, type BugReportSummary, type ReportOrigin, type ReportStep, type StepLocator } from "../../shared/bugreport.js";
import type { BrowserConsoleLine } from "../../shared/browser.js";
import { buildReport, closedNote, MAX_STEPS, recorderNote, tidyLocator, typedBlind, type RecordedRequest } from "../../shared/reportbuild.js";
import { REPORT_FILE, SHOTS_DIR, SHOT_NAME } from "../../shared/reportpack.js";
import { newReportId, saveReport } from "../../stores/bugreports.store.js";
import { fixable } from "../../utils/errors.js";
import { cleanJpeg } from "../../utils/jpeg.js";
import { redact } from "../../utils/redact.js";
import { flatTrim } from "../../utils/text.js";
import { readArchive, type ArchiveLimits } from "../../utils/zip.js";

const MB = 1024 * 1024;
export const MAX_REPORT_ARCHIVE = 32 * MB;
const LIMITS: ArchiveLimits = {
  archive: MAX_REPORT_ARCHIVE, entries: MAX_STEPS + 2, file: 4 * MB, total: 48 * MB,
  what: "a bug report", notOne: "That isn't a bug report's file: it should be the .zip the recorder saved.",
};
const MAX_LINES = 400, MAX_REQUESTS = 600, MAX_SIDE = 4096;
const DAY = 24 * 60 * 60 * 1000;

const no = (what: string) => fixable(`That report can't be read: ${what}.`);
type Obj = Record<string, unknown>;
const obj = (v: unknown, what: string): Obj => { if (!v || typeof v !== "object" || Array.isArray(v)) throw no(`${what} is missing`); return v as Obj; };
const list = (v: unknown, max: number, what: string): unknown[] => {
  if (!Array.isArray(v)) throw no(`its ${what} are missing`);
  if (v.length > max) throw no(`it has more ${what} than a report holds (${max})`);
  return v;
};
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown, lo: number, hi: number, what: string) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi) throw no(`${what} isn't a number it could be`);
  return v;
};
// An address from the file, as an address: read as one and written out again, so that's all it
// is (no line of prose that happens to start with https:, nothing after a line break), http or
// https only (never file:, which a replay or a written test would open on this machine), with no
// sign-in in it. Every address a report from outside holds goes through here. Nothing if it isn't one.
export function address(v: unknown): string {
  if (typeof v !== "string" || v.length > 2000) return "";
  try {
    const u = new URL(v);
    if (!/^https?:$/.test(u.protocol)) return "";
    u.username = ""; u.password = "";
    return u.href.length <= 2000 ? u.href : "";
  } catch { return ""; }
}

// One step as the file has it, as a step: only the fields a step of its kind has, each checked.
function stepFrom(raw: unknown, n: number): ReportStep {
  const bad = () => no(`step ${n} isn't one a report holds`);
  if (!raw || typeof raw !== "object") throw bad();
  const s = raw as Obj;
  if (typeof s.at !== "number" || !Number.isFinite(s.at) || s.at < 0 || s.at > DAY) throw bad();
  const base = { n, at: Math.round(s.at), url: address(s.url) };
  const int = (v: unknown) => { if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e7) throw bad(); return Math.round(v); };
  const must = (): StepLocator => { const l = tidyLocator(s.target); if (!l) throw bad(); return l; };
  const may = () => { if (s.target === undefined) return {}; return { target: must() }; };
  switch (s.kind) {
    case "navigate": {
      const to = address(s.to);
      if (!to || !["address", "back", "forward", "reload", "start"].includes(s.how as string)) throw bad();
      return { ...base, kind: "navigate", to, how: s.how as "address" };
    }
    case "click": return { ...base, kind: "click", target: must(), x: int(s.x), y: int(s.y) };
    case "type": {
      if (typeof s.text !== "string") throw bad();
      return s.masked === true ? { ...base, kind: "type", target: must(), text: "", masked: true } : { ...base, kind: "type", target: must(), text: s.text.slice(0, 5000) };
    }
    case "select": {
      if (typeof s.value !== "string") throw bad();
      return { ...base, kind: "select", target: must(), value: s.value.slice(0, 500), ...(typeof s.option === "string" && s.option ? { option: s.option.slice(0, 120) } : {}) };
    }
    case "key": {
      if (typeof s.key !== "string" || !s.key || s.key.length > 20 || !Array.isArray(s.modifiers)) throw bad();
      const key = { key: s.key, code: text(s.code, 20), modifiers: s.modifiers.filter((m): m is string => ["alt", "ctrl", "meta", "shift"].includes(m as string)), ...may() };
      // From a build that still kept keys typed where a field could be hidden: here they're the
      // note they'd be now. A recorder that could tell says so (seen), and its key is kept.
      const seen = s.seen === true && typedBlind(key);
      if (typedBlind(key) && !seen) return { ...base, kind: "note", text: closedNote(key.target!.tag), closed: true };
      return { ...base, kind: "key", ...key, ...(seen ? { seen: true as const } : {}) };
    }
    case "scroll": return { ...base, kind: "scroll", x: int(s.x), y: int(s.y), ...may() };
    case "note": {
      if (typeof s.text !== "string") throw bad();
      // The recorder's own notes are in the recorder's words, whatever the file has for them.
      if (s.frame === true) return { ...base, kind: "note", text: recorderNote("frame", s.text), frame: true };
      if (s.closed === true) return { ...base, kind: "note", text: recorderNote("closed", s.text), closed: true };
      return { ...base, kind: "note", text: s.text.slice(0, 2000), ...(s.wrong === true ? { wrong: true as const } : {}) };
    }
    default: throw bad();
  }
}

const LEVELS = ["log", "info", "warn", "error", "debug"];

// The archive's bytes as a report and its pictures, checked and rebuilt. Nothing is saved.
export function readReportArchive(archive: Buffer, origin: Pick<ReportOrigin, "via" | "name">, now = Date.now()): { report: BugReport; shots: Map<string, Buffer> } {
  const entries = readArchive(archive, LIMITS);
  let json: Buffer | undefined;
  const sent = new Map<string, Buffer>();
  for (const e of entries) {
    const name = e.path.startsWith(SHOTS_DIR) ? e.path.slice(SHOTS_DIR.length) : "";
    if (e.path === REPORT_FILE && !json) json = e.data;
    else if (name && SHOT_NAME.test(name) && !sent.has(name)) sent.set(name, e.data);
    else throw fixable(`That isn't a bug report's file: it has ${JSON.stringify(flatTrim(e.path, 80))} in it, which a report doesn't.`);
  }
  if (!json) throw fixable("That isn't a bug report's file: there's no report.json in it.");
  let parsed: unknown;
  try { parsed = JSON.parse(json.toString("utf8")); } catch { throw no("its report.json isn't JSON"); }
  const r = obj(parsed, "the report");
  if (typeof r.version !== "number" || !Number.isInteger(r.version) || r.version < 1) throw no("it doesn't say which version of a report it is");
  if (r.version > BUG_REPORT_VERSION) throw fixable("That report was made by a newer recorder than this Outpost knows: update Outpost to read it.");

  const made = typeof r.created === "string" ? Date.parse(r.created) : NaN;
  const started = Number.isFinite(made) && made > 0 && made <= now + DAY ? made : now;
  const duration = Math.round(num(r.duration, 0, DAY, "how long it ran"));
  const where = (v: unknown, what: string) => { const o = obj(v, what); return { url: address(o.url), title: text(o.title, 200) }; };
  const start = where(r.start, "where it started"), end = where(r.end, "where it ended");
  const v = obj(r.viewport, "its viewport");
  const viewport = { width: Math.round(num(v.width, 1, 20_000, "the viewport's width")), height: Math.round(num(v.height, 1, 20_000, "the viewport's height")), scale: num(v.scale, 0.1, 10, "the viewport's scale") };

  const shots = new Map<string, Buffer>();
  const picture = (name: unknown, expected: string): string | undefined => {
    if (name === undefined) return undefined;
    const data = name === expected ? sent.get(expected) : undefined;
    if (!data) throw no(`it names a picture (${flatTrim(name, 40)}) it doesn't have`);
    const clean = cleanJpeg(data, MAX_SIDE);
    if (!clean) throw no(`${expected} in it isn't a JPEG picture`);
    shots.set(expected, clean.data);
    return expected;
  };
  const steps = list(r.steps, MAX_STEPS, "steps").map((raw, i) => {
    const step = stepFrom(raw, i + 1);
    // (A masked step has no picture, here as when recording: one shows what was typed, and a
    // recorder from before that rule may have sent it. It's left behind unread.)
    if ((step.kind === "type" && step.masked) || (step.kind === "note" && step.closed)) return step;
    const shot = picture((raw as Obj).shot, `${i + 1}.jpg`);
    return shot ? { ...step, shot } : step;
  });
  const endShot = picture(r.endShot, "end.jpg");

  const console: BrowserConsoleLine[] = list(r.console, MAX_LINES, "console lines").map((raw, i) => {
    const l = obj(raw, `console line ${i + 1}`);
    if (!LEVELS.includes(l.level as string) || typeof l.text !== "string") throw no(`console line ${i + 1} isn't one`);
    const source = address(l.source);
    return { tab: "", at: started + Math.round(num(l.at, 0, DAY, `console line ${i + 1}'s time`)), level: l.level as "log", text: l.text.slice(0, 5000),
      ...(source ? { source } : {}), ...(typeof l.stack === "string" && l.stack ? { stack: l.stack.slice(0, 4000) } : {}),
      ...(l.exception === true ? { kind: "exception" as const } : {}) };
  });
  const requests: RecordedRequest[] = list(r.network, MAX_REQUESTS, "requests").flatMap((raw, i) => {
    const q = obj(raw, `request ${i + 1}`);
    const bad = () => no(`request ${i + 1} isn't one`);
    if (typeof q.method !== "string" || !/^[A-Za-z]{1,16}$/.test(q.method) || typeof q.url !== "string" || typeof q.type !== "string") throw bad();
    const opt = (k: string, lo: number, hi: number) => (q[k] === undefined ? {} : { [k]: Math.round(num(q[k], lo, hi, `request ${i + 1}'s ${k}`)) });
    const str = (k: string, max: number) => (typeof q[k] === "string" && q[k] ? { [k]: (q[k] as string).slice(0, max) } : {});
    // (One to something that isn't a web address, a data: or blob: one say, is left out.)
    const url = address(q.url);
    if (!url) return [];
    return [{ tab: "", id: String(i), done: true, at: started + Math.round(num(q.at, 0, DAY, `request ${i + 1}'s time`)), method: q.method.toUpperCase(), url, type: q.type.slice(0, 40),
      ...opt("status", 0, 999), ...str("statusText", 100), ...str("error", 300), ...opt("ms", 0, DAY), ...opt("size", 0, 1e12), ...str("mimeType", 100),
      ...str("requestBody", 64_000), ...str("responseBody", 64_000) } as RecordedRequest];
  });

  const report = buildReport({
    started, ended: started + duration, start, end, viewport,
    scheme: r.scheme === "light" || r.scheme === "dark" ? r.scheme : "auto", userAgent: text(r.userAgent, 300),
    steps, cut: r.cut === true, ...(endShot ? { endShot } : {}), console, requests, secrets: [],
  }, { id: newReportId(), title: text(r.title, 200), expected: text(r.expected, 4000), actual: text(r.actual, 4000) });
  const name = flatTrim(redact(text(origin.name, 200)), 80);
  return { report: { ...report, from: { via: origin.via, at: new Date(now).toISOString(), ...(name ? { name } : {}) } }, shots };
}

// Take a report in: checked, rebuilt, saved under an id of its own, and marked with where it came from.
export function importReport(archive: Buffer, origin: Pick<ReportOrigin, "via" | "name">): BugReportSummary {
  const { report, shots } = readReportArchive(archive, origin);
  return saveReport(report, shots);
}
