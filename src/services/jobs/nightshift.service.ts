// The night shift: a few safe chores done while the camp is idle overnight, and a short report
// for the morning.
//
// It's off unless you turn it on (Activity → Unasked). When it's on, once a night,
// inside the hours you set and only after the camp has sat idle for half an hour, it does five
// things:
//
//   - memory tidies: for up to three memories that are past 60% of what a prompt loads and have no
//     tidy already waiting, the smallest model drafts a merged version (keeping.service.ts). A draft waits
//     in the same queue as every other proposal: nothing in memory changes until you approve it;
//   - the rule engine (rules.service.ts): what keeps coming up in the notes and the evidence log is
//     drafted as a rule, merged notes, or a note a rule already says dropped, up to five proposals,
//     the strongest first. Each goes through the automation levels (levels.service.ts): a lossless merge
//     or drop of notes is made on its own and can be undone for 7 days, a rule add on strong evidence
//     waits out a 24-hour veto, and the rest ask. Then, with what's left, it looks over the rules in
//     force (ruleopt.service.ts): merges, tightens, moves and retires, at their own levels. Before all of
//     that, retired rules nobody used again in their week in the archive are cleared to a tombstone;
//   - the note archive (notearchive.service.ts): after the rule engine, notes nobody has used in their
//     place's age limit (45 days for a crew member's note or a line about you, 90 for a project's) move
//     to the archive beside their notes, where recall still finds them. Each is a level-1 change you
//     can undo for 7 days, counted in the 20 automatic changes a day; one that names a path that's
//     gone says so, and goes first. No model is called. What was archived is the night's list of
//     old lines (stale);
//   - housekeeping: the report only (housekeeping.service.ts), never the clean. What could be cleared, and
//     how much room it would give back, is written down;
//   - checklists: a note you've set to start each day unchecked has its boxes unticked
//     (notes.store.ts). The note's words stay as they are.
//
// That's all of it. Besides the checklists you asked it to reset and what the levels let change on its
// own (each undoable for 7 days), the night shift never applies, deletes or changes anything: everything
// else it leaves behind is a proposal or a line in its own record (camp/night/<day>.json). It makes at
// most eight model calls a night (three for tidies, five for the rule engine), and none while your
// plan's usage limit is used up. Each chore
// stands alone: one that fails is noted in plain words and the others still run.
//
// "Idle" is: nothing running or queued, and you haven't asked for anything in the last half hour.
// When you last asked is kept in camp/night/asked.json, so a restart doesn't forget it.
//
// The record is written as the shift starts and again after each chore, so a shift cut off part-way
// (a restart, the outpost going down) carries on from the next chore when it's started again that
// night: what's done isn't done twice. A night is started at most NIGHT_TRIES times: one whose record
// can't be written fails before its first chore, and after its last try it waits for the next night.
//
// Next morning Today shows a "While you were away" card built from the nights you haven't seen
// yet (nightPage). A night that found nothing new shows no card.
//
// A night whose hours came and went with the shift switched on and no shift started gets a record
// too, saying it didn't run and why (watchNight): the outpost wasn't up, it was never idle, the
// plan's limit was used up. The card and the Settings row say so, once for a run of such nights.

