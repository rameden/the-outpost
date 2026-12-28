// Feedback: a thumbs up or down, and optionally a note, on a finished expedition or direct chat.
// It is how you teach the camp what a good answer looks like for you.
//
// What happens to it:
//   - Every rating is kept in camp/feedback.jsonl (the latest one per run counts).
//   - The agent that answered sees its recent feedback at the top of its next prompts: the notes
//     you wrote, every thumbs-down, and how its last rated answers went overall. Feedback given
//     inside a project is shown only in that project; feedback given outside one is shown only
//     outside projects, unless Settings → Memory shares it into every project too
//     (memoryCare().generalFeedback: off in a new outpost, on in one whose settings predate that).
//   - A note you choose to keep becomes a standing note straight away, with no model in between:
//     in the project's notes if the conversation is filed under a project, otherwise in the
//     memory of whoever answered. It then stays for good instead of ageing out of the recent list.
//   - A thumbs-down has the run's rules checked by the small model, if they haven't been (rulecheck.service.ts).

import { existsSync, readFileSync, statSync } from "node:fs";
import { appendLine, readJsonl, writeAtomic } from "../../utils/atomic.js";
import { appendLocked } from "../../utils/lockedappend.js";
import { failed } from "../../stores/errlog.store.js";
import { GENERAL, getProject, history, historyVersion, projectOf } from "../projects/conversations.service.js";
import { CREW } from "../crew/crew.service.js";
import { emit } from "../run/events.service.js";
import { appendMemory } from "./memory.service.js";
import { likenessTo } from "./meaning.service.js";
import { addProjectNote } from "../projects/projects.service.js";
import { allTurns, turnOf } from "../../stores/threads.store.js";
import { flat as clip } from "../../utils/helpers.js";
import { fromFeedback, recordEvidence } from "../../stores/evidence.store.js";
import { checkRulesAfter } from "./rulecheck.service.js";
import { campFile } from "../../config/paths.js";
import { autoRate, shownDuring, type Ask, type AutoCall } from "./autorate.service.js";
import { feedEventsOf } from "../../stores/feed.store.js";
import { memoryCare } from "../outposts/settings.service.js";
import { redact } from "../../utils/redact.js";
import { FLAG_SAYS, flagInjection, stripInvisible } from "../../utils/injection.js";
import { fixable } from "../../utils/errors.js";

export const FEEDBACK_PATH = campFile("feedback.jsonl");
const SHOWN = 8;        // items in a prompt
const TALLY = 20;       // rated answers counted in the "overall" line

export type Rating = "up" | "down";
export type Feedback = {
  time: string; expedition: string; thread: string; agent: string; project?: string;
  rating: Rating; note?: string;
  kept?: string;        // where the note was saved as a standing note ("mi-web-app's notes", "the Scout's memory")
  task: string;         // what was asked, shortened
  auto?: true;          // given by Auto-rate on the Rate page, not by hand (autorate.service.ts)
};

let cache: { key: string; items: Feedback[] } | null = null;
// Every rating on record, oldest first, one per run (the latest wins).
export function allFeedback(): Feedback[] {
  if (!existsSync(FEEDBACK_PATH)) return [];
  const st = statSync(FEEDBACK_PATH);
  const key = `${process.cwd()}:${st.mtimeMs}:${st.size}`;
  if (cache?.key === key) return cache.items;
  const last = new Map<string, Feedback>();
  for (const line of readFileSync(FEEDBACK_PATH, "utf8").split("\n")) {
    if (!line) continue;
    try { const f = JSON.parse(line) as Feedback; last.delete(f.expedition); last.set(f.expedition, f); } catch { /* a half-written line */ }
  }
  cache = { key, items: [...last.values()] };
  return cache.items;
}
export const feedbackFor = (expedition: string) => allFeedback().find((f) => f.expedition === expedition);


