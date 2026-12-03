// What you leave out of what's made from a bug report, and what of it would leave this machine.
//
// Nothing leaves when a ticket is drafted from a report: the draft is written here from the report
// alone and kept as an Outpost ticket. What's made from it leaves later, when a crew member's model
// reads it: the ticket's text (when one works on it, or it's attached to a message), and the report
// itself through the crew's bug_report tools (its text, a picture when one is asked for, and a
// Playwright test written from it), which the ticket points them to. A cut is chosen before a
// ticket is drafted (the Browser panel's ReportLeaving) and kept with the report by default (its
// cuts.json), so the crew's reading leaves out the same; not kept, it's only the ticket's.
//
// A cut only takes away: requests by their place in the report's list, or only what they sent and
// were answered (bodies); console lines, or only their stacks; what was typed in a step (typed, by
// the step's place); notes, by the step's place; what you said happened or expected (said);
// pictures by name, or parts of them (boxes, in the picture's own pixels, blocked out in the
// pixels themselves by the server). Nothing in it can put back what the report itself masked or
// never kept. Checking one against a report and keeping it is the server's
// (services/browser/reportcut.service.ts); applying it, and saying what would leave, are here, so
// the page shows exactly what the server builds.

import { errorLine, failedRequest, IN_READING, IN_TICKET, sayLocator, shotsOf, stepLine, type BugReport, type ReportOrigin, type ReportStep } from "./bugreport.js";

export type CutBox = { x: number; y: number; w: number; h: number };
export type Said = "expected" | "actual";
export type ReportCut = {
  shots: string[]; requests: number[]; bodies: number[]; console: number[]; stacks: number[];
  typed: number[]; notes: number[]; said: Said[]; boxes: Record<string, CutBox[]>;
};
export const MAX_BOXES = 20; // on one picture
export const MAX_ALL_BOXES = 200; // on all of a report's
export const noCut = (): ReportCut => ({ shots: [], requests: [], bodies: [], console: [], stacks: [], typed: [], notes: [], said: [], boxes: {} });
const LISTS = ["shots", "requests", "bodies", "console", "stacks", "typed", "notes", "said"] as const;
export const isNoCut = (c: ReportCut) => LISTS.every((k) => !c[k].length) && !Object.values(c.boxes).some((b) => b.length);

// Whether a cut leaves out everything another left out (and maybe more): a later draft may add to
// a kept cut freely, but putting something back has to be said, since earlier tickets say it's out.
export function covers(next: ReportCut, was: ReportCut): boolean {
  const within = <T>(a: T[], b: T[]) => a.every((v) => b.includes(v));
  if (!within(was.shots, next.shots) || !within(was.requests, next.requests) || !within(was.console, next.console)
    || !within(was.typed, next.typed) || !within(was.notes, next.notes) || !within(was.said, next.said)) return false;
  // (A body or a stack left out is still left out when its whole request or line is.)
  if (!was.bodies.every((i) => next.bodies.includes(i) || next.requests.includes(i))) return false;
  if (!was.stacks.every((i) => next.stacks.includes(i) || next.console.includes(i))) return false;
  for (const [name, boxes] of Object.entries(was.boxes)) {
    if (next.shots.includes(name)) continue;
    const now = next.boxes[name] ?? [];
    if (!boxes.every((b) => now.some((n) => n.x <= b.x && n.y <= b.y && n.x + n.w >= b.x + b.w && n.y + n.h >= b.y + b.h))) return false;
  }
  return true;
}

// The report with the cut applied: a copy, with less in it and nothing else changed.
export function applyCut(report: BugReport, cut: ReportCut): BugReport {
  const has = (list: number[]) => { const s = new Set(list); return (i: number) => s.has(i); };
  const dropShot = new Set(cut.shots), dropReq = has(cut.requests), dropBody = has(cut.bodies), dropLine = has(cut.console), dropStack = has(cut.stacks), dropTyped = has(cut.typed), dropNote = has(cut.notes);
  const { endShot, expected, actual, ...rest } = report;
  return {
    ...rest,
    ...(expected !== undefined && !cut.said.includes("expected") ? { expected } : {}),
    ...(actual !== undefined && !cut.said.includes("actual") ? { actual } : {}),
    steps: report.steps.flatMap((s, i) => {
      if (s.kind === "note" && dropNote(i)) return [];
      let out = { ...s };
      if (out.shot && dropShot.has(out.shot)) { const { shot: _, ...kept } = out; out = kept as typeof s; }
      if (out.kind === "type" && dropTyped(i)) out = { ...out, text: "", left: true };
      return [out];
    }),
    network: report.network.flatMap((r, i) => {
      if (dropReq(i)) return [];
      if (!dropBody(i)) return [{ ...r }];
      const { requestBody: _a, responseBody: _b, ...kept } = r;
      return [kept];
    }),
    console: report.console.flatMap((l, i) => {
      if (dropLine(i)) return [];
      if (!dropStack(i)) return [{ ...l }];
      const { stack: _, ...kept } = l;
      return [kept];
    }),
    ...(endShot && !dropShot.has(endShot) ? { endShot } : {}),
  };
}