import { failed } from "../../stores/errlog.store.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { posix } from "node:path";
import { archiveDue } from "../memory/notearchive.service.js";
import { readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import { date as shownDate } from "../../shared/dates.js";
import { dayOf } from "../../utils/helpers.js";
import { plural } from "../../utils/text.js";
import { errorLine } from "../../utils/errors.js";
import { emit } from "../run/events.service.js";
import { findings, size, type Finding, type Step } from "../outposts/housekeeping.service.js";
import { memoryOverview, nameOf, proposals, proposeTidy } from "../memory/keeping.service.js";
import { pausedUntil } from "../../stores/limits.store.js";
import { norm } from "../../stores/memlog.store.js";
import { drive, type Drive } from "../outposts/settings.service.js";
import { askSmall, smallHeldUntil } from "../../providers/small.provider.js";
import { uncheckNightly } from "../../stores/notes.store.js";
import { ENGINE_CALLS, NIGHT_MOST } from "../memory/rules.service.js";
import { runRuleEngine, type RuleEngineOptions } from "../memory/ruleopt.service.js";
import { campDir } from "../../config/paths.js";

export const NIGHT_DIR = campDir("night");
const ASKED = posix.join(NIGHT_DIR, "asked.json");
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const IDLE_FOR = 30 * 60_000;   // this long with nothing asked, running or queued is "idle"
export const MAX_CALLS = 8;            // model calls in one night, whatever there is to do
const TIDY_CALLS = MAX_CALLS - ENGINE_CALLS; // of those, the tidies' (the rest are the rule engine's)
const MAX_TIDIES = 3;                  // memories a night drafts a tidy for
const TIDY_AT = 0.6;                   // of what a prompt loads: past this, a memory is worth a draft overnight
const LOOK_BACK = 30;                  // nights read back for what's already been listed or tried
export const NIGHT_TRIES = 3;          // times one night is started, cut off or failed, before it waits for the next

// A note the night moved to the archive (reason "unused", or "missing-path" when it also names a path
// that's gone). Records from before the archive listed old lines without moving them ("old").
export type StaleLine = { where: string; text: string; date: string; reason?: "old" | "missing-path" | "unused" };
export type HouseLine = { step: Step; title: string; count: number; bytes: number };
// tidied: the memories a tidy was drafted for (their place, like "agent:scout"). stale: old lines
// archived tonight. housekeeping: what the report found (null if it couldn't be made).
// notes: what couldn't be done, in plain words. calls: model calls made. tried: each memory a tidy
// was attempted for and its size then, so the same text isn't sent again night after night.
// seen: when you dismissed the morning card. unchecked: the notes whose checklists were reset (their ids).
// steps: the chores done so far and tries: how often this night was started (finished is "" until it's done).
// rules: what the rule engine put to you (proposal ids, how many of each outcome, and how many at each
// automation level: 1 made on its own, 2 held for your veto, 3 asking), when it put anything; shaped:
// of those, changes to rules in force (optimize and retire); expired: retired rules cleared from the archive.
// missed: the shift never started that night, and what held it (watchNight): its one note says so in words.
export type NightRecord = { day: string; started: string; finished: string; tidied: string[]; stale: StaleLine[]; housekeeping: HouseLine[] | null; notes: string[];
  calls: number; tried?: Record<string, number>; seen?: string; unchecked?: string[]; steps?: NightStep[]; tries?: number; missed?: NightHeld | "down";
  rules?: { ids: string[]; rule: number; merge: number; drop: number; levels?: Record<1 | 2 | 3, number>; shaped?: number; expired?: number } };

export type NightStep = "tidies" | "rules" | "archive" | "housekeeping" | "checklists";
const STEPS: NightStep[] = ["tidies", "rules", "archive", "housekeeping", "checklists"];

const fileOf = (day: string) => posix.join(NIGHT_DIR, `${day}.json`);

// ---------- When you last asked for something ----------
let asked: { at: number; cwd: string } | null = null;
export function lastAsked(): number {
  if (!asked || asked.cwd !== process.cwd()) {
    let at = 0;
    try { at = Number(JSON.parse(readFileSync(ASKED, "utf8")).at) || 0; } catch { /* never, as far as the record goes */ }
    asked = { at, cwd: process.cwd() };
  }
  return asked.at;
}
// Called where a request of yours comes in. Never throws: a request mustn't fail over a timestamp.
export function noteAsked(now = Date.now()) {
  asked = { at: now, cwd: process.cwd() };
  try { mkdirSync(NIGHT_DIR, { recursive: true }); writeJsonAtomic(ASKED, { at: now }); } catch { /* it's still held in memory */ }
}

// ---------- When it's due ----------
const minutes = (clock: string) => { const [h, m] = clock.split(":").map(Number); return h * 60 + m; };
const hours = (d: Drive) => ({ on: d.night === true, from: d.nightFrom ?? "01:00", to: d.nightTo ?? "05:00" });
// Inside the night's hours? They may cross midnight (23:00 to 05:00). The same time twice is no hours at all.
// On the day the clocks go forward, hours that begin in the skipped hour (02:00 to 03:00, say) never
// come round by the clock: they begin when the clock jumps instead and last as long as they would have.
export function inWindow(now: Date, from: string, to: string): boolean {
  const at = now.getHours() * 60 + now.getMinutes(), f = minutes(from), t = minutes(to);
  if (f < t ? at >= f && at < t : f > t ? at >= f || at < t : false) return true;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.floor(f / 60), f % 60);
  if (f === t || start.getHours() * 60 + start.getMinutes() === f) return false; // the hours began as they should
  const length = ((t - f + 1440) % 1440) * 60_000;
  return now >= start && now.getTime() < start.getTime() + length;
}
// The day a night is filed under: the day its hours began. So 02:00 on the 14th, in hours that
// run 23:00 to 05:00, is still the night of the 13th. Outside the hours it's simply today.
export function nightOf(now: Date, from: string, to: string): string {
  const early = minutes(from) > minutes(to) && now.getHours() * 60 + now.getMinutes() < minutes(to);
  return dayOf(early ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1) : now);
}

