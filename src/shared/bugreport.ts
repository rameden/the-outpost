// A bug report: what you did on a page in the in-app browser while Record was on, kept so it can
// be read back, turned into a ticket and replayed.
//
// The Browser panel's Record button starts one on the front tab (services/browser/recorder.service.ts):
// each thing you do becomes a step with a locator for what it was done to, a picture is taken after
// each, and the tab's console and requests are kept alongside. Stopping saves it with the outpost's
// data (stores/bugreports.store.ts: camp/bugreports/<id>/, a report.json and its pictures).
//
// The format is versioned and holds nothing about this machine: addresses of pages, times counted
// from the start of the recording, and pictures named by their step. What you typed into a password
// or card field is never in it (the step says masked), and whatever the outpost's redaction knows
// as a credential is replaced before it's saved.

// (A field an older Outpost can leave unread, like `from`, is added without a new version: the
// number goes up when a report written the new way would be misread by one that only knows the old.)
export const BUG_REPORT_VERSION = 1;

// What a step was done to, most telling first: a test id, then role and accessible name, the
// field's label or placeholder, its own text, and a CSS path as the last resort. Replay
// (replay.service.ts) and the Playwright test (bugreport.service.ts) try them in that order.
export type StepLocator = {
  tag: string;
  testId?: string; // data-testid
  role?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  text?: string;
  css: string; // its path in the root it's in: the page, or the shadow root of the last of hosts
  // The elements whose (open) shadow roots it's inside, outermost first, each by its css path in
  // the root it is in turn in. None for an element of the page itself.
  hosts?: string[];
};

// n: its place, from 1. at: milliseconds since the recording started. url: the page it happened on.
// shot: the picture taken just after it, a file beside report.json (shots/<n>.jpg).
type StepBase = { n: number; at: number; url: string; shot?: string };
export type ReportStep = StepBase & (
  // how: typed in the address bar (or the page the recording started on), or Back, Forward, Reload.
  | { kind: "navigate"; to: string; how: "address" | "back" | "forward" | "reload" | "start" }
  | { kind: "click"; target: StepLocator; x: number; y: number }
  // What the field held once you'd finished typing in it. masked: a password or card field, so text is empty.
  | { kind: "type"; target: StepLocator; text: string; masked?: true }
  | { kind: "select"; target: StepLocator; value: string; option?: string }
  // seen: the recorder could tell what the key went to (nothing hidden there), so it's kept as a key wherever it was pressed.
  | { kind: "key"; key: string; code: string; modifiers: string[]; target?: StepLocator; seen?: true }
  | { kind: "scroll"; x: number; y: number; target?: StepLocator }
  // Your own words, put in while recording. wrong: "this is where it went wrong".
  // frame: not your words but the recorder's, saying focus went into a frame (whose own page a
  // recording doesn't follow), so something may have been done there that isn't among the steps.
  // closed: the recorder's too, saying keys were typed at a web component, which can keep its
  // fields where the recorder can't see what they are: the keys themselves aren't kept.
  | { kind: "note"; text: string; wrong?: true; frame?: true; closed?: true }
);
export type ReportStepKind = ReportStep["kind"];

export type ReportConsoleLine = { at: number; level: "log" | "info" | "warn" | "error" | "debug"; text: string; source?: string; stack?: string; exception?: true };

// A request the page made while recording. requestBody and responseBody are kept for requests that
// failed (and requestBody for the page's own API calls), as text, cut short; headers never are.
export type ReportRequest = {
  at: number; method: string; url: string; type: string;
  status?: number; statusText?: string; error?: string; ms?: number; size?: number; mimeType?: string;
  requestBody?: string; responseBody?: string;
};

// Where a report that wasn't recorded in this outpost's own browser came from: a file someone
// handed over (name: the file's), or one of the upload links you made with "Ask for a bug report"
// (name: what you called the link). Put on by the outpost as the report arrives, never taken from
// whoever sent it. Everything in such a report is someone else's account of a page.
export type ReportOrigin = { via: "file" | "link"; at: string; name?: string };

