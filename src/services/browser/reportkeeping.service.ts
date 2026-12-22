// How long bug reports are kept: the sweep the clock runs (ticks.service.ts), which reports are
// held back from it, and saying what went.
//
// A report holds what a page said and sent, so one this outpost has had for MAX_REPORT_DAYS is
// deleted (stores/bugreports.store.ts). Never silently: what went is said in the feed and the
// terminal, as the camp's other housekeeping says what it did. And not one that something still
// refers to: a ticket made from it (or that names it), or a conversation that does (your words,
// the crew's answer, or a call of the bug_report tool with its id). If what refers to what can't
// be worked out, nothing is deleted for its age that time round. Nor is one that was opened in the
// last day (it may be on the page now), which the store keeps track of.
import { MAX_REPORT_DAYS, type BugReportSummary } from "../../shared/bugreport.js";
import { date } from "../../shared/dates.js";
import { allTurns } from "../../stores/threads.store.js";
import { sweepReports, type ReportLimits, type Swept } from "../../stores/bugreports.store.js";
import { flatTrim } from "../../utils/helpers.js";
import { feedReports } from "../outposts/uploadrefs.service.js";
import { loadTickets } from "../projects/tickets.service.js";
import { emit } from "../run/events.service.js";

const ID = /\bbr-[a-z0-9]{8}\b/g;

// The reports something still refers to, by id.
export function referencedReports(): Set<string> {
  const ids = new Set<string>();
  const named = (text: unknown) => { if (typeof text === "string") for (const m of text.matchAll(ID)) ids.add(m[0]); };
  for (const t of loadTickets()) {
    if (t.from?.kind === "report") ids.add(t.from.id);
    named(t.title); named(t.description); t.criteria.forEach(named);
  }
  for (const t of allTurns()) { named(t.task); named(t.reply); }
  // The feed is where a conversation's tool calls are kept, its older lines in the feed's archive.
  // No feed yet is nothing referred to; one that can't be read, or an archive that can't, isn't: this throws.
  for (const id of feedReports()) ids.add(id);
  return ids;
}

// One report in the line that says it went. A report sent in from outside is named by its id and
// not its title: its title is the sender's words, and this line goes where the crew's are read.
const SAID = 5;
const called = (r: BugReportSummary) => `${r.from ? `one sent in (${r.id})` : JSON.stringify(flatTrim(r.title, 60) || "Untitled")}, recorded ${date(r.created)}`;
export function sweptLine(s: Swept, days = MAX_REPORT_DAYS): string {
  const n = s.old.length;
  if (!n && !s.unfinished && !s.broken) return "";
  const parts: string[] = [];
  if (n) parts.push(`Deleted ${n} bug report${n === 1 ? "" : "s"} kept here for ${days} days, pictures and all: ${s.old.slice(0, SAID).map(called).join("; ")}${n > SAID ? `; and ${n - SAID} more` : ""}.`);
  if (n && s.held) parts.push(`${s.held} as old ${s.held === 1 ? "was" : "were"} kept, since a ticket or a conversation still refers to ${s.held === 1 ? "it" : "them"}.`);
  if (n && s.open) parts.push(`${s.open} as old ${s.open === 1 ? "was" : "were"} kept for now, having been opened in the last day.`);
  if (s.broken) parts.push(`Deleted ${s.broken} folder${s.broken === 1 ? "" : "s"} from the bug reports whose report.json wasn't a report: ${s.broken === 1 ? "it was" : "they were"} in no list, and took up room.`);
  if (s.unfinished) parts.push(`Cleared ${s.unfinished} half-written report folder${s.unfinished === 1 ? "" : "s"} a crash left behind.`);
  return parts.join(" ");
}

// The sweep, with what it's told to hold back, said afterwards. Answers what went.
export function tidyReports(o: { now?: number; up?: number; limits?: ReportLimits; referenced?: () => Set<string> } = {}): Swept & { unsure?: string } {
  let keep: (id: string) => boolean;
  let unsure: string | undefined;
  try {
    const held = (o.referenced ?? referencedReports)();
    keep = (id) => held.has(id);
  } catch (e: any) {
    unsure = String(e?.message ?? e);
    keep = () => true;
  }
  const swept = sweepReports({ now: o.now, up: o.up, limits: o.limits, keep });
  const line = sweptLine(swept, o.limits?.days);
  if (line) emit({ type: "notice", who: "Housekeeping", emoji: "🧹", depth: 0, text: `${line}` });
  if (swept.old.length) emit({ type: "changed", what: "reports" });
  return { ...swept, ...(unsure ? { unsure } : {}) };
}
