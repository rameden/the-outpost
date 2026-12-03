// What you leave out of what's made from a bug report (ReportCut, src/shared/bugreport.ts): checked
// against the report, then applied before a ticket is drafted from it, and, when it's kept with
// the report, before the crew reads it (tools/bugreport.tool.ts).
//
// A cut only takes away. Applying one gives a copy of the report with requests, bodies, console
// lines and pictures removed, and nothing else changed: the report as kept (already masked by
// reportbuild.ts, with no picture of a masked field) is the most that's ever used, and no cut can
// name something it doesn't have. A picture's boxes are blocked out in the picture that's handed
// on (utils/jpegblock.ts: the pixels themselves, not a mask beside them); the stored one isn't touched.
//
// A cut that doesn't fit the report (a place past the end of a list, a picture it doesn't have, a
// box outside its picture, a field it doesn't know) is refused, never read as "nothing left out".

import { cleanJpeg } from "../../utils/jpeg.js";
import { blockOut, unblockable, type Box } from "../../utils/jpegblock.js";
import { refuse } from "../../utils/http.js";
import { isNoCut, MAX_ALL_BOXES, MAX_BOXES, noCut, shotsOf, type BugReport, type BugTicketDraft, type CutBox, type ReportCut } from "../../shared/bugreport.js";
import { keptCut as storedCut, reportShot } from "../../stores/bugreports.store.js";
import { ticketDraftOf } from "./bugreport.service.js";

const KEYS = new Set(["shots", "requests", "bodies", "console", "boxes"]);
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const bad = (why: string) => refuse(400, `What to leave out doesn't fit this report: ${why}.`);
// A picture's name in words.
export const shotName = (name: string) => (name === "end.jpg" ? "the picture of the page as it was left" : `step ${parseInt(name, 10)}'s picture`);

function places(v: unknown, length: number, what: string): number[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > length) throw bad(`${what} isn't a list of places in it`);
  const seen = new Set<number>();
  for (const i of v) {
    if (!Number.isInteger(i) || i < 0 || i >= length) throw bad(`${what} names a place it doesn't have (${JSON.stringify(i)})`);
    if (seen.has(i)) throw bad(`${what} names ${i} twice`);
    seen.add(i);
  }
  return [...seen].sort((a, b) => a - b);
}

// The cut, checked against the report: what's sent is read only as far as it fits. size: a
// picture's width and height, or nothing if the report doesn't have it.
export function checkCut(report: BugReport, raw: unknown, size: (name: string) => { width: number; height: number } | null | undefined): ReportCut {
  if (!plain(raw)) throw bad("it isn't a list of what to leave out");
  for (const k of Object.keys(raw)) if (!KEYS.has(k)) throw bad(`it says ${JSON.stringify(k).slice(0, 40)}, which isn't something that can be left out`);
  const pictures = new Set(shotsOf(report));
  const requests = places(raw.requests, report.network.length, "requests");
  const bodies = places(raw.bodies, report.network.length, "bodies");
  for (const i of bodies) if (!report.network[i].requestBody && !report.network[i].responseBody) throw bad(`request ${i} has no body to leave out`);
  const console = places(raw.console, report.console.length, "console");
  let shots: string[] = [];
  if (raw.shots !== undefined) {
    if (!Array.isArray(raw.shots) || raw.shots.length > pictures.size) throw bad("shots isn't a list of its pictures");
    for (const s of raw.shots) if (typeof s !== "string" || !pictures.has(s)) throw bad(`${JSON.stringify(s).slice(0, 40)} isn't one of its pictures`);
    shots = [...new Set(raw.shots as string[])];
    if (shots.length !== raw.shots.length) throw bad("shots names a picture twice");
  }
  const boxes: Record<string, CutBox[]> = {};
  if (raw.boxes !== undefined) {
    if (!plain(raw.boxes)) throw bad("boxes isn't a list of pictures");
    let all = 0;
    for (const [name, list] of Object.entries(raw.boxes)) {
      if (!pictures.has(name)) throw bad(`${JSON.stringify(name).slice(0, 40)} isn't one of its pictures`);
      if (shots.includes(name)) throw bad(`${shotName(name)} is left out, so it has nothing to block out`);
      if (!Array.isArray(list) || !list.length) throw bad(`${shotName(name)} has no boxes`);
      if (list.length > MAX_BOXES) throw bad(`${shotName(name)} has more than ${MAX_BOXES} boxes`);
      if ((all += list.length) > MAX_ALL_BOXES) throw bad(`there are more than ${MAX_ALL_BOXES} boxes`);
      const at = size(name);
      if (!at) throw bad(`${shotName(name)} isn't there`);
      boxes[name] = list.map((b) => {
        if (!plain(b) || Object.keys(b).some((k) => !["x", "y", "w", "h"].includes(k))) throw bad(`a box on ${shotName(name)} isn't x, y, w and h`);
        const { x, y, w, h } = b as Record<string, unknown>;
        if (![x, y, w, h].every((n) => Number.isInteger(n)) || (x as number) < 0 || (y as number) < 0 || (w as number) < 1 || (h as number) < 1
          || (x as number) + (w as number) > at.width || (y as number) + (h as number) > at.height) throw bad(`a box on ${shotName(name)} isn't inside it (${at.width}×${at.height})`);
        return { x, y, w, h } as CutBox;
      });
    }
  }
  return { shots, requests, bodies, console, boxes };
}

