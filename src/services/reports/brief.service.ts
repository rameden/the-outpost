// The morning brief: where your work stands, written down each weekday before you ask.
//
// It's put together from what the camp already has and one look outside: your pull requests in
// linked repositories (pulls.service.ts), the tickets your Jira and Linear filters pull in, and the camp's own
// record of conversations and runs. No model is called (unless you turn on AI news), so nothing in it is a guess: every line
// is something that's there to open. It says:
//
//   - Waiting on you: pull requests with open comments, failing checks or a conflict; ones
//     approved and ready to merge; runs that stopped or failed.
//   - In motion: pull requests waiting on someone else.
//   - Your tickets: the Jira and Linear tickets you're in the middle of, each with where it stands here (the
//     conversation working on it, its pull request), and how long it's been quiet if it has.
//   - Waiting on others: tickets of yours that someone else has now (in review, in QA, ready to
//     deploy: ticketstate.ts has the list), so they aren't counted as ones you're in the middle of.
//   - Today on your calendar (when Google Calendar is linked): today's events on the calendars
//     you picked for Home's week (gcal.service.ts). Like your notes, the events are shown on the page
//     only: an invitation's words are whoever sent it, and the inbox is readable by the crew, so
//     the inbox and the notification say how many there are, never what they are.
//   - Upcoming: tickets assigned to you that nothing has picked up yet, and the scheduled jobs
//     that will run by themselves.
//   - Your notes: the ones you changed most recently, to pick a thought back up.
//   - Since last time: what finished, what merged, and what it used.
//   - AI news (only if you turn it on): recent AI news, features, best practices and trends that
//     could help the outpost, with links. This is the one part that calls a model (briefnews.service.ts).
//
// Each line that has an obvious next step carries it (address the feedback, resume the run,
// start the ticket), so the entry page can offer it as one click. Starting any of them is still
// your click: the brief itself starts nothing.
//
// One is kept per day in camp/briefs/<day>.json. It's also put in the inbox and announced the
// way a scheduled job's report is (a notification, and your phone if you've set one up). Your
// notes are the exception: they're yours, so they're shown on the page and nowhere else. They
// aren't in the inbox or the notification, and no crew member can read camp/briefs/ (tools.tool.ts).

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { posix } from "node:path";
import { writeJsonAtomic } from "../../utils/atomic.js";
import { history } from "../projects/conversations.service.js";
import { emit } from "../run/events.service.js";
import { anyKeptFromPhone } from "../integrations/phone.service.js";
import type { TicketCard } from "../integrations/tracker.service.js";
import { connectedTrackers } from "../integrations/trackers.service.js";
import { loadJobs, type Job } from "../jobs/jobs.service.js";
import { loadNotes, type Note } from "../../stores/notes.store.js";
import { checkPulls, conversationOf, pullSays, pulls as knownPulls, readyToMerge, waitsOnYou, type Pulls } from "../projects/pulls.service.js";
import { recentQuests, spendOf } from "../../stores/questlog.store.js";
import { notify, toInbox } from "../jobs/scheduler.service.js";
import { drive, type Drive } from "../outposts/settings.service.js";
import { allTurns } from "../../stores/threads.store.js";
import { dayOf } from "../../utils/helpers.js";
import { gatherNews, type NewsItem } from "./briefnews.service.js";
import { pausedUntil } from "../../stores/limits.store.js";
import { SMALL_MODEL } from "../../providers/small.provider.js";
import { OUTPOST } from "../../config/outpost.js";
import { namesKey, quietFor, waitsOnOthers } from "../../shared/ticketstate.js";
import { calendarConnected, weekEvents, type WeekEvent } from "../integrations/gcal.service.js";
import { dateTime } from "../../shared/dates.js";
import { plural } from "../../utils/text.js";
import type { MemoryBrief } from "../memory/keeping.service.js";
import { campDir } from "../../config/paths.js";

export const BRIEFS_DIR = campDir("briefs");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UNFINISHED_DAYS = 7;
const MAX_NEXT = 8;
const MAX_TICKETS = 12;
const MAX_NOTES = 5;
const NOTE_CHARS = 200;
const KEEP = 60; // days of briefs kept
const NEWS_SEEN_DAYS = 14; // links in this many past briefs aren't reported again