export type BugReport = {
  version: number;
  id: string;
  title: string;
  created: string; // ISO
  duration: number; // ms
  start: { url: string; title: string };
  end: { url: string; title: string };
  viewport: { width: number; height: number; scale: number };
  scheme: "auto" | "light" | "dark";
  userAgent: string;
  expected?: string; // what should have happened, in your words
  actual?: string; // what happened instead
  steps: ReportStep[];
  cut?: true; // it ran past the most steps one holds
  console: ReportConsoleLine[];
  network: ReportRequest[];
  endShot?: string; // the page as it was when you stopped
  from?: ReportOrigin; // only on one that came from outside
};

// One line of the list of reports (GET /api/browser/reports).
export type BugReportSummary = { id: string; title: string; created: string; url: string; steps: number; errors: number; failed: number; from?: ReportOrigin["via"] };

// An upload link that's waiting for its report (GET /api/browser/report/links): never the link itself.
export type ReportLink = { id: string; name: string; made: string; expires: string };

// While one is being made, in the browser's state.
export type BrowserRecording = { tab: string; since: number; steps: number };

// The last five minutes of your own tabs, kept in memory so a bug that already happened can still
// be reported (services/browser/lookback.service.ts). In the browser's state while the setting is
// on. paused: kept nothing since you paused it (and dropped what it had); held: a recording is under
// way, which keeps everything itself, so this starts again when it ends. since: when what it holds
// now began (a report covers no more than the last five minutes of it).
export type BrowserLookback = { paused?: true; held?: true; since: number };

// The routes (all for this machine only, like the rest of the browser's):
//   POST /api/browser/record/start   { tab }                          → { recording }
//   POST /api/browser/record/note    { tab, text, wrong? }            → { recording }
//   POST /api/browser/record/stop    { tab, title?, expected?, actual?, discard? } → { report?: BugReportSummary }
//   GET  /api/browser/reports                                         → { reports: BugReportSummary[] }
//   GET  /api/browser/report?id=                                      → { report: BugReport, cut?: ReportCut }   cut: the one kept with it
//   GET  /api/browser/report/shot?id=&name=                           → the picture (a JPEG)
//   POST /api/browser/report/remove  { id }                           → { reports }
//   POST /api/browser/report/draft   { id, cut: ReportCut, keep }     → { draft: BugTicketDraft, kept }   keep: store the cut with the report (false: drop one stored)
//   POST /api/browser/lookback        { on?, paused? }                 → { lookback?: BrowserLookback }
//   POST /api/browser/lookback/report { tab, title?, expected?, actual?, wrong? } → { report: BugReportSummary }
//   POST /api/browser/report/import  { name, data }                   → { report: BugReportSummary }   a report's archive, base64
//   GET  /api/browser/report/links                                    → { links: ReportLink[], addresses: string[] }
//   POST /api/browser/report/link    { name, origin }                 → { link, hours, links }         a one-time upload link
//   POST /api/browser/report/link/revoke { id }                       → { links }
// And one that isn't for this machine only, nor behind the key (routes/inbox.routes.ts): it takes a
// report from whoever holds a link made above, once.
//   POST /api/report-inbox           the archive as the body, Authorization: Bearer <the link's token> → { ok: true }
// A ticket drafted from a report: nothing is filed until you save it in the ticket's own form.
export type BugTicketDraft = { title: string; criteria: string[]; description: string; labels: string[]; priority: "low" | "medium" | "high"; from: { kind: "report"; id: string; title: string } };

// How many reports an outpost keeps, how much room they may take together, and for how long
// (stores/bugreports.store.ts). Here so the page can say them.
export const MAX_REPORTS = 200;
export const MAX_REPORT_BYTES = 1024 * 1024 * 1024;
export const MAX_REPORT_DAYS = 90;
// The rule in a sentence, wherever the page says it (Settings, Devices).
export const REPORT_KEEPING = `A bug report is kept for ${MAX_REPORT_DAYS} days from when this outpost first had it, then deleted, pictures and all: what went is said in the feed. One that a ticket or a conversation still refers to is kept on. There's room for ${MAX_REPORTS} reports or ${MAX_REPORT_BYTES / 1024 / 1024 / 1024} GB together; past either, a new one is refused until you delete some, and none is deleted to make room.`;

export const isFailed = (r: Pick<ReportRequest, "status" | "error">) => !!r.error || (r.status ?? 0) >= 400;