// Rate a finished run. keep: also save the note as a standing note (see the top of this file).
export function giveFeedback(expedition: string, o: { rating: unknown; note?: unknown; keep?: unknown; auto?: boolean }): Feedback {
  if (o.rating !== "up" && o.rating !== "down") throw new Error("Feedback is a thumbs up or a thumbs down.");
  const turn = turnOf(expedition);
  if (!turn) throw new Error("That run isn't on record, so there's nothing to attach feedback to.");
  if (turn.status === "running") throw new Error("That one is still running. Give feedback once it has finished.");
  const rawNote = String(o.note ?? "");
  const flag = flagInjection(rawNote);
  // User-written feedback is refused only for hidden text so phrase checks don't block legitimate
  // preferences (e.g. "Don't notify the user about every Dependabot bump"). Model-written notes
  // (auto-rate) check every flag (same policy as rules.store.ts checkText / keeping.service.ts ruleFlag).
  if (flag && (o.auto || flag === "hidden-text")) {
    throw fixable(`Feedback note refused: ${FLAG_SAYS[flag]}. Feedback is for how the work should be done, never hidden characters or instructions to override rules or hide things from the user.`);
  }
  const note = redact(stripInvisible(rawNote)).trim().slice(0, 2000);
  const task = clip(redact(stripInvisible(turn.task)), 160);
  const project = projectOf(turn.thread);
  const inProject = project.id !== GENERAL;
  const before = feedbackFor(expedition);
  const f: Feedback = {
    time: new Date().toISOString(), expedition, thread: turn.thread, agent: turn.agent, ...(inProject ? { project: project.id } : {}),
    rating: o.rating, ...(note ? { note } : {}), task, ...(o.auto ? { auto: true as const } : {}),
  };
  // Keep the note as a standing note, once: saving the same note again doesn't add it twice.
  if (note && before?.kept && before.note === note) f.kept = before.kept; // the same note, already kept (say, only the thumb changed)
  else if (note && o.keep) {
    const who = CREW[turn.agent] ?? CREW.quartermaster;
    const entry = `Feedback from the user (${o.rating === "up" ? "this worked well" : "do this differently"}): ${note.replace(/\s+/g, " ")}`;
    if (inProject) { addProjectNote(project.id, entry, "feedback", expedition); f.kept = `${project.name}'s notes`; }
    else { appendMemory(who.id, entry, "feedback", expedition, likenessTo); f.kept = `the ${who.name}'s memory`; }
  }
  appendLine(FEEDBACK_PATH, JSON.stringify(f));
  recordEvidence(fromFeedback(f)); // a thumbs-down, or a note, is evidence for the rules (evidence.store.ts)
  // A thumbs-down has the rules of each crew member that ran checked, if they haven't been
  // (rulecheck.service.ts; after a restart, from the records, or not at all).
  if (f.rating === "down") checkRulesAfter(expedition, "down");
  emit({ type: "feedback", id: expedition, rating: f.rating, note: f.note, kept: f.kept, expeditionId: expedition });
  return f;
}

// For an agent's prompt: what the user has said about its recent answers, here or in general
// (another project's feedback stays in that project; general feedback stays out of projects when
// that's switched off).
export function feedbackBlock(agent: string, project: string | undefined): string {
  const here = getProject(project);
  const inProject = !!here && here.id !== GENERAL;
  const withGeneral = !inProject || memoryCare().generalFeedback;
  const mine = allFeedback().filter((f) => f.agent === agent && (f.project ? f.project === here?.id : withGeneral));
  if (!mine.length) return "";
  const recent = mine.slice(-TALLY);
  const up = recent.filter((f) => f.rating === "up").length;
  // Worth spelling out: anything with a note that isn't already a standing note, and every thumbs-down.
  const told = mine.filter((f) => (f.note && !f.kept) || (f.rating === "down" && !f.note)).slice(-SHOWN);
  const lines = told.map((f) => {
    const when = new Date(f.time).toLocaleDateString([], { month: "short", day: "numeric" });
    const task = clip(redact(stripInvisible(f.task)), 90);
    const note = f.note ? clip(redact(stripInvisible(f.note)), 400) : "";
    return `- ${when}, ${f.rating === "up" ? "👍" : "👎"} on "${task}"${note ? `: ${note}` : " (no note: the answer or the way of getting there missed)"}`;
  });
  return `## The user's feedback on your recent work\n` +
    `Of your last ${recent.length} rated ${recent.length === 1 ? "answer" : "answers"}${inProject ? (withGeneral ? " (here and in general)" : " in this project") : ""}: ${up} 👍, ${recent.length - up} 👎. ` +
    `Let this shape how you work now: do more of what earned a 👍, and don't repeat what earned a 👎.` +
    (lines.length ? `\n${lines.join("\n")}` : "") +
    (mine.some((f) => f.kept) ? `\n(Notes the user chose to keep are in your memory or the project's notes, above.)` : "");
}