// What one click on a line does. address: bring a pull request's feedback to the crew. resume:
// pick a stopped run back up. start: begin work on a ticket.
// A ticket to start names its tracker the way a conversation does: { jira } or { linear }.
export type BriefAct = { do: "address"; url: string } | { do: "resume"; run: string } | { do: "start"; jira: string } | { do: "start"; linear: string };
// A ticket the brief reads: Jira's, or (tracker: "linear") a Linear issue in the same shape.
export type BriefTicket = TicketCard & { tracker?: "linear" };
// changed: when a ticket last changed (Jira's updated), so how long it's been quiet can be said.
export type BriefLine = { kind: "pull" | "run" | "ticket" | "job"; title: string; says: string; url?: string; conversation?: string; act?: BriefAct; changed?: string };
// One of your notes, as the brief shows it: its title and how it starts.
export type BriefNote = { id: string; title: string; text: string; updated: string };
export type Brief = {
  day: string; written: string; since: string;
  needs: BriefLine[];     // waiting on you
  moving: BriefLine[];    // waiting on someone else
  tickets: BriefLine[];   // the tickets you're in the middle of, and where each stands here
  others: BriefLine[];    // your tickets someone else has now (review, QA, ready to deploy…)
  next: BriefLine[];      // upcoming: tickets nothing has picked up, and scheduled jobs
  yourNotes: BriefNote[]; // your latest notes (shown on the page only)
  calendar?: { events: WeekEvent[]; timeZone: string | null; more: boolean }; // today on your picked calendars (page only; left out when it isn't linked)
  done: { finished: { conversation: string; title: string; runs: number }[]; merged: { title: string; url: string }[]; requests: number; byMae: number; cost: number; guessed?: number }; // guessed: how much of the cost is on a model whose price wasn't known
  waiting: { memory: number; skills: number }; // proposals waiting for your say
  memory?: MemoryBrief;   // memory's upkeep: what changed on its own (undo on the page), what waits out its veto window, what asks
  news?: NewsItem[];      // AI news that could help the outpost (only when you've turned it on)
  notes: string[];        // what couldn't be read, and why
};

const fileOf = (day: string) => posix.join(BRIEFS_DIR, `${day}.json`);

