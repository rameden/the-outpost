// The weekly review: one page on how the last week of runs went, counted from records the camp
// already keeps: the quest log, your ratings, the signals (what you stopped, steered or
// corrected), the error log and the cases captured for evals. No model is asked anything. It is
// counting and sorting, so it costs nothing to write and the same records give the same page.
//
// (The weekly chronicle and the weekly retro in reports.service.ts are different things: each is about
// one project and is written by a model. This is about the whole outpost and is arithmetic.)
//
// Where it goes: camp/reviews/<ISO year>-W<week>.md, for example camp/reviews/2026-W48.md.
//
// When it's written:
//   - /week writes the last seven days up to now, under this week's name, and shows it.
//     /week last writes last week (Monday to Sunday) again, with any ratings that came since.
//   - By itself, once a week: see maybeWriteWeeklyReview at the bottom for the rule.
//
// What counts as "this week": a run counts in the week it ended in (a review written just after
// midnight then misses nothing that was still going), and a rating, a signal or an error counts
// in the week it was recorded. So a run from last week that you rated down on Monday is in this
// week's "Rated down", marked as having run earlier.
//
// signals.store.ts and errlog.store.ts own their files. This only reads them, with its own small idea of a
// line, so a field added there doesn't break this and a missing file is simply a quiet week.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { archiveSize } from "../../stores/archive.store.js";
import { traceMonths, TRACE_DIR } from "../../stores/trace.store.js";
import { outpostsHome } from "../../config/outpost.js";
import { readJsonl, writeAtomic } from "../../utils/atomic.js";
import { usd } from "../run/costs.service.js";
import { guessNote } from "../../shared/guess.js";
import { activePack, currentName } from "../crew/crew.service.js";
import { earnedBetween, type EarnedLine } from "../crew/crewbadges.service.js";
import { cap, many } from "../crew/wordfill.service.js";
import { allFeedback, type Feedback } from "../memory/feedback.service.js";
import { flat } from "../../utils/helpers.js";
import { plural as count } from "../../utils/text.js";
import { allQuests, isSmall, isWork, questCost, QUEST_LOG_PATH, withGuess, type QuestEntry } from "../../stores/questlog.store.js";
import { ERRORS_PATH } from "../../stores/errlog.store.js";
import { CAPTURED_DIR } from "./promote.service.js"; // one folder per captured case, each with a case.json
import { SIGNALS_PATH } from "../../stores/signals.store.js";
import { DAY_MS } from "../../utils/time.js";
import { campDir, campFile } from "../../config/paths.js";

export const REVIEWS_DIR = campDir("reviews");

const TOP = 5;            // how many runs each list shows

// ---------- Weeks ----------
// Weeks run Monday to Sunday by your local calendar (as the other weekly reports do), and are
// numbered the ISO way: a week belongs to the year its Thursday is in, so 1 January can fall in
// week 52 or 53 of the year before, and 30 December in week 1 of the year after.
export function isoWeek(when: number | Date): { year: number; week: number } {
  const d = new Date(when);
  const sinceMonday = (d.getDay() + 6) % 7;
  const thursday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - sinceMonday + 3);
  const jan4 = new Date(thursday.getFullYear(), 0, 4); // always in week 1
  const firstThursday = new Date(jan4.getFullYear(), 0, 4 - ((jan4.getDay() + 6) % 7) + 3);
  // Rounded, since a week with a clock change in it is an hour longer or shorter than seven days.
  return { year: thursday.getFullYear(), week: 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * DAY_MS)) };
}
// "2026-W48": what a week's review is called, and its file's name.
export function weekName(when: number | Date): string {
  const { year, week } = isoWeek(when);
  return `${year}-W${String(week).padStart(2, "0")}`;
}
export const reviewPath = (when: number | Date) => `${REVIEWS_DIR}/${weekName(when)}.md`;

// Midnight at the start of the Monday of the week a moment falls in, and the same a week on.
// (Through the calendar, not by adding hours, so a clock change doesn't move it.)
function mondayOf(when: number): number {
  const d = new Date(when);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
}
function mondayAfter(monday: number): number {
  const d = new Date(monday);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7).getTime();
}
// The same time of day, this many days earlier.
function daysBefore(when: number, days: number): number {
  const d = new Date(when);
  d.setDate(d.getDate() - days);
  return d.getTime();
}

// ---------- What's read ----------
// As much of a signal and of an error line as the review uses. Everything is optional: a line
// without what's needed is skipped rather than trusted.
type SignalLine = { time?: unknown; kind?: unknown; expedition?: unknown; agent?: unknown; detail?: { correction?: unknown; text?: unknown } | null };
type ErrorLine = { time?: unknown; source?: unknown; message?: unknown; commit?: unknown; repeats?: unknown };