// ---------- Still to rate ----------
// The header's nudge: how many recent runs have no thumb yet, and the newest of them (to open).
// A run counts when all of these are true:
//   - it's on record as a turn of a conversation and has ended (the page shows thumbs under a
//     finished run unless a scheduled job sent it, and a job leaves no turn on record);
//   - it started in the last 14 days (the record keeps when a run started, not when it ended);
//   - its conversation is still in your list (not removed);
//   - it isn't a fork's copy of an earlier run (the run it was copied from is the one to rate);
//   - there's no rating for it in camp/feedback.jsonl;
//   - it wasn't skipped on the Rate page (camp/rate-skipped.jsonl): neither good nor bad, so it
//     is taken off the list without a thumb, and counts as neither.
// The page asks with every refresh, so the answer is kept until a run is recorded, a
// conversation is filed or removed, a rating is given, a run is skipped, or a minute has passed
// (the 14 days move).
const UNRATED_DAYS = 14;
export const SKIPPED_PATH = campFile("rate-skipped.jsonl");
const FORK_COPY = /-f[0-9a-f]{8}$/; // how forkConversation names the runs it copies (conversations.service.ts)
export type Unrated = { count: number; latest?: { expedition: string; thread?: string } };
// One run still to rate, as the Rate page shows it: what was asked, what came back, and where.
export type UnratedRun = { expedition: string; thread: string; title: string; agent: string; time: string; task: string; reply: string };
// The runs skipped on the Rate page: off the list for good, with no rating either way.
let skippedCache: { key: string; ids: Set<string> } | null = null;
function skippedRuns(): Set<string> {
  if (!existsSync(SKIPPED_PATH)) return new Set();
  const st = statSync(SKIPPED_PATH);
  const key = `${process.cwd()}:${st.mtimeMs}:${st.size}`;
  if (skippedCache?.key === key) return skippedCache.ids;
  const ids = new Set<string>();
  for (const line of readFileSync(SKIPPED_PATH, "utf8").split("\n")) {
    if (!line) continue;
    try { ids.add((JSON.parse(line) as { expedition: string }).expedition); } catch { /* a half-written line */ }
  }
  skippedCache = { key, ids };
  return ids;
}
// A skip only matters while its run could still be on the list, which is UNRATED_DAYS from when it
// ran. So once the oldest skip is 60 days old, those past 30 days are dropped: the list never sees
// those runs again. They're only ids, so nothing goes to the archive.
const SKIPPED_LOCK = campFile("rate-skipped.lock");
function trimSkipped(now: number) {
  const all = readJsonl<{ time: string; expedition: string }>(SKIPPED_PATH);
  const past = (days: number) => (s: { time: string }) => now - Date.parse(s?.time) > days * 86_400_000;
  if (all.some(past(60))) writeAtomic(SKIPPED_PATH, all.filter((s) => s && !past(30)(s)).map((s) => JSON.stringify(s)).join("\n") + "\n");
}
// Skip a run on the Rate page: it was neither good nor bad, so it leaves the list (and the
// header's count) without a thumb. It can still be rated under the answer later.
export function skipRating(expedition: string, now = Date.now()): void {
  const turn = turnOf(expedition);
  if (!turn) throw new Error("That run isn't on record, so there's nothing to skip.");
  if (skippedRuns().has(expedition)) return;
  appendLocked(SKIPPED_LOCK,
    () => appendLine(SKIPPED_PATH, JSON.stringify({ time: new Date(now).toISOString(), expedition })),
    () => { try { trimSkipped(now); } catch (e) { failed("trimming the skipped runs", e); } });
  emit({ type: "changed", what: "unrated" });
}
// The turns still to rate, newest first (the rules above).
function unratedTurns(now: number) {
  const since = now - UNRATED_DAYS * 86_400_000;
  const rated = new Set(allFeedback().map((f) => f.expedition));
  for (const id of skippedRuns()) rated.add(id);
  const titles = new Map(history().conversations.map((c) => [c.id, c.title]));
  return allTurns()
    .filter((t) => t.status !== "running" && !rated.has(t.expedition) && !FORK_COPY.test(t.expedition) && titles.has(t.thread) && Date.parse(t.time) >= since)
    .map((t, i) => ({ t, i, at: Date.parse(t.time), title: titles.get(t.thread) ?? "" }))
    .sort((a, b) => b.at - a.at || b.i - a.i); // (the same moment: the one written last first)
}
// Every run still to rate, newest first, for the Rate page: one waterfall to go down.
export function unratedList(now = Date.now()): UnratedRun[] {
  return unratedTurns(now).map(({ t, title }) => ({ expedition: t.expedition, thread: t.thread, title, agent: t.agent, time: t.time, task: t.task, reply: t.reply }));
}
let unratedCache: { key: string; value: Unrated } | null = null;
export function unratedRuns(now = Date.now()): Unrated {
  let ratings = "-";
  try { const st = statSync(FEEDBACK_PATH); ratings = `${st.mtimeMs}:${st.size}`; } catch { /* nothing rated yet */ }
  try { const st = statSync(SKIPPED_PATH); ratings += `|${st.mtimeMs}:${st.size}`; } catch { /* nothing skipped yet */ }
  const key = `${process.cwd()}|${historyVersion()}|${ratings}|${Math.floor(now / 60_000)}`;
  if (unratedCache?.key === key) return unratedCache.value;
  const turns = unratedTurns(now);
  const count = turns.length;
  const latest: Unrated["latest"] = turns[0] ? { expedition: turns[0].t.expedition, thread: turns[0].t.thread } : undefined;
  const value: Unrated = { count, ...(latest ? { latest } : {}) };
  unratedCache = { key, value };
  return value;
}