// Everything that can be left out of a report, left out: what the crew reads of one whose kept cut
// can't be read, until a new one is chosen.
export function allOut(report: BugReport): ReportCut {
  return {
    ...noCut(),
    shots: shotsOf(report),
    requests: report.network.map((_, i) => i),
    console: report.console.map((_, i) => i),
    typed: report.steps.flatMap((s, i) => (s.kind === "type" && !s.masked && s.text ? [i] : [])),
    notes: report.steps.flatMap((s, i) => (s.kind === "note" ? [i] : [])),
    said: (["expected", "actual"] as const).filter((k) => report[k]),
  };
}

// ---- what would leave ----

// Where one thing goes: into the ticket's text, and into the crew's reading of the report.
export type Goes = { ticket: boolean; crew: boolean };
export type LeavingStep = { i: number; n: number; kind: string; line: string; page?: string; finds?: string[]; typed?: { text: string; out: boolean; goes: Goes }; note?: { out: boolean }; goes: Goes };
export type LeavingRequest = { i: number; method: string; url: string; status: string; type: string; out: boolean; body?: { sent?: string; answered?: string; out: boolean; goes: Goes }; goes: Goes };
export type LeavingLine = { i: number; text: string; source?: string; stack?: { text: string; out: boolean; goes: Goes }; out: boolean; goes: Goes };
export type LeavingSaid = { which: Said; text: string; out: boolean; goes: Goes };
export type LeavingPicture = { name: string; label: string; out: boolean; goes: Goes };
export type Leaving = {
  head: { id: string; title: string; created: string; start: string; end: string; from?: ReportOrigin };
  said: LeavingSaid[]; steps: LeavingStep[]; requests: LeavingRequest[]; console: LeavingLine[]; pictures: LeavingPicture[];
  others: { requests: number; console: number }; // that nothing made from the report carries
};

// What the crew's Playwright test (bug_report_test) finds a step's element or choice by that the
// step's line doesn't say: an element by its data-testid whenever it has one, and by the path of
// each shadow host it's inside when it's found by its own path; a choice by its value where the
// line shows the option's words. (It goes with the rest of the crew's reading: nothing here is
// something a cut leaves out.)
function findsOf(s: ReportStep): string[] {
  const out: string[] = [];
  const l = "target" in s ? s.target : undefined;
  if (l?.testId && !sayLocator(l).includes(JSON.stringify(l.testId))) out.push(`data-testid ${JSON.stringify(l.testId)}`);
  if (l && !l.testId && !(l.role && l.name) && !l.label && !l.placeholder && !l.text && l.hosts?.length) out.push(`inside ${l.hosts.join(" › ")}`);
  if (s.kind === "select" && s.option && s.option !== s.value) out.push(`value ${JSON.stringify(s.value)}`);
  return out;
}

const answerOf = (r: BugReport["network"][number]) => (r.status ? `${r.status}${r.statusText ? ` ${r.statusText}` : ""}` : r.error || "no answer");