// What says a run went badly, worst first (the order they're listed in, too). "corrected" is a
// follow-up message that read as a correction; a follow-up that didn't says nothing either way.
export const TROUBLE = ["stopped", "corrected", "undone", "retry", "plan_rejected", "plan_edited", "sent_back", "steered"] as const;
export type Trouble = (typeof TROUBLE)[number];
const TROUBLE_WORDS: Record<Trouble, string> = {
  stopped: "stopped", corrected: "corrected", undone: "undone", retry: "asked again",
  plan_rejected: "plan turned down", plan_edited: "plan changed", sent_back: "sent back by a check or a review", steered: "steered",
};
type Counts = Partial<Record<Trouble, number>>;

// How a run ended, in plain words.
const ENDED: Record<string, string> = {
  done: "finished", stopped: "stopped", cut_off: "cut off", out_of_turns: "ran out of turns",
  over_budget: "went over budget", refused: "refused", error: "failed with an error",
};
const ENDED_ORDER = ["done", "stopped", "cut_off", "out_of_turns", "over_budget", "refused", "error"];
const endedAs = (status: string) => ENDED[status] ?? status;

// ---------- Runs ----------
// One run: everything logged under one expedition id, added up. The quest log has a line for
// the lead's own work and one for each crew member it sent out; a chat with one crew member has
// only that member's line. A line with no id (older logs) is a run by itself.
export type Run = {
  expedition?: string;
  job?: string;          // the scheduled job it was, if it was one
  who: string;           // "Quartermaster with Scout and Artificer"
  task: string;          // what was asked, as the log keeps it
  status: string;        // how the lead's run ended (or the last line's, when there's no lead)
  cost: number;          // everyone's, added up
  estimated: number;     // how much of that is an estimate for work done on your Claude subscription
  guessed: number;       // how much of it is on a model whose price wasn't known (costs.service.ts)
  turns: number;         // everyone's, added up
  seconds: number;       // the lead's time (the crew's is inside it)
  started: number;
  ended: number;
  commit?: string;       // the build of the app it ran on, when the log says
  rating?: "up" | "down";
  note?: string;
};

const isLead = (q: QuestEntry) => q.kind === "expedition" || q.kind === "job";
// A line with numbers missing (cut short, or from a much older camp) counts as nothing, not as an error.
const costOfLine = (q: QuestEntry) => { try { const c = questCost(q); return Number.isFinite(c) ? c : 0; } catch { return 0; } };
const costOfLines = (lines: QuestEntry[]) => lines.reduce((sum, q) => sum + costOfLine(q), 0);
const estimatedOf = (lines: QuestEntry[]) => costOfLines(lines.filter((q) => q.runtime === "claude-code"));
const guessedOf = (lines: QuestEntry[]) => lines.reduce((sum, q) => sum + (Number(q.guessedUsd) || 0), 0);
const names = (list: string[]) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

// small: the camp's own small jobs done for the run, which add to what it cost and nothing else.
function runOf(lines: QuestEntry[], rated: Map<string, Feedback>, small: QuestEntry[] = []): Run {
  const leads = lines.filter(isLead);
  const lead = leads[leads.length - 1];
  const head = lead ?? lines[0];
  const last = lead ?? lines[lines.length - 1];
  const leadName = currentName(head.character);
  const others = [...new Set(lines.filter((q) => q !== head).map((q) => currentName(q.character)))].filter((n) => n !== leadName);
  const starts = lines.map((q) => Date.parse(q.time)).filter(Number.isFinite);
  const ends = lines.map((q) => Date.parse(q.time) + (Number(q.seconds) || 0) * 1000).filter(Number.isFinite);
  const commit = [head, ...lines].map((q) => (q as { commit?: unknown }).commit).find((c): c is string => typeof c === "string" && c.length > 0);
  const job = lines.find((q) => q.job)?.job;
  const f = head.expedition ? rated.get(head.expedition) : undefined;
  const all = [...lines, ...small];
  return {
    ...(head.expedition ? { expedition: head.expedition } : {}),
    ...(job ? { job } : {}),
    who: others.length ? `${leadName} with ${names(others)}` : leadName,
    task: String(head.task ?? ""),
    status: String(last.status ?? "unknown"),
    cost: costOfLines(all),
    estimated: estimatedOf(all),
    guessed: guessedOf(all),
    turns: lines.reduce((sum, q) => sum + (Number(q.turns) || 0), 0),
    seconds: (leads.length ? leads : lines).reduce((sum, q) => sum + (Number(q.seconds) || 0), 0),
    started: starts.length ? Math.min(...starts) : 0,
    ended: ends.length ? Math.max(...ends) : 0,
    ...(commit ? { commit } : {}),
    ...(f ? { rating: f.rating } : {}),
    ...(f?.note ? { note: f.note } : {}),
  };
}