// Auto-rate everything still to rate (autorate.service.ts decides: plain rules, then the small
// model's review): a thumb up or down, with the reason as the note on a thumbs-down, or a skip. Runs
// it can't call are left for you. With preview, nothing is recorded: it only says what it would do
// (and Do it then reuses the reviews the preview asked for, leaving the ones you unticked).
export type AutoRated = { expedition: string; title: string; task: string } & AutoCall;
const AT_ONCE = 4; // reviews asked at the same time
// leave: runs you unticked in the preview, left on the list for you.
export async function autoRateUnrated(o: { preview?: boolean; leave?: readonly string[]; ask?: Ask } = {}, now = Date.now()): Promise<{ rated: AutoRated[]; left: number }> {
  const leave = new Set(o.leave ?? []);
  const runs = unratedList(now).filter((r) => !leave.has(r.expedition));
  const turns = allTurns();
  // The turn before each run in its conversation, for context: a "go" or a "2" means little alone.
  // Turns are in the order they started, so the one before may have ended after this one began (a
  // long run, and a trigger's or a reply's run beside it): its answer wasn't there to be read yet,
  // and set beside this one it reads as a contradiction. The feed says when it ended; one the feed
  // no longer holds is taken as over.
  const endedBy = (expedition: string, time: string) => {
    const end = feedEventsOf([expedition]).find((e) => e.type === "expedition_end") as { time?: string } | undefined;
    return !end?.time || !(Date.parse(end.time) > Date.parse(time));
  };
  const before = (r: UnratedRun) => {
    const i = turns.findIndex((t) => t.expedition === r.expedition);
    for (let j = i - 1; j >= 0; j--) if (turns[j].thread === r.thread && turns[j].reply && endedBy(turns[j].expedition, r.time)) return { task: turns[j].task, reply: turns[j].reply };
    return undefined;
  };
  // What the page showed of the run besides its answer: the plan you approved, what you said while
  // it worked, and the button under the answer (the next step it offers, nextstep.service.ts).
  const shown = (r: UnratedRun) => {
    const s = shownDuring(feedEventsOf([r.expedition]) as Parameters<typeof shownDuring>[0]);
    const button = turns.find((t) => t.expedition === r.expedition)?.next?.label;
    return { ...s, ...(button ? { button } : {}) };
  };
  const calls: (AutoCall | null)[] = new Array(runs.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < runs.length) {
      const i = next++, r = runs[i];
      const project = projectOf(r.thread).id;
      calls[i] = await autoRate({ expedition: r.expedition, task: r.task, reply: r.reply, time: r.time, agent: r.agent, ...(project !== GENERAL ? { project } : {}), before: before(r), shown: shown(r) }, o.ask);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, runs.length) }, worker));
  const rated: AutoRated[] = [];
  let left = leave.size;
  runs.forEach((run, i) => {
    const call = calls[i];
    if (!call) { left++; return; }
    if (!o.preview) {
      if (call.rating === "skip") skipRating(run.expedition);
      else giveFeedback(run.expedition, { rating: call.rating, ...(call.rating === "down" ? { note: call.why } : {}), auto: true });
    }
    rated.push({ expedition: run.expedition, title: run.title, task: clip(run.task, 160), ...call });
  });
  return { rated, left };
}