// Is tonight's shift due? Switched on, inside its hours, the camp idle, your usage limit not used
// up, and not already done for this night. busy: something is running or queued (the server knows).
// Everything it reads can be handed in, which is how the tests ask it about any moment.
export function nightDue(now = new Date(), o: { drive?: Drive; busy?: boolean; asked?: number; paused?: number | null; ran?: (day: string) => boolean } = {}): boolean {
  return nightHeld(now, o) === null;
}
// What keeps tonight's shift from starting now, or null when it's due. off, outside (its hours) and
// done aren't a shift held back; the rest are, and are what a night that never started is put down to.
// (paused: everything is paused, camp/PAUSE, which whoever calls this knows: ticks.service.ts.)
export type NightHeld = "busy" | "asked" | "limit" | "paused" | "failed";
export function nightHeld(now = new Date(), o: { drive?: Drive; busy?: boolean; asked?: number; paused?: number | null; ran?: (day: string) => boolean } = {}): NightHeld | "off" | "outside" | "done" | null {
  const h = hours(o.drive ?? drive());
  if (!h.on) return "off";
  if (!inWindow(now, h.from, h.to)) return "outside";
  if ((o.ran ?? nightDone)(nightOf(now, h.from, h.to))) return "done";
  if (o.busy) return "busy";
  if (now.getTime() - (o.asked ?? lastAsked()) < IDLE_FOR) return "asked";
  if (o.paused === undefined ? pausedUntil(now.getTime()) : o.paused) return "limit";
  return null;
}

// Done for the night: finished, or started NIGHT_TRIES times. A try whose record couldn't be written
// is counted here in memory (failedTries), since nothing on disk can say so.
const failedTries = new Map<string, number>();
export function nightDone(day: string): boolean {
  const r = readRecord(day);
  // (A night written up as never started isn't a night that was done: if its hours come round again, it runs.)
  return (!!r?.finished && !r.missed) || Math.max(r?.tries ?? 0, failedTries.get(day) ?? 0) >= NIGHT_TRIES;
}
// What a failed shift says, for the page: whether it tries again, and how often it has.
export function nightFailure(e: unknown, now = new Date()): { text: string; last: boolean } {
  const h = hours(drive()), day = nightOf(now, h.from, h.to);
  const tries = Math.max(readRecord(day)?.tries ?? 0, failedTries.get(day) ?? 0);
  const last = nightDone(day);
  return { last, text: `The night shift couldn't finish: ${errorLine(e)}. ${last
    ? `That was ${tries === 1 ? "its one try" : `try ${tries} of ${NIGHT_TRIES}`}, so it waits for the next night.`
    : `It tries again when the camp is next idle (${tries} of ${NIGHT_TRIES} tries so far).`}` };
}