// Every run on record, in the order each was first logged, and the camp's small jobs that were for none of them.
function allRuns(rated: Map<string, Feedback>): { runs: Run[]; loose: QuestEntry[] } {
  const groups = new Map<string, QuestEntry[]>(), small = new Map<string, QuestEntry[]>();
  allQuests().forEach((q, i) => {
    if (!q || typeof q !== "object" || typeof q.time !== "string") return;
    if (isSmall(q)) { small.set(q.expedition ?? "", [...(small.get(q.expedition ?? "") ?? []), q]); return; }
    if (!isWork(q)) return; // (a Velocity turn is no run to review)
    const key = q.expedition || `line ${i}`;
    const lines = groups.get(key);
    if (lines) lines.push(q); else groups.set(key, [q]);
  });
  const runs = [...groups].map(([key, lines]) => runOf(lines, rated, small.get(key)));
  return { runs, loose: [...small].filter(([key]) => !groups.has(key)).flatMap(([, lines]) => lines) };
}

// ---------- The review ----------
// A run named somewhere in the review. `run` is missing when the log no longer has it (or never
// did: a signal can name a run that hadn't finished when the review was written).
export type Named = { expedition: string; task: string; who: string; run?: Run };
export type RatedDown = Named & { note?: string; ratedAt: number; earlier: boolean };   // earlier: it ran before this week
export type Troubled = Named & { trouble: Counts; count: number; said?: string };        // said: what you wrote when you corrected it
export type Candidate = Named & { why: string; score: number };
export type Build = { commit: string; runs: number; done: number; cost: number; guessed: number; turns: number; down: number; edited: number; errors: number };
export type ErrorKind = { source: string; message: string; count: number; last: number };

export type WeeklyReview = {
  week: string;            // "2026-W48": the ISO week `to` falls in
  from: number; to: number; days: number;   // what it covers: after `from`, up to and including `to`
  wholeWeek: boolean;      // exactly one Monday-to-Sunday week
  totals: {
    runs: number; jobs: number;
    byStatus: Record<string, number>;
    cost: number; estimated: number; guessed: number; turns: number; seconds: number;
    small: number;                               // how much of the cost was the camp's own small jobs that were for no run (ideas, tidying notes, the brief)
    up: number; down: number; unrated: number;   // of this week's runs (a scheduled job can't be rated, so it's in none of these)
  };
  ratedDown: RatedDown[];  // notes first, then the dearest
  costliest: Run[];
  mostTurns: Run[];
  signals: { counts: Counts; followups: number; runs: Troubled[] };
  errors: { total: number; sources: { source: string; count: number }[]; top: ErrorKind[]; kinds: number };
  builds: Build[];         // empty unless the week's runs were on more than one build
  candidates: Candidate[];
  captured: { total: number; thisWeek: number };  // cases already captured, and how many of them are this week's runs
  archive: { files: number; bytes: number } | null;
  traces: { files: number; bytes: number } | null;     // every run's trace (trace.store.ts)
  worktrees: { count: number; bytes: number } | null;  // the worktrees feature branches are run from: this machine's, not only this outpost's
  badges: { word: string; earned: EarnedLine[] };  // the crew's badges earned in these days (crewbadges.service.ts), and what the pack calls a badge; none with badges off
};

const byId = (a?: string, b?: string) => String(a ?? "").localeCompare(String(b ?? ""));

// The runs captured as eval cases so far: the expedition each came from.
function capturedRuns(): { total: number; expeditions: Set<string> } {
  const expeditions = new Set<string>();
  let total = 0;
  let ids: string[] = [];
  try { ids = readdirSync(CAPTURED_DIR); } catch { /* none captured yet */ }
  for (const id of ids) {
    try {
      const c = JSON.parse(readFileSync(join(CAPTURED_DIR, id, "case.json"), "utf8")) as { expedition?: unknown };
      total++;
      if (typeof c?.expedition === "string" && c.expedition) expeditions.add(c.expedition);
    } catch { /* not a case folder, or one still being written */ }
  }
  return { total, expeditions };
}

// The same error, whatever ids and numbers it happened to carry: its first line with those taken out.
const errorKey = (message: string) => message.split("\n")[0].replace(/\b[0-9a-f]{8,}\b/gi, "#").replace(/\d+/g, "#").replace(/\s+/g, " ").trim().toLowerCase();
// How many errors one line stands for. errlog.store.ts writes an error once, and if the same one keeps
// coming within the minute it writes one more line saying how many more there were (`repeats`).
const timesSeen = (e: ErrorLine) => (typeof e.repeats === "number" && e.repeats > 0 ? Math.round(e.repeats) : 1);
// A build without the mark of uncommitted edits ("3f2a9c1d0b7e+a41c07" is the build 3f2a9c1d0b7e).
const baseCommit = (commit: string) => commit.split("+")[0];