// ---------- Kept briefs ----------
export function readBrief(day: string): Brief | null {
  if (!DAY.test(day) || !existsSync(fileOf(day))) return null;
  // (One written before tickets and notes were part of it reads as having none.)
  try { const b = JSON.parse(readFileSync(fileOf(day), "utf8")) as Brief; return b && Array.isArray(b.needs) ? { ...b, tickets: b.tickets ?? [], others: b.others ?? [], yourNotes: b.yourNotes ?? [] } : null; } catch { return null; }
}
// The days there's a brief for, newest first.
export function briefDays(limit = 14): string[] {
  if (!existsSync(BRIEFS_DIR)) return [];
  return readdirSync(BRIEFS_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort().reverse().slice(0, limit);
}

// ---------- Putting one together ----------
// tickets: what your Jira and Linear filters pull in (null: neither is linked). running: is that run going right now?
// jobs: the camp's scheduled jobs. yours: your own notes. notes: what couldn't be read.
export function gatherBrief(o: { now?: Date; pulls: Pulls; tickets: BriefTicket[] | null; running?: (expedition: string) => boolean; waiting?: { memory: number; skills: number }; memory?: MemoryBrief;
  jobs?: Job[]; yours?: Note[]; notes?: string[]; news?: NewsItem[] | null; calendar?: Brief["calendar"] | null }): Brief {
  const now = o.now ?? new Date();
  const day = dayOf(now);
  // "Since last time": since the brief before this one, or a day back when there isn't a recent one.
  const before = briefDays(2).filter((d) => d !== day).map(readBrief).find(Boolean);
  const floor = now.getTime() - 4 * 86_400_000;
  const since = before && new Date(before.written).getTime() > floor ? before.written : new Date(now.getTime() - 86_400_000).toISOString();

  const { conversations } = history();
  const turns = allTurns();
  const title = new Map(conversations.map((c) => [c.id, c.title]));
  const needs: BriefLine[] = [], moving: BriefLine[] = [];
  const open = o.pulls.pulls.filter((p) => p.state === "OPEN");
  for (const p of open) {
    const at = conversationOf(p, turns);
    const line: BriefLine = { kind: "pull", title: `#${p.number} ${p.title}`, says: pullSays(p), url: p.url, ...(at ? { conversation: at.thread } : {}) };
    if (waitsOnYou(p)) needs.push({ ...line, ...(p.mark ? { act: { do: "address", url: p.url } } : {}) });
    else if (readyToMerge(p)) needs.push(line);
    else moving.push(line);
  }
  const recent = now.getTime() - UNFINISHED_DAYS * 86_400_000;
  for (const c of conversations) {
    if (c.status === "done" || new Date(c.updated).getTime() < recent) continue;
    const last = c.expeditions[c.expeditions.length - 1];
    if (o.running?.(last)) continue;
    needs.push({ kind: "run", title: c.title, says: c.status === "running" ? "Cut off before it finished" : `Ended as ${c.status.replace(/_/g, " ")}`, conversation: c.id, act: { do: "resume", run: last } });
  }

  // Your tickets. One someone else has now (its status says review, QA, ready to deploy…) is
  // waiting on others. One you're in the middle of (Jira says so, a conversation here is working on
  // it, or an open pull request is named for it) is listed with where it stands. The rest are upcoming.
  const pullFor = (key: string) => open.find((p) => namesKey(`${p.branch} ${p.title}`, key));
  // A conversation working on it: one started from it, or else one whose title or first request
  // names its key (the latest of each: they're newest first).
  const firstAsk = new Map<string, string>();
  for (const t of turns) if (!firstAsk.has(t.thread)) firstAsk.set(t.thread, t.task);
  const talkFor = (t: BriefTicket) => conversations.find((c) => (t.tracker === "linear" ? c.linear : c.jira) === t.key)
    ?? conversations.find((c) => !c.jira && !c.linear && (namesKey(c.title, t.key) || namesKey(firstAsk.get(c.id), t.key)));
  const startOf = (t: BriefTicket): BriefAct => (t.tracker === "linear" ? { do: "start", linear: t.key } : { do: "start", jira: t.key });
  const tickets: BriefLine[] = [], others: BriefLine[] = [], next: BriefLine[] = [];
  for (const t of [...(o.tickets ?? [])].sort((a, b) => Number(b.group === "doing") - Number(a.group === "doing"))) {
    if (t.group === "done") continue;
    const pr = pullFor(t.key), talk = talkFor(t);
    const line = { kind: "ticket" as const, title: `${t.key} ${t.summary}`, url: t.url, ...(t.updated ? { changed: t.updated } : {}) };
    const status = [t.status, t.priority].filter(Boolean).join(" · ");
    if (waitsOnOthers(t.status)) {
      const here = pr ? `pull request #${pr.number} ${pullSays(pr)}` : talk ? "a conversation here worked on it" : "with someone else";
      others.push({ ...line, says: [status, here].filter(Boolean).join(" · "), ...(talk ? { conversation: talk.id } : {}) });
    } else if (pr || talk || t.group === "doing") {
      const here = pr ? `pull request #${pr.number} ${pullSays(pr)}` : talk ? "a conversation here is working on it" : "nothing here has picked it up";
      tickets.push({ ...line, says: [status, here].filter(Boolean).join(" · "), ...(talk ? { conversation: talk.id } : {}), ...(!pr && !talk ? { act: startOf(t) } : {}) });
    } else next.push({ ...line, says: status || "Not started", act: startOf(t) });
  }
  tickets.splice(MAX_TICKETS); others.splice(MAX_TICKETS); next.splice(MAX_NEXT);
  for (const j of o.jobs ?? []) if (j.enabled) next.push({ kind: "job", title: j.name, says: `Runs by itself, ${j.schedule}` });
  const first = (text: string) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > NOTE_CHARS ? `${t.slice(0, NOTE_CHARS - 1).trimEnd()}…` : t; };
  const yourNotes: BriefNote[] = (o.yours ?? []).slice(0, MAX_NOTES).map((n) => ({ id: n.id, title: n.title.trim() || first(n.text).slice(0, 60) || "Untitled", text: first(n.text), updated: n.updated }));

  const after = turns.filter((t) => t.time > since && !t.aside);
  const ended = after.filter((t) => t.status === "done");
  const byThread = new Map<string, number>();
  for (const t of ended) if (title.has(t.thread)) byThread.set(t.thread, (byThread.get(t.thread) ?? 0) + 1);
  const spent = spendOf(recentQuests(Number.MAX_SAFE_INTEGER).filter((q) => q.time > since));
  return {
    day, written: now.toISOString(), since, needs, moving, tickets, others, next, yourNotes,
    done: {
      finished: [...byThread].map(([conversation, runs]) => ({ conversation, title: title.get(conversation)!, runs })),
      merged: o.pulls.pulls.filter((p) => p.merged && p.merged > since).map((p) => ({ title: `#${p.number} ${p.title}`, url: p.url })),
      requests: after.length, byMae: after.filter((t) => t.by).length, cost: Math.round(spent.usd * 100) / 100, ...(spent.guessed > 0 ? { guessed: spent.guessed } : {}),
    },
    waiting: o.waiting ?? { memory: 0, skills: 0 },
    ...(o.memory && (o.memory.changed.length || o.memory.held.length) ? { memory: o.memory } : {}),
    ...(o.news ? { news: o.news } : {}),
    ...(o.calendar ? { calendar: o.calendar } : {}),
    notes: [...(o.notes ?? []), ...(o.pulls.error ? [`Your pull requests couldn't be read: ${o.pulls.error}`] : [])],
  };
}