// ---------- The record ----------
// As it is on disk, a night still under way included.
function readRecord(day: string): NightRecord | null {
  if (!DAY.test(day) || !existsSync(fileOf(day))) return null;
  try {
    const r = JSON.parse(readFileSync(fileOf(day), "utf8")) as NightRecord;
    return { ...r, tidied: Array.isArray(r.tidied) ? r.tidied : [], stale: Array.isArray(r.stale) ? r.stale : [], housekeeping: Array.isArray(r.housekeeping) ? r.housekeeping : null, notes: Array.isArray(r.notes) ? r.notes : [] };
  } catch { return null; }
}
// A night that's over: finished, or stopped part-way and never to be carried on, because it used its
// last try or because its hours are past (cut off by a restart or the outpost going down, and not
// started again before morning). Either says so in its notes, naming the chores that weren't done.
// One still under way (inside its hours with tries left, or running in this process now) isn't a
// night to report yet. Once you've seen it, markNightSeen writes it back finished, note and all,
// so the note is on file once and isn't added again.
export function readNight(day: string, now = new Date()): NightRecord | null {
  const r = readRecord(day);
  if (!r || r.finished) return r;
  const outOfTries = (r.tries ?? 0) >= NIGHT_TRIES;
  if (!outOfTries && !hoursPast(day, now)) return null;
  const left = STEPS.filter((s) => !r.steps?.includes(s));
  const why = outOfTries ? `was started ${NIGHT_TRIES} times and didn't finish` : "was cut off and its hours ended before it was started again";
  return { ...r, finished: r.started, notes: [...r.notes, `The night shift ${why}: ${left.join(", ")} ${left.length === 1 ? "wasn't" : "weren't"} done.`] };
}
// Are a night's hours over, so nothing will carry it on? Not while its shift runs here, nor while
// its hours last (the spring-forward rule in inWindow included); after that, once the clock is past
// where they end: the next day if they cross midnight. Read with the hours as they're set now.
function hoursPast(day: string, now: Date): boolean {
  if (working && workingDay === day) return false;
  const { from, to } = hours(drive());
  if (inWindow(now, from, to) && nightOf(now, from, to) === day) return false;
  const [y, m, d] = day.split("-").map(Number), f = minutes(from), t = minutes(to);
  return now.getTime() >= new Date(y, m - 1, d + (f > t ? 1 : 0), Math.floor(t / 60), t % 60).getTime();
}
// ---------- A night that never started ----------
// The shift is switched on, a night's hours came and went, and nothing is on record for it: it
// never started. That leaves a record of its own, with one note saying so and why, so the morning
// card and the Settings row have a line where there was none.
//
// Why is whatever last held the shift back during those hours, which only a running outpost sees.
// It's kept in camp/night/watch.json as it's seen (written when it changes, and every ten minutes
// while it lasts), with when the switch was first seen on: a night is only owed if the shift was on
// before its hours began. Nothing seen, or nothing near the end of the hours: the outpost wasn't
// running, or the machine was asleep.
//
// One line, not one a morning: a night missed for the same reason as the night before is written
// already seen, so a laptop that's shut every night gets one card and a Settings row that stays
// true. And only the latest night is ever written up: a week away is one line, not seven.
const WATCH = posix.join(NIGHT_DIR, "watch.json");
const SEEN_EVERY = 10 * 60_000;
// on: since when the shift has been on with these hours. hours: which ("23:00-06:00"). Hours that
// change start the watch afresh: a night named by the new hours was never owed under the old ones.
type NightWatch = { on: string; hours: string; day?: string; why?: NightHeld; at?: string };
const WHY: Record<NightHeld | "down", string> = {
  down: "the outpost wasn't running, or this machine was asleep, during its hours",
  busy: "it was still waiting for nothing to be running or queued when its hours ended",
  asked: "it was still waiting for half an hour with nothing asked when its hours ended",
  limit: "your plan's usage limit was still used up when its hours ended",
  paused: "everything was still paused when its hours ended",
  failed: "it was started and couldn't keep its record (the inbox said so at the time)",
};
const isHeld = (x: unknown): x is NightHeld => x === "busy" || x === "asked" || x === "limit" || x === "paused" || x === "failed";
const hoursOf = (day: string, clock: string, next = false) => { const [y, m, d] = day.split("-").map(Number), at = minutes(clock); return new Date(y, m - 1, d + (next ? 1 : 0), Math.floor(at / 60), at % 60); };
const missedFailed = new Set<string>(); // a record that couldn't be written is tried once per start, not once a minute
let watchHere: NightWatch | null = null; // the watch, while its file can't be written: gone on, and the failure logged, once
// Called every minute by the clock (ticks.service.ts) with what holds tonight's shift back, if
// anything does. Returns the record of a night it has just written up as never started.
export function watchNight(now = new Date(), held: ReturnType<typeof nightHeld> | "paused" = nightHeld(now)): NightRecord | null {
  const h = hours(drive());
  if (!h.on) { watchHere = null; if (existsSync(WATCH)) rmSync(WATCH, { force: true }); return null; } // switched off: the next time it's on counts from then
  const kept = watchHere ?? (readJsonOr(WATCH, null) as Partial<NightWatch> | null);
  const set = `${h.from}-${h.to}`;
  const was: NightWatch | null = kept && typeof kept.on === "string" && Number.isFinite(Date.parse(kept.on)) && typeof kept.hours === "string"
    ? { on: kept.on, hours: kept.hours, ...(typeof kept.day === "string" && DAY.test(kept.day) && isHeld(kept.why) ? { day: kept.day, why: kept.why, ...(typeof kept.at === "string" ? { at: kept.at } : {}) } : {}) } : null;
  let watch: NightWatch = was && was.hours === set ? was : { on: now.toISOString(), hours: set };
  if (Date.parse(watch.on) > now.getTime()) watch = { ...watch, on: now.toISOString() }; // written by a clock that was ahead
  const tonight = inWindow(now, h.from, h.to) ? nightOf(now, h.from, h.to) : null;
  const why = tonight && (isHeld(held) ? held : held === "done" && !readRecord(tonight) && failedTries.get(tonight) ? "failed" : null);
  if (tonight && why) {
    const stale = !watch.at || Math.abs(now.getTime() - Date.parse(watch.at)) >= SEEN_EVERY;
    if (watch.day !== tonight || watch.why !== why || stale) watch = { on: watch.on, hours: set, day: tonight, why, at: now.toISOString() };
  }
  if (JSON.stringify(watch) !== JSON.stringify(was)) {
    try { mkdirSync(NIGHT_DIR, { recursive: true }); writeJsonAtomic(WATCH, watch); watchHere = null; }
    catch (e) { if (!watchHere) failed("the night shift's watch", e); watchHere = watch; } // kept here instead, and said once
  }

  // The latest night whose hours are over.
  const day = [0, 1, 2].map((back) => dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back))).find((d) => hoursPast(d, now));
  if (!day || existsSync(fileOf(day)) || missedFailed.has(day)) return null;
  const crosses = minutes(h.from) > minutes(h.to);
  if (minutes(h.from) === minutes(h.to) || Date.parse(watch.on) > hoursOf(day, h.from).getTime()) return null; // no hours at all, or switched on after they began: not owed
  // What held it is only as good as when it was last seen: one that stops well short of the end of
  // the hours means the outpost went down, or the machine slept, for the rest of them.
  const end = hoursOf(day, h.to, crosses).getTime();
  const seenToTheEnd = watch.day === day && !!watch.at && Date.parse(watch.at) >= end - 2 * SEEN_EVERY;
  const missed: NightHeld | "down" = seenToTheEnd && watch.why ? watch.why : "down";
  const last = nights(1, now)[0];
  const record: NightRecord = { day, started: "", finished: now.toISOString(), tidied: [], stale: [], housekeeping: null, calls: 0, missed,
    notes: [`The night shift didn't run on the night of ${shownDate(hoursOf(day, "12:00"))}: ${WHY[missed]}.`],
    ...(last?.missed === missed && last.seen ? { seen: now.toISOString() } : {}) };
  try { mkdirSync(NIGHT_DIR, { recursive: true }); writeJsonAtomic(fileOf(day), record); }
  catch (e) { missedFailed.add(day); throw e; }
  return record;
}

