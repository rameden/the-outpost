// What you leave out of what's made from a bug report (ReportCut, src/shared/reportcut.ts): checked
// against the report, then applied before a ticket is drafted from it, and, when it's kept with
// the report, before the crew reads it (tools/bugreport.tool.ts).
//
// A cut only takes away. Applying one (applyCut, shared with the page) gives a copy of the report
// with less in it and nothing else changed: the report as kept (already masked by reportbuild.ts,
// with no picture of a masked field) is the most that's ever used, and no cut can name something
// it doesn't have.
//
// One cut per report: a later draft starts from the one kept and may add to it freely, but putting
// back what it left out (or not keeping it any more) is refused unless the page says the user
// chose to (replace), since tickets drafted before say it's left out. One that can't be read is
// never taken as nothing left out: the crew's reading withholds everything a cut could, and a
// draft replaces it only when the user chose to start over. A picture's boxes are blocked out in the picture that's handed
// on (utils/jpegblock.ts: the pixels themselves, not a mask beside them); the stored one isn't touched.
//
// A cut that doesn't fit the report (a place past the end of a list, a picture it doesn't have, a
// box outside its picture, a field it doesn't know) is refused, never read as "nothing left out".

import { cleanJpeg } from "../../utils/jpeg.js";
import { blockOut, unblockable, type Box } from "../../utils/jpegblock.js";
import { refuse } from "../../utils/http.js";
import { shotsOf, type BugReport, type BugTicketDraft } from "../../shared/bugreport.js";
import { allOut, applyCut, covers, isNoCut, MAX_ALL_BOXES, MAX_BOXES, noCut, type CutBox, type ReportCut, type Said } from "../../shared/reportcut.js";
import { keptCut as storedCut, reportShot } from "../../stores/bugreports.store.js";
import { ticketDraftOf } from "./bugreport.service.js";

const KEYS = new Set(["shots", "requests", "bodies", "console", "stacks", "typed", "notes", "said", "boxes"]);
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
  const stacks = places(raw.stacks, report.console.length, "stacks");
  for (const i of stacks) if (!report.console[i].stack) throw bad(`console line ${i} has no stack to leave out`);
  const typed = places(raw.typed, report.steps.length, "typed");
  for (const i of typed) { const st = report.steps[i]; if (st.kind !== "type" || st.masked || !st.text) throw bad(`step ${st.n} has nothing typed to leave out`); }
  const notes = places(raw.notes, report.steps.length, "notes");
  for (const i of notes) if (report.steps[i].kind !== "note") throw bad(`step ${report.steps[i].n} isn't a note`);
  let said: Said[] = [];
  if (raw.said !== undefined) {
    if (!Array.isArray(raw.said) || raw.said.length > 2) throw bad("said isn't a list of what you said");
    for (const k of raw.said as unknown[]) if ((k !== "expected" && k !== "actual") || !report[k]) throw bad(`it has no ${JSON.stringify(k).slice(0, 40)} to leave out`);
    said = [...new Set(raw.said as Said[])];
    if (said.length !== raw.said.length) throw bad("said names one twice");
  }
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
  return { shots, requests, bodies, console, stacks, typed, notes, said, boxes };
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

// The cut kept with a report: nothing if none is; "broken" if the one kept can't be read or doesn't
// fit the report (never taken as nothing left out).
export function keptCutOf(report: BugReport): ReportCut | "broken" | undefined {
  const raw = storedCut(report.id);
  if (raw === undefined) return undefined;
  if (raw === "unread") return "broken";
  try { return checkCut(report, raw, sizeIn(report)); } catch { return "broken"; }
}

// What the crew reads of a report: with the cut kept with it applied, with everything a cut could
// leave out withheld if that cut is broken, or whole if there's none. said: a line to put first.
export function crewCopy(report: BugReport): { report: BugReport; cut?: ReportCut; said?: string } {
  const kept = keptCutOf(report);
  if (kept === undefined) return { report };
  if (kept === "broken") {
    const cut = allOut(report);
    return { report: applyCut(report, cut), cut, said: `What the user chose to leave out of ${report.id} can't be read, so everything that could be left out (requests, console lines, typed text, notes, what they said, pictures) is withheld until they draft a ticket from it again in the Browser panel.` };
  }
  return { report: applyCut(report, kept), cut: kept };
}

// Whether a draft with this cut may go ahead given the one kept: it may if it leaves out at least
// as much and keeps it, or if the user chose to put things back (replace). Otherwise it's refused,
// saying why, for the page to ask.
export function mayReplace(report: BugReport, cut: ReportCut, keep: boolean, replace: boolean): void {
  if (replace) return;
  const kept = keptCutOf(report);
  if (kept === undefined) return;
  if (kept === "broken") throw refuse(409, "What was kept to leave out of this report can't be read. Start over to choose again: tickets drafted from it before said some of it was left out.");
  if (!keep || !covers(cut, kept)) throw refuse(409, "That puts back some of what tickets drafted from this report before say is left out. Say so to go ahead.");
}

// What was left out, in a line for the ticket, so whoever works on it knows the report holds more,
// and whether reading the report (bug_report) is cut the same way. (Pictures aren't in a ticket:
// they're said only when the cut is kept, since that's when they're left out of the crew's reading.)
export function cutLine(cut: ReportCut, kept: boolean): string {
  const n = (k: number, one: string, many: string) => (k ? `${k} ${k === 1 ? one : many}` : "");
  const boxed = Object.keys(cut.boxes).length;
  const parts = [n(cut.requests.length, "request", "requests"), n(cut.bodies.length, "request's body", "requests' bodies"), n(cut.console.length, "console line", "console lines"),
    n(cut.stacks.length, "console line's stack", "console lines' stacks"), n(cut.typed.length, "step's typed text", "steps' typed text"), n(cut.notes.length, "note", "notes"),
    ...cut.said.map((k) => (k === "expected" ? "what was expected" : "what happened"))].filter(Boolean);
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

export { applyCut, isNoCut, noCut };