// The brief in words: for the inbox, a notification, or to paste somewhere.
export function briefText(b: Brief): string {
  const quiet = (l: BriefLine) => { const q = l.kind === "ticket" ? quietFor(l.changed, false, new Date(b.written)) : null; return q ? ` · ${q}` : ""; };
  const list = (lines: BriefLine[]) => lines.map((l) => `- ${l.url ? `[${l.title}](${l.url})` : l.title}: ${l.says}${quiet(l)}`).join("\n");
  const parts: string[] = [];
  if (b.needs.length) parts.push(`**Waiting on you (${b.needs.length})**\n${list(b.needs)}`);
  if (b.moving.length) parts.push(`**In motion (${b.moving.length})**\n${list(b.moving)}`);
  if (b.calendar) parts.push(b.calendar.events.length ? `**Today on your calendar**\n${plural(b.calendar.events.length, "event")}${b.calendar.more ? " or more" : ""}: open ${OUTPOST.name} to see them.` : "**Today on your calendar**\nNothing.");
  if (b.tickets.length) parts.push(`**Your tickets (${b.tickets.length})**\n${list(b.tickets)}`);
  if (b.others?.length) parts.push(`**Waiting on others (${b.others.length})**\n${list(b.others)}`);
  if (b.next.length) parts.push(`**Upcoming (${b.next.length})**\n${list(b.next)}`);
  const d = b.done;
  const since = [
    d.finished.length ? `${plural(d.finished.length, "conversation")} had work finish` : "",
    d.merged.length ? `${plural(d.merged.length, "pull request")} merged` : "",
    d.requests ? `${plural(d.requests, "request")}${d.byMae ? ` (${d.byMae} started by ${OUTPOST.name})` : ""}` : "",
  ].filter(Boolean);
  if (since.length) parts.push(`**Since last time**\n${since.join(", ")}.`);
  const say = b.waiting.memory + b.waiting.skills;
  if (b.news?.length) parts.push(`**AI news for Outpost (${b.news.length})**\n${b.news.map((x) => `- [${x.title}](${x.url}): ${[x.says, x.why].filter(Boolean).join(" ")}`).join("\n")}`);
  if (b.memory) parts.push(memoryText(b.memory));
  if (say) parts.push(`${plural(say, "suggestion")} ${say === 1 ? "is" : "are"} waiting for your say.`);
  if (b.notes.length) parts.push(b.notes.map((x) => `_${x}_`).join("\n"));
  return parts.join("\n\n") || "Nothing is waiting on you, and nothing is in motion."; // (your notes aren't in it: this text leaves the page)
}
// The Memory section in words: what changed on its own (undo is on the Memory page), and what applies
// on its own once 24 hours have gone by since you were first shown it, unless you say no.
const BRIEF_MEMORY_MOST = 5;
const heldLine = (h: MemoryBrief["held"][number]) => `- ${h.name}: ${h.says}`;
// The held changes the text names: the ones you haven't been shown yet first, since nothing starts their day but being shown.
const heldNamed = (m: MemoryBrief) => [...m.held.filter((h) => !h.until), ...m.held.filter((h) => h.until)].slice(0, BRIEF_MEMORY_MOST);
export function memoryText(m: MemoryBrief): string {
  const out = ["**Memory**"];
  if (m.changed.length) out.push(`${plural(m.changed.length, "change")} made on ${m.changed.length === 1 ? "its" : "their"} own since yesterday (undo on the Memory page, for 7 days):`, ...m.changed.slice(0, BRIEF_MEMORY_MOST).map((c) => `- ${c.name}: ${c.says}`), ...(m.changed.length > BRIEF_MEMORY_MOST ? [`- and ${m.changed.length - BRIEF_MEMORY_MOST} more`] : []));
  if (m.held.length) out.push(`${plural(m.held.length, "change")} ${m.held.length === 1 ? "applies" : "apply"} on ${m.held.length === 1 ? "its" : "their"} own 24 hours after you're first shown ${m.held.length === 1 ? "it" : "them"}, unless you say no on the Memory page:`, ...heldNamed(m).map(heldLine), ...(m.held.length > BRIEF_MEMORY_MOST ? [`- and ${m.held.length - BRIEF_MEMORY_MOST} more`] : []));
  if (m.asks) out.push(`${plural(m.asks, "change")} to memory ${m.asks === 1 ? "waits" : "wait"} for you.`);
  return out.join("\n");
}
// A brief in a line, for a notification.
export function briefLine(b: Brief): string {
  return [b.needs.length ? `${plural(b.needs.length, "thing")} waiting on you` : "Nothing waiting on you", b.calendar?.events.length ? `${plural(b.calendar.events.length, "event")} today` : "", b.moving.length ? `${b.moving.length} in motion` : "", b.tickets.length ? `${plural(b.tickets.length, "ticket")} under way` : "", b.others?.length ? `${b.others.length} waiting on others` : "", b.next.length ? `${b.next.length} upcoming` : ""].filter(Boolean).join(", ") + ".";
}