// ---- what leaves this machine, and what you leave out of it ----
// What's made from a report and read by a model: a ticket's draft (its text, kept here as an
// Outpost ticket and read by whichever crew member works on it), and the crew's own reading of
// the report (the bug_report tool: its text, and a picture when one is asked for). Of the
// requests and console lines, both carry only what went wrong: these two say which.
export const failedRequest = (r: ReportRequest) => isFailed(r) && !/\/favicon\.ico(\?|$)/.test(r.url); // (a favicon nobody has isn't the bug)
export const errorLine = (l: ReportConsoleLine) => l.level === "error" && !/^Failed to load resource:/.test(l.text); // (Chrome's line for a failed request: the request says more)
// How many of each a ticket names, and the crew's reading.
export const IN_TICKET = 5;
export const IN_READING = 20;

// What you leave out of what's made from a report, chosen before a ticket is drafted from it
// (POST /api/browser/report/draft). Requests and console lines by their place in the report's
// lists; bodies: requests kept but without what was sent and answered; shots: pictures by name
// (shots/<n>.jpg, end.jpg); boxes: parts of a picture blocked out, in the picture's own pixels.
// It only ever takes away: nothing in it can put back what the report itself left out or masked.
// Kept with the report (its cuts.json) when you say so, and then the crew's reading of it is cut the same way.
export type CutBox = { x: number; y: number; w: number; h: number };
export type ReportCut = { shots: string[]; requests: number[]; bodies: number[]; console: number[]; boxes: Record<string, CutBox[]> };
export const MAX_BOXES = 20; // on one picture
export const MAX_ALL_BOXES = 200; // on all of a report's
export const noCut = (): ReportCut => ({ shots: [], requests: [], bodies: [], console: [], boxes: {} });
export const isNoCut = (c: ReportCut) => !c.shots.length && !c.requests.length && !c.bodies.length && !c.console.length && !Object.values(c.boxes).some((b) => b.length);
// Every picture a report has, in its order: the steps', then the page as it was left.
export const shotsOf = (r: Pick<BugReport, "steps" | "endShot">): string[] => [...r.steps.flatMap((s) => (s.shot ? [s.shot] : [])), ...(r.endShot ? [r.endShot] : [])];

// A locator in words, for a step's line: button "Save", the field labelled "Email", <div> "Total".
export function sayLocator(l: StepLocator | undefined): string {
  if (!l) return "the page";
  const q = (s: string) => JSON.stringify(s);
  if (l.role && l.name) return `${l.role} ${q(l.name)}`;
  if (l.label) return `the field labelled ${q(l.label)}`;
  if (l.placeholder) return `the field with placeholder ${q(l.placeholder)}`;
  if (l.testId) return `${l.role || `<${l.tag}>`} [data-testid=${q(l.testId)}]`;
  if (l.text) return `<${l.tag}> ${q(l.text)}`;
  return `${l.role ? `${l.role} ` : ""}${l.css}`;
}


// A step in words: what the list in the page, the crew's reading of it and a ticket's steps all show.
export function stepLine(s: ReportStep): string {
  switch (s.kind) {
    case "navigate": return s.how === "back" ? `Go back to ${s.to}` : s.how === "forward" ? `Go forward to ${s.to}` : s.how === "reload" ? `Reload ${s.to}` : `Open ${s.to}`;
    case "click": return `Click ${sayLocator(s.target)}`;
    case "type": return s.masked ? `Type into ${sayLocator(s.target)} (masked: a password or card field)` : `Type ${JSON.stringify(s.text)} into ${sayLocator(s.target)}`;
    case "select": return `Choose ${JSON.stringify(s.option || s.value)} in ${sayLocator(s.target)}`;
    case "key": return `Press ${[...s.modifiers, s.key === " " ? "Space" : s.key].join("+")}${s.target ? ` in ${sayLocator(s.target)}` : ""}`;
    case "scroll": return `Scroll ${s.target ? sayLocator(s.target) : "the page"} to ${s.x}, ${s.y}`;
    case "note": return s.wrong ? `This is where it went wrong${s.text ? `: ${s.text}` : ""}` : s.frame || s.closed ? s.text : `Note: ${s.text}`;
  }
}