// The latest nights on record, newest first.
export function nights(limit = LOOK_BACK, now = new Date()): NightRecord[] {
  let days: string[] = [];
  try { days = readdirSync(NIGHT_DIR).filter((f) => f.endsWith(".json") && DAY.test(f.slice(0, -5))).map((f) => f.slice(0, -5)).sort().reverse().slice(0, limit); } catch { /* no night yet */ }
  return days.flatMap((d) => readNight(d, now) ?? []);
}

const lineKey = (s: { where: string; text: string }) => `${s.where}|${norm(s.text)}`;
const staleRank = (s: StaleLine) => (s.reason === "missing-path" ? 0 : 1);

// ---------- The shift ----------
type Ask = (system: string, prompt: string, maxTokens?: number) => Promise<string>;
export type NightOptions = {
  now?: Date;
  ask?: Ask;                              // the model call (swapped out in tests)
  report?: () => Promise<Finding[]>;      // the housekeeping report (swapped out in tests)
  paused?: number | null;                 // your usage limit, if it's used up (read from limits.store.ts otherwise)
  engine?: Partial<RuleEngineOptions> | false; // the rule engine's stand-ins (tests), or false to leave it out
};

// Do the night's chores and write its record. Only one runs at a time: a second ask while one is
// under way gets the same night back.
let working: Promise<NightRecord> | null = null, workingDay = "";
export function runNight(o: NightOptions = {}): Promise<NightRecord> {
  return (working ??= shift(o).finally(() => { working = null; workingDay = ""; }));
}