// ---------- Writing today's ----------
// What your Jira and Linear filters pull in, together; one that can't be read is said in the notes
// and the other still comes. null when neither is linked.
async function bothTrackers(notes: string[]): Promise<BriefTicket[] | null> {
  const linked = connectedTrackers();
  // (A Jira ticket carries no tracker: a brief kept before Linear came has none on its tickets either.)
  const read = await Promise.all(linked.map((t) => t.pulled().then(
    (p) => p.tickets.map((x): BriefTicket => (t.id === "linear" ? { ...x, tracker: t.id } : x)),
    (e: any) => { notes.push(`${t.name} couldn't be read: ${String(e?.message ?? e).slice(0, 200)}`); return [] as BriefTicket[]; })));
  return linked.length ? read.flat() : null;
}
// Read what's outside (GitHub, Jira, Linear), put the brief together, keep it. announce: also put it in
// the inbox and send a notification (the morning one does; one you ask for from the page doesn't).
let writing: Promise<Brief> | null = null;
export function writeBrief(o: { now?: Date; running?: (expedition: string) => boolean; waiting?: { memory: number; skills: number }; memory?: MemoryBrief; announce?: boolean;
  read?: { pulls?: () => Promise<Pulls>; tickets?: () => Promise<BriefTicket[] | null>; jobs?: () => Job[]; notes?: () => Note[]; news?: (since: string, seen: string[]) => Promise<NewsItem[]>; calendar?: (from: Date) => Promise<Brief["calendar"] | null> };
  d?: Drive } = {}): Promise<Brief> {
  return (writing ??= (async () => {
    const notes: string[] = [];
    const pulls = await (o.read?.pulls ?? (() => checkPulls()))().catch(() => knownPulls());
    const tickets = await (o.read?.tickets ?? (() => bothTrackers(notes)))()
      .catch((e: any) => { notes.push(`Your tickets couldn't be read: ${String(e?.message ?? e).slice(0, 200)}`); return null; });
    const news = await briefNews(o.now ?? new Date(), o.d ?? drive(), o.read?.news, notes);
    const calendar = await (o.read?.calendar ?? todaysEvents)(new Date(new Date(o.now ?? Date.now()).setHours(0, 0, 0, 0)))
      .catch((e: any) => { notes.push(`Your calendar couldn't be read: ${String(e?.message ?? e).slice(0, 200)}`); return null; });
    const b = gatherBrief({ now: o.now, pulls, tickets, running: o.running, waiting: o.waiting, memory: o.memory, notes, jobs: (o.read?.jobs ?? loadJobs)(), yours: (o.read?.notes ?? loadNotes)(), news, calendar });
    mkdirSync(BRIEFS_DIR, { recursive: true });
    writeJsonAtomic(fileOf(b.day), b);
    for (const old of briefDays(1000).slice(KEEP)) rmSync(fileOf(old), { force: true });
    emit({ type: "changed", what: "inbox" });
    if (o.announce) {
      toInbox(`${dateTime(o.now ?? new Date())} · morning-brief`, briefText(b));
      notify(`${OUTPOST.name}: morning brief`, briefLine(b));
      // The brief draws on every project (pull requests, tickets, conversations, jobs) and its
      // lines don't say which: while any project is marked confidential, a notification that
      // leaves the outpost carries the counts and not the lines.
      emit({ type: "job", name: "morning-brief", outcome: "reported", text: `${briefLine(b)}\n\n${briefText(b)}`,
        away: anyKeptFromPhone() ? `${briefLine(b)}\n\nA project here is marked confidential, so the brief itself stays in ${OUTPOST.name}.` : true,
        ...(b.memory?.held.length ? { held: heldNamed(b.memory).map((h) => ({ id: h.id, line: heldLine(h) })) } : {}) });
    }
    return b;
  })().finally(() => { writing = null; }));
}