// Everything of the report that the ticket's text and the crew's reading would carry, with this cut
// (kept with the report, or the ticket's only), and where each goes. Things left out are in it too,
// marked out, so they can be put back; nothing that goes is missing from it.
export function leavingOf(report: BugReport, cut: ReportCut, keep: boolean): Leaving {
  const set = (l: number[]) => new Set(l);
  const reqOut = set(cut.requests), bodyOut = set(cut.bodies), lineOut = set(cut.console), stackOut = set(cut.stacks), typedOut = set(cut.typed), noteOut = set(cut.notes), shotOut = new Set(cut.shots);
  // Out of the ticket if the cut says so; out of the crew's reading only if it's kept.
  const goes = (inTicket: boolean, out: boolean, inReading = true): Goes => ({ ticket: inTicket && !out, crew: inReading && (!out || !keep) });
  const failed = report.network.flatMap((r, i) => (failedRequest(r) ? [i] : []));
  const errors = report.console.flatMap((l, i) => (errorLine(l) ? [i] : []));
  // Its place among those that go: a ticket names the first few, the reading the first many.
  const rank = (all: number[], out: Set<number>, i: number, crew: boolean) => all.filter((j) => !out.has(j) || (crew && !keep)).indexOf(i);
  const ticketCopy = applyCut(report, cut);
  return {
    head: { id: report.id, title: report.title, created: report.created, start: report.start.url, end: report.end.url, ...(report.from ? { from: report.from } : {}) },
    said: (["actual", "expected"] as const).flatMap((which) => (report[which] ? [{ which, text: report[which]!, out: cut.said.includes(which), goes: goes(true, cut.said.includes(which)) }] : [])),
    steps: report.steps.map((s, i) => {
      const note = s.kind === "note";
      const out = note && noteOut.has(i);
      const typed = s.kind === "type" && !s.masked && s.text ? { text: s.text, out: typedOut.has(i), goes: goes(true, typedOut.has(i)) } : undefined;
      const sent = ticketCopy.steps.find((x) => x.n === s.n), finds = findsOf(s);
      return {
        i, n: s.n, kind: s.kind, line: stepLine(sent ?? s),
        ...(s.kind !== "navigate" && !note ? { page: s.url } : {}), ...(finds.length ? { finds } : {}),
        ...(typed ? { typed } : {}), ...(note ? { note: { out } } : {}),
        goes: goes(s.kind !== "scroll", out),
      };
    }),
    requests: failed.map((i) => {
      const r = report.network[i], out = reqOut.has(i);
      const g = { ticket: !out && rank(failed, reqOut, i, false) < IN_TICKET, crew: (!out || !keep) && rank(failed, reqOut, i, true) < IN_READING };
      const hasBody = !!(r.requestBody || r.responseBody), bOut = out || bodyOut.has(i);
      return {
        i, method: r.method, url: r.url, status: answerOf(r), type: r.type, out,
        ...(hasBody ? { body: { ...(r.requestBody ? { sent: r.requestBody } : {}), ...(r.responseBody ? { answered: r.responseBody } : {}), out: bOut, goes: { ticket: g.ticket && !bOut, crew: g.crew && (!bOut || !keep) } } } : {}),
        goes: g,
      };
    }),
    console: errors.map((i) => {
      const l = report.console[i], out = lineOut.has(i);
      const g = { ticket: !out && rank(errors, lineOut, i, false) < IN_TICKET, crew: (!out || !keep) && rank(errors, lineOut, i, true) < IN_READING };
      const sOut = out || stackOut.has(i);
      return { i, text: l.text, ...(l.source ? { source: l.source } : {}), ...(l.stack ? { stack: { text: l.stack, out: sOut, goes: { ticket: false, crew: g.crew && (!sOut || !keep) } } } : {}), out, goes: g };
    }),
    pictures: shotsOf(report).map((name) => {
      const s = report.steps.find((x) => x.shot === name);
      const label = name === report.endShot ? "The page as it was left" : s ? `After step ${s.n}: ${stepLine(s)}` : name;
      return { name, label, out: shotOut.has(name), goes: goes(false, shotOut.has(name)) };
    }),
    others: { requests: report.network.length - failed.length, console: report.console.length - errors.length },
  };
}

// Every piece of text the preview shows: what a test checks the ticket and the reading against.
export function leavingText(l: Leaving): string[] {
  return [
    l.head.id, l.head.title, l.head.created, l.head.start, l.head.end, ...(l.head.from?.name ? [l.head.from.name] : []),
    ...l.said.map((s) => s.text),
    ...l.steps.flatMap((s) => [s.line, ...(s.page ? [s.page] : []), ...(s.finds ?? []), ...(s.typed ? [s.typed.text] : [])]),
    ...l.requests.flatMap((r) => [`${r.method} ${r.url} → ${r.status}`, r.type, ...(r.body?.sent ? [r.body.sent] : []), ...(r.body?.answered ? [r.body.answered] : [])]),
    ...l.console.flatMap((c) => [c.text, ...(c.source ? [c.source] : []), ...(c.stack ? [c.stack.text] : [])]),
    ...l.pictures.map((p) => p.label),
  ];
}