export function weeklyReview(now = Date.now(), days = 7): WeeklyReview {
  const to = now;
  const from = daysBefore(now, days);
  const inWeek = (t: number) => Number.isFinite(t) && t > from && t <= to;

  const rated = new Map(allFeedback().filter((f) => f && typeof f.expedition === "string").map((f) => [f.expedition, f] as const));
  const { runs: everyRun, loose } = allRuns(rated);
  const small = loose.filter((q) => inWeek(Date.parse(q.time)));
  const known = new Map<string, Run>();
  for (const r of everyRun) if (r.expedition) known.set(r.expedition, r);
  const runs = everyRun.filter((r) => inWeek(r.ended));
  const thisWeek = new Set(runs.map((r) => r.expedition).filter((id): id is string => !!id));

  // Whoever a rating, a signal or a candidate is about: from the log, else from what the rating
  // or the signal itself says.
  const named = (expedition: string, fallback: { task?: string; agent?: string } = {}): Named => {
    const run = known.get(expedition);
    return run ? { expedition, task: run.task, who: run.who, run }
      : { expedition, task: fallback.task ?? "", who: fallback.agent ? currentName(fallback.agent) : "" };
  };

  // ----- Totals -----
  const byStatus: Record<string, number> = {};
  for (const r of runs) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  const asked = runs.filter((r) => !r.job);
  const totals = {
    runs: runs.length, jobs: runs.length - asked.length, byStatus,
    cost: runs.reduce((s, r) => s + r.cost, 0) + costOfLines(small), estimated: runs.reduce((s, r) => s + r.estimated, 0) + estimatedOf(small),
    guessed: runs.reduce((s, r) => s + r.guessed, 0) + guessedOf(small),
    small: costOfLines(small),
    turns: runs.reduce((s, r) => s + r.turns, 0), seconds: runs.reduce((s, r) => s + r.seconds, 0),
    up: asked.filter((r) => r.rating === "up").length, down: asked.filter((r) => r.rating === "down").length,
    unrated: asked.filter((r) => !r.rating).length,
  };

  // ----- Rated down: this week's runs, and older runs you rated this week -----
  const ratedDown: RatedDown[] = [...rated.values()]
    .filter((f) => f.rating === "down" && (thisWeek.has(f.expedition) || inWeek(Date.parse(f.time))))
    .map((f) => ({ ...named(f.expedition, f), ...(f.note ? { note: f.note } : {}), ratedAt: Date.parse(f.time) || 0, earlier: !thisWeek.has(f.expedition) }))
    .sort((a, b) => Number(!!b.note) - Number(!!a.note) || (b.run?.cost ?? 0) - (a.run?.cost ?? 0) || b.ratedAt - a.ratedAt || byId(a.expedition, b.expedition));

  // ----- Dearest and longest -----
  const costliest = runs.filter((r) => r.cost > 0)
    .sort((a, b) => b.cost - a.cost || b.turns - a.turns || b.ended - a.ended || byId(a.expedition, b.expedition)).slice(0, TOP);
  const mostTurns = runs.filter((r) => r.turns > 0)
    .sort((a, b) => b.turns - a.turns || b.cost - a.cost || b.ended - a.ended || byId(a.expedition, b.expedition)).slice(0, TOP);

  // ----- Signals -----
  const counts: Counts = {};
  let followups = 0;
  const troubled = new Map<string, Troubled>();
  for (const s of readJsonl<SignalLine>(SIGNALS_PATH)) {
    if (!s || typeof s !== "object" || typeof s.time !== "string" || typeof s.kind !== "string" || !inWeek(Date.parse(s.time))) continue;
    if (s.kind === "followup") followups++;
    const kind = s.kind === "followup" ? (s.detail?.correction === true ? "corrected" : null) : (TROUBLE as readonly string[]).includes(s.kind) ? (s.kind as Trouble) : null;
    if (!kind) continue;
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (typeof s.expedition !== "string" || !s.expedition) continue; // counted above; there's no run to put it against
    let t = troubled.get(s.expedition);
    if (!t) troubled.set(s.expedition, (t = { ...named(s.expedition, { agent: typeof s.agent === "string" ? s.agent : undefined }), trouble: {}, count: 0 }));
    t.trouble[kind] = (t.trouble[kind] ?? 0) + 1;
    t.count++;
    if (kind === "corrected" && typeof s.detail?.text === "string" && s.detail.text) t.said = s.detail.text;
  }
  const signalRuns = [...troubled.values()]
    .sort((a, b) => b.count - a.count || (b.run?.cost ?? 0) - (a.run?.cost ?? 0) || (b.run?.ended ?? 0) - (a.run?.ended ?? 0) || byId(a.expedition, b.expedition));

  // ----- Errors -----
  const kinds = new Map<string, ErrorKind>();
  const sources = new Map<string, number>();
  const errorsOn = new Map<string, number>(); // by build
  let errorTotal = 0;
  for (const e of readJsonl<ErrorLine>(ERRORS_PATH)) {
    if (!e || typeof e !== "object" || typeof e.time !== "string") continue;
    const at = Date.parse(e.time);
    if (!inWeek(at)) continue;
    const source = typeof e.source === "string" && e.source ? e.source : "unknown";
    const message = typeof e.message === "string" && e.message ? e.message : "(no message)";
    const n = timesSeen(e);
    errorTotal += n;
    sources.set(source, (sources.get(source) ?? 0) + n);
    if (typeof e.commit === "string" && e.commit) errorsOn.set(baseCommit(e.commit), (errorsOn.get(baseCommit(e.commit)) ?? 0) + n);
    const key = `${source}\n${errorKey(message)}`;
    const kind = kinds.get(key);
    if (kind) { kind.count += n; kind.last = Math.max(kind.last, at); }
    else kinds.set(key, { source, message: message.split("\n")[0], count: n, last: at });
  }
  const errors = {
    total: errorTotal,
    sources: [...sources].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count || a.source.localeCompare(b.source)),
    top: [...kinds.values()].sort((a, b) => b.count - a.count || b.last - a.last || a.source.localeCompare(b.source) || a.message.localeCompare(b.message)).slice(0, TOP),
    kinds: kinds.size,
  };

  // ----- By build: only worth a section when the week ran on more than one -----
  const buildOf = new Map<string, Build>();
  for (const r of [...runs].sort((a, b) => a.ended - b.ended)) {
    const commit = r.commit ? baseCommit(r.commit) : "";
    let b = buildOf.get(commit);
    if (!b) buildOf.set(commit, (b = { commit, runs: 0, done: 0, cost: 0, guessed: 0, turns: 0, down: 0, edited: 0, errors: commit ? errorsOn.get(commit) ?? 0 : 0 }));
    b.runs++; b.cost += r.cost; b.guessed += r.guessed; b.turns += r.turns;
    if (r.status === "done") b.done++;
    if (r.rating === "down") b.down++;
    if (r.commit?.includes("+")) b.edited++;
  }
  const builds = [...buildOf.keys()].filter(Boolean).length > 1 ? [...buildOf.values()] : [];

  // ----- Worth making into evals -----
  // A run that went wrong in a way you noticed is the best kind of test case: what was asked is
  // on record, and so is what was wrong with the answer. Each thing that happened adds to a
  // score, the plainest signals most; being one of the week's dearest runs adds a little but is
  // never enough alone. Left out: runs already captured, and runs you rated up.
  const captured = capturedRuns();
  const dear = new Set(costliest.slice(0, 3).map((r) => r.expedition));
  const candidateIds = new Set<string>([...thisWeek, ...troubled.keys(), ...ratedDown.map((d) => d.expedition)]);
  const seenTasks = new Set<string>();
  const candidates: Candidate[] = [];
  const scored = [...candidateIds].filter((id) => !captured.expeditions.has(id)).map((id) => {
    const f = rated.get(id);
    const signalled = troubled.get(id);
    const who: Named = signalled && !f ? { expedition: id, task: signalled.task, who: signalled.who, ...(signalled.run ? { run: signalled.run } : {}) } : named(id, f);
    const t = signalled?.trouble ?? {};
    const why: [number, string][] = [];
    if (f?.rating === "down") why.push(f.note ? [6, `you rated it down and said why ("${flat(f.note, 80)}")`] : [4, "you rated it down"]);
    if (t.corrected) why.push([3, "your next message corrected it"]);
    if (t.undone) why.push([3, "you undid its changes"]);
    if (t.stopped) why.push([2, "you stopped it"]);
    if (t.retry) why.push([2, "you asked for the same thing again"]);
    if (t.plan_rejected) why.push([2, "you turned its plan down"]);
    const status = who.run?.status;
    if (status && status !== "done" && !(status === "stopped" && t.stopped)) why.push([2, status === "stopped" ? "it was stopped" : `it ${endedAs(status)}`]);
    if (t.sent_back) why.push([1, "a check or a review sent it back"]);
    if (t.steered) why.push([1, "you steered it while it ran"]);
    if (t.plan_edited) why.push([1, "you changed its plan"]);
    if (!why.length || f?.rating === "up") return null;
    if (who.run && dear.has(id)) why.push([1, `one of the week's most expensive (${usd(who.run.cost)}${who.run.guessed > 0 ? `, ${guessNote(usd(who.run.guessed))}` : ""})`]);
    why.sort((a, b) => b[0] - a[0]);
    return { ...who, why: why.slice(0, 3).map(([, text]) => text).join("; "), score: why.reduce((s, [n]) => s + n, 0) };
  }).filter((c): c is Candidate => c !== null)
    .sort((a, b) => b.score - a.score || (b.run?.cost ?? 0) - (a.run?.cost ?? 0) || (b.run?.ended ?? 0) - (a.run?.ended ?? 0) || byId(a.expedition, b.expedition));
  for (const c of scored) {
    // The same request failing again and again (a nightly job, say) is one case, not five.
    const task = flat(c.task, 200).toLowerCase();
    if (task && seenTasks.has(task)) continue;
    seenTasks.add(task);
    candidates.push(c);
    if (candidates.length === TOP) break;
  }

  let archive: WeeklyReview["archive"] = null;
  try { const a = archiveSize(); archive = { files: a.files, bytes: a.bytes }; } catch { /* the review goes without the figure */ }
  let traces: WeeklyReview["traces"] = null;
  try { const months = traceMonths(); traces = { files: months.reduce((n, m) => n + m.files, 0), bytes: months.reduce((n, m) => n + m.bytes, 0) }; } catch { /* nor this one */ }
  let worktrees: WeeklyReview["worktrees"] = null;
  try { worktrees = branchWorktreesSize(); } catch { /* nor this one */ }
  let badges: WeeklyReview["badges"] = { word: "badge", earned: [] };
  try { badges = { word: activePack().badges.badge, earned: earnedBetween(from, to) }; } catch { /* the review goes without the list */ }

  return {
    week: weekName(to), from, to, days,
    wholeWeek: days === 7 && mondayOf(to + 1) === to + 1,
    totals, ratedDown, costliest, mostTurns,
    signals: { counts, followups, runs: signalRuns },
    errors, builds, candidates,
    captured: { total: captured.total, thisWeek: [...captured.expeditions].filter((id) => thisWeek.has(id)).length },
    archive, traces, worktrees,
    badges,
  };
}