async function shift(o: NightOptions): Promise<NightRecord> {
  const now = o.now ?? new Date();
  const h = hours(drive());
  const day = nightOf(now, h.from, h.to);
  workingDay = day;
  try { return await chores(o, now, day); } catch (e) { failedTries.set(day, (failedTries.get(day) ?? 0) + 1); throw e; }
}

async function chores(o: NightOptions, now: Date, day: string): Promise<NightRecord> {
  // Cut off part-way earlier tonight: it carries on from the chore after the last one recorded. Run
  // again for a night that finished (by hand): it's done afresh.
  const earlier = readRecord(day);
  const going = earlier && !earlier.finished ? earlier : null;
  const done = new Set(going?.steps ?? []);
  const before = nights(LOOK_BACK, now).filter((r) => r.day !== day);
  let record: NightRecord = going ? { ...going, tries: (going.tries ?? 0) + 1 }
    : { day, started: new Date().toISOString(), finished: "", tidied: earlier?.tidied ?? [], stale: [], housekeeping: null, notes: [], calls: 0, steps: [], tries: 1 };
  const notes = [...record.notes];
  // Written before the first chore (so a record that can't be written costs nothing) and after each.
  const save = (step?: NightStep, part: Partial<NightRecord> = {}) => {
    record = { ...record, ...part, notes: [...notes], ...(step ? { steps: [...(record.steps ?? []), step] } : {}) };
    mkdirSync(NIGHT_DIR, { recursive: true });
    writeJsonAtomic(fileOf(day), record);
  };
  save();

  // a. Drafts of memory tidies, the fullest memory first. Every model call goes through `counted`,
  // which hands back nothing once the night's calls are spent: the draft so far is what's proposed.
  let calls = record.calls;
  const counted = (ask: Ask, most = MAX_CALLS): Ask => async (system, prompt, max) => { if (calls >= most) return ""; calls++; return ask(system, prompt, max); };
  // The whole plan's limit, or a weekly one on the model a place's tidy would go to: a night held up
  // by that still does what needs no model.
  const paused = (project?: string) => (o.paused === undefined ? smallHeldUntil(project) : o.paused);
  const projectIn = (p: { kind: string; where: string }) => (p.kind === "project" ? p.where.slice("project:".length) : undefined);
  const tidied: string[] = [], tried: Record<string, number> = {};
  if (!done.has("tidies")) {
    try {
      const waiting = new Set(proposals().flatMap((p) => (p.kind === "tidy" ? [p.where] : [])));
      const lastTried = (where: string) => before.find((r) => r.tried?.[where] !== undefined)?.tried?.[where];
      const full = memoryOverview()
        .filter((p) => p.size > p.limit * TIDY_AT && p.lines.length >= 4 && !waiting.has(p.where) && lastTried(p.where) !== p.size)
        .sort((a, b) => b.size / b.limit - a.size / a.limit).slice(0, MAX_TIDIES);
      const held = full.filter((p) => paused(projectIn(p)));
      if (held.length) notes.push(`Your usage limit was used up, so no shorter version was drafted for ${held.map((p) => p.name).join(", ")}.`);
      for (const p of full.filter((x) => !held.includes(x))) {
        if (calls >= TIDY_CALLS) { notes.push(`${p.name} wasn't looked at: the night's ${TIDY_CALLS} model calls for tidying were used up. It comes up again another night.`); continue; }
        tried[p.where] = p.size;
        const project = projectIn(p);
        try {
          await proposeTidy(p.where, counted(o.ask ?? ((s, q, max = 1500) => askSmall(s, q, max, { project, shared: !project, what: "Tidying notes overnight" })), TIDY_CALLS));
          tidied.push(p.where);
        } catch (e) { notes.push(`No shorter version was drafted for ${p.name}: ${errorLine(e)}`); }
      }
    } catch (e) { notes.push(`The memories couldn't be read for tidying: ${errorLine(e)}`); }
    save("tidies", { tidied: [...new Set([...record.tidied, ...tidied])], calls, ...(Object.keys(tried).length ? { tried } : {}) });
  }

  // a2. The rule engine, after the tidies (so it sees what they left waiting): its own share of the
  // night's calls, none while your usage limit is used up (drops need no model, so those still come).
  if (!done.has("rules")) {
    let rules: NightRecord["rules"];
    if (o.engine !== false) {
      try {
        const r = await runRuleEngine({ ...(o.engine || {}), ...(o.ask ? { ask: o.ask } : {}), calls: paused() ? 0 : ENGINE_CALLS, most: NIGHT_MOST });
        calls += r.calls;
        if (r.ids.length || r.expiry.expired) rules = { ids: r.ids, ...r.find.proposed, levels: r.levels, shaped: r.shape.ids.length, expired: r.expiry.expired };
      } catch (e) { notes.push(`The rule engine couldn't look for rules: ${errorLine(e)}`); }
  }
  save("rules", { calls, ...(rules ? { rules } : {}) });
  }

  // b. The note archive, after the rule engine (so a note it just made evidence of stays): what nobody
  // used in its age limit moves to the archive, one level-1 change each, until the levels say to wait;
  // when they won't archive on their own at all, it's put to you, one proposal a place.
  if (!done.has("archive")) {
    let stale: StaleLine[] = [];
    try {
      const r = archiveDue(now.getTime());
      stale = r.archived.map((n) => ({ where: n.where, text: n.text, date: n.date ?? "", reason: n.gone.length ? "missing-path" : "unused" }));
      if (r.waiting) notes.push(`${plural(r.waiting, "unused note")} ${r.waiting === 1 ? "waits" : "wait"} for the archive another night: ${r.why}.`);
      // The levels wouldn't archive on their own (the setting, the breaker): put to you, one proposal a place.
      const asked = r.proposed.reduce((n, p) => n + p.notes, 0);
      if (asked) notes.push(`${plural(asked, "unused note")} ${r.proposed.length === 1 ? `in ${nameOf(r.proposed[0].where)}` : `in ${r.proposed.length} places`} put to you for the archive${r.proposed.every((p) => p.level === 2) ? ", archived 24 hours after you're first shown it unless you say no" : ""}.`);
    } catch (e) { notes.push(`The unused notes couldn't be archived: ${errorLine(e)}`); }
    save("archive", { stale });
  }

  // c. Housekeeping: what could be cleared. The report only; cleaning is yours to ask for.
  if (!done.has("housekeeping")) {
    let housekeeping: HouseLine[] | null = null;
    try {
      housekeeping = (await (o.report ?? (() => findings(undefined, now.getTime())))()).map((f) => ({ step: f.step, title: f.title, count: f.count, bytes: f.bytes }));
    } catch (e) { notes.push(`The housekeeping report couldn't be made: ${errorLine(e)}`); }
    save("housekeeping", { housekeeping });
  }

  // d. Checklists you've set to start each day unchecked. No model, and only the boxes change.
  // The last chore: the night is finished with it, in the same write.
  let unchecked: string[] = [];
  try {
    unchecked = uncheckNightly().map((n) => n.id);
    if (unchecked.length) emit({ type: "changed", what: "notes" });
  } catch (e) { notes.push(`The checklists couldn't be unchecked: ${errorLine(e)}`); }
  save("checklists", { finished: new Date().toISOString(), ...(unchecked.length ? { unchecked } : {}) });
  emit({ type: "changed", what: "memory" });
  return record;
}