// Today's events on the calendars Home's week shows (null: Google Calendar isn't linked).
async function todaysEvents(from: Date): Promise<Brief["calendar"] | null> {
  if (!calendarConnected()) return null;
  const { events, timeZone, more } = await weekEvents({ from: from.toISOString(), days: 1 });
  return { events, timeZone, more };
}

// The day's AI news, when you've turned it on (null: it's off, or couldn't be had). A brief
// written again the same day keeps the news it already found, rather than searching again; one that
// found none looks again.
async function briefNews(now: Date, d: Drive, read: ((since: string, seen: string[]) => Promise<NewsItem[]>) | undefined, notes: string[]): Promise<NewsItem[] | null> {
  if (!d.briefNews) return null;
  const today = readBrief(dayOf(now));
  if (today?.news?.length) return today.news;
  if (!read && pausedUntil(now.getTime(), SMALL_MODEL)) { notes.push("AI news was skipped: your plan's usage limit is used up for now."); return null; }
  const past = briefDays(NEWS_SEEN_DAYS).map(readBrief).filter((b): b is Brief => !!b);
  const seen = past.flatMap((b) => (b.news ?? []).map((x) => x.url));
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  try { return await (read ?? ((s, u) => gatherNews({ since: s, seen: u })))(since, seen); }
  catch (e: any) { notes.push(`AI news couldn't be gathered: ${String(e?.message ?? e).slice(0, 200)}`); return null; }
}

// Is this morning's brief due? On a weekday, once the time you set has passed, if today's isn't written yet.
export function briefDue(now = new Date(), d: Drive = drive()): boolean {
  if (!d.brief || now.getDay() === 0 || now.getDay() === 6) return false;
  const [h, m] = d.briefAt.split(":").map(Number);
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m && !readBrief(dayOf(now));
}