// The worktrees feature branches are run from (scripts/branches.ts keeps one a branch in .branches,
// beside the outposts): how many, and how big. Each is a whole checkout, with packages of its own
// once its lock file differs from the checkout's; a link (the checkout's node_modules) isn't followed.
function branchWorktreesSize(): { count: number; bytes: number } {
  const home = join(outpostsHome(), ".branches");
  const total = { count: 0, bytes: 0 };
  if (!existsSync(home)) return total;
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(dir, e.name));
      else if (e.isFile()) total.bytes += statSync(join(dir, e.name)).size;
    }
  };
  for (const e of readdirSync(home, { withFileTypes: true })) if (e.isDirectory()) { total.count++; walk(join(home, e.name)); }
  return total;
}

// ---------- As a page ----------
// Dates and sizes are written out here rather than left to the machine's locale, so the same
// records give the same page wherever it's written.
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
const dayText = (ms: number) => { const d = new Date(ms); return `${DAY_NAMES[d.getDay()]} ${MONTHS[d.getMonth()]} ${d.getDate()}`; };
const clock = (ms: number) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
function took(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const part = (n: number, unit: string) => (n ? ` ${n}${unit}` : "");
  if (s < 3600) return `${Math.floor(s / 60)}m${part(s % 60, "s")}`;
  return `${Math.floor(s / 3600)}h${part(Math.floor((s % 3600) / 60), "m")}`;
}
function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}
const REQUEST = 90;   // a request, cut to fit a line
const asRequest = (task: string) => flat(task, REQUEST) || "(no request on record)";
const troubleText = (t: Counts) => TROUBLE.filter((k) => t[k]).map((k) => `${TROUBLE_WORDS[k]}${t[k]! > 1 ? ` ${t[k]} times` : ""}`).join(", ");