// ---------- The morning ----------
// One line on a night: what the Settings row says about the last one.
export function nightLine(r: NightRecord): string {
  if (r.missed) return `Didn't run: ${WHY[r.missed] ?? WHY.down}.`;
  const found = r.housekeeping ?? [];
  const did = [
    r.tidied.length ? `drafted ${r.tidied.length === 1 ? "a shorter version of 1 memory" : `shorter versions of ${r.tidied.length} memories`}` : "",
    r.stale.length ? (r.stale.every((s) => !s.reason || s.reason === "old") ? `listed ${plural(r.stale.length, "old line")} worth a look` : `archived ${plural(r.stale.length, "unused note")}`) : "",
    found.length ? `found ${plural(found.length, "thing")} housekeeping could clear` : "",
    r.unchecked?.length ? `unchecked ${plural(r.unchecked.length, "checklist")}` : "",
  ].filter(Boolean);
  const line = did.length ? `${did.join(", ")}.` : "nothing needed doing.";
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}${r.notes.length ? ` ${plural(r.notes.length, "thing")} couldn't be done.` : ""}`;
}

// What the "While you were away" card shows: the nights you haven't dismissed, as one. A tidy you've
// already settled isn't mentioned, and a housekeeping report that says what the last one you saw
// said isn't news.
export type NightCard = { day: string; finished: string; nights: number;
  tidied: { where: string; name: string }[]; stale: (StaleLine & { name: string })[]; housekeeping: HouseLine[]; frees: string; notes: string[] };
const named = <T extends { where: string }>(list: T[]): (T & { name: string })[] => list.flatMap((x) => { try { return [{ ...x, name: nameOf(x.where) }]; } catch { return []; } });
const sameReport = (a: HouseLine[] | null | undefined, b: HouseLine[] | null | undefined) =>
  JSON.stringify((a ?? []).map((f) => [f.step, f.count]).sort()) === JSON.stringify((b ?? []).map((f) => [f.step, f.count]).sort());

export function nightCard(all: NightRecord[] = nights()): NightCard | null {
  const unseen = all.filter((r) => !r.seen);
  if (!unseen.length) return null;
  const latest = unseen[0];
  // A night that never started made no report and found nothing: what the last night that ran
  // left, and you haven't seen, is still shown beside the line that says the one after it didn't run.
  const ran = unseen.find((r) => !r.missed);
  const waiting = new Set(proposals().flatMap((p) => (p.kind === "tidy" ? [p.where] : [])));
  const tidied = named([...new Set(unseen.flatMap((r) => r.tidied))].filter((w) => waiting.has(w)).map((where) => ({ where })));
  const keys = new Set<string>();
  const stale = named(unseen.flatMap((r) => r.stale).filter((s) => !keys.has(lineKey(s)) && !!keys.add(lineKey(s))))
    .sort((a, b) => staleRank(a) - staleRank(b) || a.date.localeCompare(b.date));
  const housekeeping = !ran || sameReport(ran.housekeeping, all.find((r) => r.seen && !r.missed)?.housekeeping) ? [] : ran.housekeeping ?? [];
  const bytes = housekeeping.reduce((n, f) => n + f.bytes, 0);
  // The latest night's notes; with them, what the last night that ran left when the latest never
  // started, and the line of each earlier night that never started: a night that follows doesn't take it away.
  const before = unseen.filter((r) => r.missed && r !== latest).flatMap((r) => r.notes.slice(0, 1));
  const notes = [...latest.notes, ...(latest.missed && ran ? ran.notes : []), ...before.slice(0, 3)];
  if (!tidied.length && !stale.length && !housekeeping.length && !notes.length) return null;
  return { day: latest.day, finished: latest.finished, nights: unseen.length, tidied, stale, housekeeping, frees: bytes ? size(bytes) : "", notes };
}

// For Today and Settings: the card (if there's anything you haven't seen) and a line on the last night.
export function nightPage(): { night?: NightCard; lastNight?: { day: string; finished: string; line: string } } {
  try {
    const all = nights();
    const card = nightCard(all);
    return { ...(card ? { night: card } : {}), ...(all[0] ? { lastNight: { day: all[0].day, finished: all[0].finished, line: nightLine(all[0]) } } : {}) };
  } catch { return {}; }
}

// You've read the card: every night up to now is marked seen. Returns how many were.
export function markNightSeen(now = new Date()): number {
  const unseen = nights().filter((r) => !r.seen);
  for (const r of unseen) writeJsonAtomic(fileOf(r.day), { ...r, seen: now.toISOString() });
  if (unseen.length) emit({ type: "changed", what: "memory" });
  return unseen.length;
}