// The report with the cut applied: a copy, with less in it and nothing else changed.
export function applyCut(report: BugReport, cut: ReportCut): BugReport {
  const dropShots = new Set(cut.shots), dropReq = new Set(cut.requests), dropBody = new Set(cut.bodies), dropLine = new Set(cut.console);
  const { endShot, ...rest } = report;
  return {
    ...rest,
    steps: report.steps.map((s) => { if (!s.shot || !dropShots.has(s.shot)) return { ...s }; const { shot: _, ...kept } = s; return kept as typeof s; }),
    network: report.network.flatMap((r, i) => {
      if (dropReq.has(i)) return [];
      if (!dropBody.has(i)) return [{ ...r }];
      const { requestBody: _a, responseBody: _b, ...kept } = r;
      return [kept];
    }),
    console: report.console.filter((_, i) => !dropLine.has(i)).map((l) => ({ ...l })),
    ...(endShot && !dropShots.has(endShot) ? { endShot } : {}),
  };
}

// One of the report's pictures as it may leave: nothing if it's left out, blocked out where the
// cut says. Throws JpegUnsupported for a picture whose parts can't be blocked out.
export function cutShot(cut: ReportCut, name: string, data: Buffer): Buffer | null {
  if (cut.shots.includes(name)) return null;
  const boxes: Box[] = cut.boxes[name] ?? [];
  return boxes.length ? blockOut(data, boxes) : data;
}

// A picture's size, from the stored picture.
const sizeIn = (report: BugReport) => (name: string) => { const data = reportShot(report.id, name); return data ? cleanJpeg(data) : null; };

// A cut sent from the page, checked against the report and its pictures: a picture with boxes that
// can't have them blocked out (a progressive JPEG) is refused now, not when the crew asks for it.
export function cutFor(report: BugReport, raw: unknown): ReportCut {
  const cut = checkCut(report, raw, sizeIn(report));
  for (const name of Object.keys(cut.boxes)) {
    const why = unblockable(reportShot(report.id, name) ?? Buffer.alloc(0));
    if (why) throw refuse(400, `${shotName(name)[0].toUpperCase()}${shotName(name).slice(1)} can't have parts blocked out here (${why.replace(/\.$/, "")}): leave it out instead.`);
  }
  return cut;
}

// The cut kept with a report: nothing if none is, and a refusal if the one kept can't be read or
// doesn't fit (so the crew is never handed the whole report because its cut went wrong).
export function keptCutOf(report: BugReport): ReportCut | undefined {
  const raw = storedCut(report.id);
  if (raw === undefined) return undefined;
  if (raw === "unread") throw refuse(500, `What was kept to leave out of ${report.id} can't be read. Draft a ticket from it in the Browser panel to choose again.`);
  try { return checkCut(report, raw, sizeIn(report)); }
  catch { throw refuse(500, `What was kept to leave out of ${report.id} doesn't fit it. Draft a ticket from it in the Browser panel to choose again.`); }
}

// What was left out, in a line for the ticket, so whoever works on it knows the report holds more,
// and whether reading the report (bug_report) is cut the same way. (Pictures aren't in a ticket:
// they're said only when the cut is kept, since that's when they're left out of the crew's reading.)
export function cutLine(cut: ReportCut, kept: boolean): string {
  const n = (k: number, one: string, many: string) => (k ? `${k} ${k === 1 ? one : many}` : "");
  const boxed = Object.keys(cut.boxes).length;
  const parts = [n(cut.requests.length, "request", "requests"), n(cut.bodies.length, "request's body", "requests' bodies"), n(cut.console.length, "console line", "console lines")].filter(Boolean);
  const pictures = kept ? [n(cut.shots.length, "picture", "pictures"), boxed ? `parts of ${n(boxed, "picture", "pictures")}` : ""].filter(Boolean) : [];
  if (!parts.length && !pictures.length) return "";
  return `_Left out when this was drafted from the report: ${[...parts, ...pictures].join(", ")}. ` +
    (kept ? "Reading the report with `bug_report` leaves out the same._" : "The report itself still has them, and `bug_report` reads it whole._");
}

// A ticket's draft from the report with the cut applied. kept: the cut is kept with the report.
export function draftWithCut(report: BugReport, cut: ReportCut, kept: boolean): BugTicketDraft {
  const draft = ticketDraftOf(applyCut(report, cut));
  const line = cutLine(cut, kept);
  return line ? { ...draft, description: `${draft.description}\n\n${line}` } : draft;
}

export { isNoCut, noCut };