// Who ran it and what it took, then its id: the two lines under every run in a list.
function runLines(n: Named | Run): string[] {
  const run: Run | undefined = "status" in n ? n : n.run;
  const who = n.who || "someone";
  const lines = run
    ? [`   - ${run.job ? `${who}, scheduled job "${run.job}"` : who}: ${withGuess(usd(run.cost), run.guessed)}, ${count(run.turns, "turn")}, ${took(run.seconds)}, ${endedAs(run.status)}`]
    : [`   - ${who}: not in the log, so there are no numbers for it`];
  if (n.expedition) lines.push(`   - Run: \`${n.expedition}\``);
  return lines;
}

export function renderWeeklyReview(r: WeeklyReview): string {
  const t = r.totals;
  const out: string[] = [`# Outpost weekly review: ${r.week}`, ""];
  const year = new Date(r.to).getFullYear();
  out.push(r.wholeWeek
    ? `${dayText(r.from + 1)} to ${dayText(r.to)}, ${year}.`
    : `The ${count(r.days, "day")} up to ${dayText(r.to)}, ${year}, ${clock(r.to)}. The week isn't over, so this is how it looks so far.`);
  out.push("", "Counted from Outpost's own records. No model was asked, so it cost nothing to write.", "");

  const section = (title: string, lines: string[]) => { out.push(`## ${title}`, "", ...lines, ""); };

  // ----- The week in numbers -----
  if (t.runs === 0) {
    out.push(r.wholeWeek ? "Nothing ran this week." : "Nothing ran in these days.", "");
  } else {
    const ended = [...ENDED_ORDER, ...Object.keys(t.byStatus).filter((s) => !ENDED_ORDER.includes(s)).sort()]
      .filter((s) => t.byStatus[s]).map((s) => `${t.byStatus[s]} ${endedAs(s)}`);
    section("The week in numbers", [
      `- Runs: ${t.runs}${t.jobs ? ` (${count(t.jobs, "scheduled job")}, ${t.runs - t.jobs} you asked for)` : ""}`,
      `- How they ended: ${ended.join(", ")}`,
      `- Cost: ${usd(t.cost)}${t.estimated > 0 ? ` (${usd(t.estimated)} of it is an estimate for work done on your Claude subscription, not a bill)` : ""}${t.guessed > 0 ? ` (${guessNote(usd(t.guessed))})` : ""}${t.small > 0 ? `, with ${usd(t.small)} for the camp's own small jobs (tidying notes, ideas, the brief)` : ""}`,
      `- Turns: ${t.turns}`,
      `- Time working: ${took(t.seconds)}`,
      `- Rated: ${t.up} up, ${t.down} down, ${t.unrated} not rated${t.jobs ? " (scheduled jobs can't be rated)" : ""}`,
    ]);
  }

  // ----- Badges earned -----
  // (Only when there are some: a week without one says nothing of it.)
  if (r.badges?.earned.length) {
    section(`${cap(many(r.badges.word))} earned ${r.wholeWeek ? "this week" : "in these days"}`,
      r.badges.earned.map((b) => `- The ${b.who}: ${b.badge} (${dayText(b.at)})`));
  }

  // ----- Rated down -----
  const downLines = r.ratedDown.flatMap((d, i) => [
    `${i + 1}. ${asRequest(d.task)}${d.earlier ? " (ran before this week, rated in it)" : ""}`,
    `   - ${d.note ? `Your note: ${flat(d.note, 240)}` : "No note"}`,
    ...runLines(d),
  ]);
  if (downLines.length) section("Rated down", downLines);
  else if (t.runs) section("Rated down", ["Nothing was rated down."]);

  // ----- Most expensive, most turns -----
  if (t.runs) {
    section("Most expensive", r.costliest.length
      ? r.costliest.flatMap((run, i) => [`${i + 1}. ${withGuess(usd(run.cost), run.guessed)}: ${asRequest(run.task)}`, ...runLines(run)])
      : ["No run cost anything."]);
    section("Most turns", r.mostTurns.length
      ? r.mostTurns.flatMap((run, i) => [`${i + 1}. ${count(run.turns, "turn")}: ${asRequest(run.task)}`, ...runLines(run)])
      : ["No run took a turn."]);
  }

  // ----- Stopped, steered or corrected -----
  const s = r.signals;
  const anySignal = TROUBLE.some((k) => s.counts[k]);
  if (anySignal || s.followups) {
    const lines: string[] = [];
    if (anySignal) lines.push(`In all: ${TROUBLE.filter((k) => s.counts[k]).map((k) => `${s.counts[k]} ${TROUBLE_WORDS[k]}`).join(", ")}.`);
    if (s.followups) lines.push(`You wrote again after a run ${count(s.followups, "time")}${s.counts.corrected ? `; ${s.counts.corrected} of those read as a correction` : ", none of them a correction"}.`);
    if (s.runs.length) lines.push("");
    for (const [i, run] of s.runs.slice(0, TOP).entries()) {
      lines.push(`${i + 1}. ${asRequest(run.task)}: ${troubleText(run.trouble)}`);
      if (run.said) lines.push(`   - You wrote: "${flat(run.said, 160)}"`);
      lines.push(...runLines(run));
    }
    if (s.runs.length > TOP) lines.push("", `And ${count(s.runs.length - TOP, "more run")}.`);
    section("Stopped, steered or corrected", lines);
  } else if (t.runs) {
    section("Stopped, steered or corrected", ["Nothing on record: no run was stopped, steered, corrected, undone or sent back."]);
  }

  // ----- Errors -----
  const e = r.errors;
  if (e.total) {
    const lines = [`${count(e.total, "error")}: ${e.sources.slice(0, TOP).map((x) => `${x.count} from ${x.source}`).join(", ")}${e.sources.length > TOP ? ", and others" : ""}.`, ""];
    for (const [i, kind] of e.top.entries()) lines.push(`${i + 1}. ${count(kind.count, "time")}, ${kind.source}: ${flat(kind.message, 140)}`);
    if (e.kinds > e.top.length) lines.push("", `And ${count(e.kinds - e.top.length, "other kind")}. They are all in ${campFile("errors.jsonl")}.`);
    section("Errors", lines);
  } else if (t.runs) {
    section("Errors", ["No errors on file."]);
  }

  // ----- By build -----
  if (r.builds.length) {
    section("By build", r.builds.map((b) =>
      `- ${b.commit || "Build not recorded"}: ${count(b.runs, "run")}, ${b.done} finished, ${usd(b.cost)} (${usd(b.cost / b.runs)} a run${b.guessed > 0 ? `; ${guessNote(usd(b.guessed))}` : ""}), ${b.down} rated down` +
      `${b.commit ? `, ${count(b.errors, "error")}` : ""}${b.edited ? ` (${b.edited} ran with uncommitted edits)` : ""}`));
  }

  // ----- Worth making into evals -----
  const capturedLine = r.captured.total
    ? `${count(r.captured.total, "case")} captured so far${r.captured.thisWeek ? ` (${r.captured.thisWeek} from this week's runs)` : ""}.`
    : "No cases captured yet.";
  if (r.candidates.length) {
    section("Worth making into evals", [
      `${capturedLine} ${r.captured.total ? "These aren't among them:" : "These would be a start:"}`, "",
      ...r.candidates.flatMap((c, i) => [`${i + 1}. ${asRequest(c.task)}`, `   - Why: ${c.why}`, ...runLines(c)]),
    ]);
  } else if (t.runs) {
    section("Worth making into evals", [`${capturedLine} Nothing new stands out this week.`]);
  }

  if (r.archive) out.push(r.archive.files ? `Kept on disk: the archive holds ${count(r.archive.files, "file")}, ${sizeText(r.archive.bytes)}.` : "Kept on disk: nothing in the archive yet.");
  if (r.traces?.files) out.push(`Run traces (${TRACE_DIR}) hold ${count(r.traces.files, "file")}, ${sizeText(r.traces.bytes)}.`);
  if (r.worktrees?.count) out.push(`${count(r.worktrees.count, "worktree")} for running feature branches ${r.worktrees.count === 1 ? "takes" : "take"} ${sizeText(r.worktrees.bytes)} (npm run outpost -- branches lists them).`);
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

// ---------- Writing it ----------
// Write the review of the `days` up to `now` under the name of the week `now` falls in. Returns
// where it was written.
export function writeWeeklyReview(now = Date.now(), days = 7): string {
  const path = reviewPath(now);
  writeAtomic(path, renderWeeklyReview(weeklyReview(now, days)));
  return path;
}

// What /week shows, wherever it's typed: the review written fresh, and where it's kept.
// "last": last week, Monday to Sunday. Anything else: the seven days up to now.
export function weekReport(arg = "", now = Date.now()): { path: string; text: string } {
  const path = writeWeeklyReview(arg.trim().toLowerCase() === "last" ? mondayOf(now) - 1 : now);
  return { path, text: readFileSync(path, "utf8") };
}

// ---------- Written by itself ----------
// The rule: once a week is over, its review is written the first time the camp looks, and it
// covers that week exactly (Monday 00:00 to Sunday midnight, your local time). "Looks" is the
// scheduler's check for due jobs, so it happens within a minute of midnight if mission control
// or the watcher is running, and otherwise the next time either starts, any day of the next week.
//
// What says it's been done is the file itself: a review of that week written after the week
// ended is final, and is left alone (one you've regenerated with /week last, too). One written
// before the week ended (/week, mid-week) is a look so far, and is replaced once. Nothing else
// is kept, so a restart, or the watcher starting afresh every minute, can't write it twice or
// forget it: each fresh start costs one look at one file, and after that, until next Monday,
// one comparison.
//
// A quiet week still gets its short "nothing ran" page, which is also what marks it done. A camp
// that has never run anything gets none: there's nothing to say yet. Only the week just gone is
// written: if the camp was off for longer, the weeks in between are skipped.
//
// It never throws and never asks a model. Returns the path it wrote, or null if there was nothing to do.
let settled: { cwd: string; from: number; until: number } | null = null; // nothing to do in this span
let warned = 0;                                                         // when it last said it couldn't write
const RETRY_MS = 3_600_000;

export function maybeWriteWeeklyReview(now = Date.now()): string | null {
  try {
    const cwd = process.cwd();
    if (settled && settled.cwd === cwd && now >= settled.from && now < settled.until) return null;
    const monday = mondayOf(now);
    const end = monday - 1; // the last millisecond of the week just gone
    const path = reviewPath(end);
    let final = false;
    try { final = statSync(path).mtimeMs >= end; } catch { /* not written yet */ }
    const written = !final && existsSync(QUEST_LOG_PATH) ? writeWeeklyReview(end) : null;
    settled = { cwd, from: monday, until: mondayAfter(monday) };
    return written;
  } catch (err) {
    // A full disk, a folder that can't be written: say so once, and leave it for an hour.
    settled = { cwd: process.cwd(), from: now, until: now + RETRY_MS };
    if (now - warned >= RETRY_MS || now < warned) {
      warned = now;
      console.error(`⚠️  The weekly review couldn't be written (${(err as Error)?.message ?? err}). It will be tried again in an hour.`);
    }
    return null;
  }
}

// For tests: forget what's been settled, as a new process would.
export function forgetWeeklyForTests() { settled = null; warned = 0; }
