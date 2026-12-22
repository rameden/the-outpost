// Scheduled jobs: expeditions that run on their own while the outpost is running.
// Jobs live in camp/jobs.json. The Quartermaster can add them (you confirm each one),
// and you can edit the file by hand too.

import { readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { homedir } from "node:os";
import { campMode, type Tool } from "../../tools/tools.tool.js";
import { ask } from "../run/ask.service.js";
import { emit } from "../run/events.service.js";
import { currentProjectId, wouldHaveAsked } from "../run/context.service.js";
import { changingFile, readJsonFile, readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import { say } from "../crew/words.service.js";
import { EFFORTS, TURNS_MAX, TURNS_MIN, type Effort } from "../outposts/settings.service.js";
import { cronMinGap, cronNext, looksLikeCron, parseCron, validTimeZone, type CronSpec } from "../../utils/cron.js";
import { isPaused } from "../../stores/pause.store.js";
import { dateTime } from "../../shared/dates.js";
import { campFile } from "../../config/paths.js";
import { withFileLock } from "../../utils/filelock.js";

export const JOBS_PATH = campFile("jobs.json");
// Mission control and the watcher are separate processes, and both change camp/jobs.json: a run's
// stamp, its report, your edit. Every change reads the file, changes it and writes it back under
// this lock (utils/filelock.ts), so neither puts back what the other just changed. Held for the
// milliseconds a change takes, never across a run.
export const JOBS_LOCK = campFile("jobs.lock");
export const changingJobs = <T>(change: () => T): T => withFileLock(JOBS_LOCK, change);
export const QUIET_TOKEN = "NOTHING_NEW";

export type Job = {
  name: string;
  schedule: string;     // "every 30m", "every 2h", "daily 08:00", "weekdays 08:00", or a cron line: "*/15 9-17 * * 1-5"
  timezone?: string;    // the zone a time of day (daily, weekdays, cron) is read in, e.g. "Europe/London". Left out: this machine's.
  task: string;         // a self-contained request for the Quartermaster
  created: string;      // ISO time
  enabled: boolean;
  lastRun?: string;     // ISO time the last run started
  lastReport?: string;  // what it last told you, so the next run can tell what's new
  lastReportAt?: string; // ISO time of the run that said it (a quiet run since leaves it as it was)
  project?: string;     // the project it was scheduled in: its runs see that project's folders and notes
  // What this job's runs use, set when it's scheduled or by hand in camp/jobs.json. Each one comes
  // ahead of how the Quartermaster is set in mission control; left out, that setting is used, and
  // JOB_DEFAULTS (quartermaster.service.ts) when there's none.
  model?: string;
  effort?: Effort;
  maxTurns?: number;
  // Files or folders this job is about and nothing else. When set, a run is skipped while nothing
  // in them has changed since the last run. Unset (the usual case): every run happens.
  watch?: string[];
  // With watch: the start of its last run that ended well (reported, or found nothing new). What
  // changed before then has been looked at; a run that failed, was stopped or was cut off doesn't
  // move it, so the next run still sees the change. Older jobs without it go by lastReportAt.
  seenUpTo?: string;
  // A shell command that runs before the model each time (in the outpost's folder, two minutes at
  // most). What it prints is added to the task, so the run starts from fresh facts it didn't have
  // to go and fetch. When it prints nothing, or exits with `skipExit`, there's nothing to do and
  // the model isn't called at all. It only ever runs as you approved it (see scriptApproved).
  script?: string;
  noAgent?: boolean;    // the script is the whole job: what it prints is the report, and no model is called
  skipExit?: number;    // the exit code by which the script says "nothing to do this time" (1-255)
  contextFrom?: string[]; // other jobs whose latest report is given to this one's run
  // Where its runs happen. "each" (and a job with nothing here): every run is a conversation of its
  // own, off the list, and what carries over is lastReport. "same": every run is a reply in one
  // conversation, so what carries over is that conversation, and you can read it and answer in it.
  conversation?: "each" | "same";
  thread?: string;      // with "same": the conversation it continues, set by its first run (scheduler.service.ts)
  // Kept by the outpost. ahead: dates of this job's that were still to come when they were looked
  // at, each with when that was first seen (settleClock). handedBack: a slot handed back while a
  // later run's stamp stood over it (giveBackSlot).
  ahead?: Record<string, string>;
  handedBack?: { stamp: string; before?: string };
  // failing: its runs have been failing (ranBadly). since, times: the runs in a row that have, up
  // to now (0: its last run went well). first, bad: since when it has been failing on and off, and
  // how many runs have. told, toldPhone: when you were last told of it by the system's notification
  // and on your phone. Gone when you save the job again, and once a run ends well a day after you
  // were last told.
  failing?: { since: string; times: number; first?: string; bad?: number; told?: string; toldPhone?: string };
  // scriptSkips: its script has had nothing for it: how (it printed nothing, or gave the job's skip
  // code), since when and how many runs in a row. Gone once the script prints something.
  scriptSkips?: { why: string; since: string; times: number };
};

// Whether a job's runs go on in one conversation. A job that is only its script has no model, so no conversation.
export const sameConversation = (job: Pick<Job, "conversation" | "noAgent">) => job.conversation === "same" && !job.noAgent;

export type Schedule =
  | { kind: "every"; ms: number }
  | { kind: "daily"; hour: number; minute: number; weekdaysOnly: boolean }
  | { kind: "cron"; spec: CronSpec };

export const MIN_INTERVAL_MS = 5 * 60_000; // nothing more often than every 5 minutes, however it's written
export const SCHEDULE_HELP = "'every 30m', 'every 2h', 'daily 08:00', 'weekdays 08:00', or a 5-field cron line such as '*/15 9-17 * * 1-5' (at most every 5 minutes)";

// Read once per distinct text: this is asked for every job on every tick.
const parsed = new Map<string, Schedule | null>();
export function parseSchedule(s: string): Schedule | null {
  if (typeof s !== "string") return null;
  const key = s.trim().toLowerCase();
  if (!parsed.has(key)) { if (parsed.size > 500) parsed.clear(); parsed.set(key, readSchedule(key)); }
  return parsed.get(key)!;
}

const zoneProblem = (zone: unknown) => `Unknown time zone '${zone}'. Use a name like 'Europe/London' or 'America/New_York'.`;
// Why a schedule can't be used, in words for whoever wrote it. null: it's fine.
export function scheduleProblem(schedule: string, timezone?: string): string | null {
  if (timezone !== undefined && !validTimeZone(timezone)) return zoneProblem(timezone);
  if (parseSchedule(schedule)) return null;
  const cron = looksLikeCron(schedule) ? parseCron(schedule) : null;
  if (cron && cronMinGap(cron) < MIN_INTERVAL_MS) return `'${schedule}' would run more often than every 5 minutes, which is the most a job may.`;
  if (cron) return `'${schedule}' never comes round.`;
  return `Can't read schedule '${schedule}'. Use ${SCHEDULE_HELP}.`;
}

// What's wrong with a job as it's written down, for the owner: it never runs, or (a zone nobody
// knows) runs by another clock than it says. The form and the crew's tool refuse all of these, so
// it's a job written into camp/jobs.json by hand, or a zone this machine's Node doesn't have. null: it's fine.
export function jobProblem(job: Pick<Job, "schedule" | "timezone" | "created" | "lastRun">): string | null {
  const why = typeof job.schedule === "string" ? scheduleProblem(job.schedule) : "It has no schedule.";
  if (why) return `${why} Until that's put right, it never runs.`;
  if (parseSchedule(job.schedule)?.kind === "every") return null; // an interval counts from its last run: no zone, and it can start at once
  if (!dateOf(job.lastRun) && !dateOf(job.created)) return `There's no date it was made ("created") to count its first run from. Until that's put right, it never runs.`;
  if (job.timezone && !jobZone(job)) return `${zoneProblem(job.timezone)} Until that's put right, its times are read by this machine's clock.`;
  return null;
}

function readSchedule(t: string): Schedule | null {
  const every = t.match(/^every\s+(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)$/);
  if (every) {
    const n = Number(every[1]);
    const unit = every[2][0];
    const ms = n * (unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000);
    return ms >= MIN_INTERVAL_MS ? { kind: "every", ms } : null;
  }
  const daily = t.match(/^(daily|weekdays)\s+(\d{1,2}):(\d{2})$/);
  if (daily) {
    const hour = Number(daily[2]);
    const minute = Number(daily[3]);
    if (hour > 23 || minute > 59) return null;
    return { kind: "daily", hour, minute, weekdaysOnly: daily[1] === "weekdays" };
  }
  if (looksLikeCron(t)) {
    const spec = parseCron(t);
    const gap = spec ? cronMinGap(spec) : 0;
    return spec && gap >= MIN_INTERVAL_MS && cronNext(spec, new Date(), "UTC") ? { kind: "cron", spec } : null;
  }
  return null;
}

// The first time after `after` a schedule comes round. A time of day is read in `zone` (the
// machine's own when there's none), by the same clock arithmetic as a cron line.
export function nextAfter(s: Schedule, after: Date, zone?: string): Date | null {
  if (s.kind === "every") return new Date(after.getTime() + s.ms);
  const spec = s.kind === "cron" ? s.spec : parseCron(`${s.minute} ${s.hour} * * ${s.weekdaysOnly ? "1-5" : "*"}`)!;
  return cronNext(spec, after, zone);
}

const jobZone = (job: Pick<Job, "timezone">) => (typeof job.timezone === "string" && job.timezone && validTimeZone(job.timezone) ? job.timezone : undefined);
const dateOf = (iso?: string) => { const d = iso ? new Date(iso) : null; return d && Number.isFinite(d.getTime()) ? d : null; };

// When a job next comes due. It follows from the schedule and the last time the job was handed
// out (lastRun), so there's one fact to keep right, and stamping lastRun is what moves it on.
// A job on an interval that has never run is due straight away; one set for a time of day waits
// for its first real slot after it was made. null: no readable schedule, or nothing to count from.
// A date still to come: either it was written by a clock that was ahead and has been put right, or
// this clock is behind at the moment (a machine just started, before it has the time) and the date
// is true. They look the same, so the job counts from when that was first seen (settleClock), for
// as long as the date is still to come, and nothing starts in the first few minutes of it. The date
// itself is left as it is: once this clock is right again, it's what the job counts from again.
export function nextRunOf(job: Job, now = new Date()): Date | null {
  const s = parseSchedule(job.schedule);
  if (!s) return null;
  const from = countedFrom(job);
  const date = dateOf(from);
  const seen = firstSeenAhead(job, from, now);
  const at = seen ?? date;
  const next = s.kind === "every" ? (dateOf(job.lastRun) ? nextAfter(s, at!) : (at ?? new Date(0))) : at && nextAfter(s, at, jobZone(job));
  return next && seen ? new Date(Math.max(next.getTime(), seen.getTime() + CLOCK_HOLD_MS)) : next;
}

// A missed run (the watcher was off) fires once when it comes back, not once per miss.
export function isDue(job: Job, now = new Date()): boolean {
  if (!job.enabled) return false;
  const next = nextRunOf(job, now);
  return !!next && next.getTime() <= now.getTime();
}

// Further ahead than two clocks, or one being kept in step, would differ by.
const aheadOf = (iso: string | undefined, now: Date) => (dateOf(iso)?.getTime() ?? 0) > now.getTime() + MIN_INTERVAL_MS;
const toCome = (iso: string | undefined, now: Date) => (dateOf(iso)?.getTime() ?? 0) > now.getTime();
// How long a date has to have been ahead before anything is done about it: time for a machine that
// has just started to be given the right time.
const CLOCK_HOLD_MS = 5 * 60_000;
const countedFrom = (job: Job) => (dateOf(job.lastRun) ? job.lastRun : job.created);
// Up to when a watch job has looked at what it watches.
export const lookedUpTo = (job: Pick<Job, "seenUpTo" | "lastReportAt" | "lastRun">) => job.seenUpTo ?? job.lastReportAt ?? job.lastRun;
const NEVER_LOOKED = new Date(0).toISOString();
const aheadNotes = (job: Job): Record<string, string> => (job.ahead && typeof job.ahead === "object" && !Array.isArray(job.ahead) ? job.ahead : {});
// When a date of the job's was first seen to be ahead: now, when nobody has noted it yet. null: it isn't.
function firstSeenAhead(job: Job, iso: string | undefined, now: Date): Date | null {
  if (!iso || !toCome(iso, now)) return null;
  const noted = aheadNotes(job)[iso];
  if (dateOf(noted) && !aheadOf(noted, now)) return dateOf(noted);
  return aheadOf(iso, now) ? now : null;
}
// Note the jobs' dates that are ahead of the clock, with when that was first seen (nextRunOf), and
// forget each once it has gone by. How far a watch job has looked is put right as well, once it has
// stayed ahead: what changed between now and then would pass for looked at when that date had gone
// by, so it counts as never having looked, and its next run happens.
export function settleClock(now = new Date()) {
  if (loadJobs().every((j) => clockNoted(j, now) === j)) return;
  changingJobs(() => saveJobs(loadJobs().map((j) => clockNoted(j, now))));
}
function clockNoted(job: Job, now: Date): Job {
  const was = aheadNotes(job);
  const looked = job.watch?.length ? lookedUpTo(job) : undefined;
  const notes = Object.fromEntries(Object.entries(was).filter(([date, at]) => toCome(date, now) && dateOf(at) && !aheadOf(at, now)));
  for (const date of [countedFrom(job), looked]) if (date && aheadOf(date, now)) notes[date] ??= now.toISOString();
  const stayed = !!looked && !!notes[looked] && now.getTime() >= Date.parse(notes[looked]) + CLOCK_HOLD_MS;
  if (!stayed && JSON.stringify(notes) === JSON.stringify(was)) return job;
  const { ahead: _was, ...rest } = job;
  return { ...rest, ...(Object.keys(notes).length ? { ahead: notes } : {}), ...(stayed ? { seenUpTo: NEVER_LOOKED } : {}) };
}

// Tell the owner of each job with something wrong with it, once. What has been told is kept on disk,
// by name, so it isn't said again after a restart or by the other process that looks; a job is
// forgotten once it's put right or switched off, so the same mistake made again is said again. Only
// what `tell` got through counts as told: one that couldn't be is tried again on the next look, and
// holds up none of the others. The first such failure is thrown at the end, for the log.
const JOB_PROBLEMS_PATH = campFile("job-problems.json");
const toldHere = new Map<string, string>(); // so a file that can't be written doesn't mean telling it on every look
export function tellJobProblems(tell: (name: string, problem: string) => void) {
  const held = readJsonOr(JOB_PROBLEMS_PATH, {});
  const was = new Map<string, unknown>(Object.entries(held && typeof held === "object" ? held : {}));
  const told = new Map<string, string>();
  const failures: unknown[] = [];
  for (const job of loadJobs()) {
    const problem = job.enabled ? jobProblem(job) : null;
    if (!problem) continue;
    if (was.get(job.name) !== problem && toldHere.get(job.name) !== problem) {
      try { tell(job.name, problem); } catch (e) { failures.push(e); continue; }
    }
    told.set(job.name, problem);
  }
  toldHere.clear();
  for (const [name, problem] of told) toldHere.set(name, problem);
  if (was.size !== told.size || [...told].some(([name, problem]) => was.get(name) !== problem)) writeJsonAtomic(JOB_PROBLEMS_PATH, Object.fromEntries(told));
  if (failures.length) throw failures[0];
}

// ---------- How a job's runs have been going ----------
// A job that fails on every run is in the inbox every time, but you're told of it away from the page
// for the first failure only, then once a day for as long as it goes on: one broken job mustn't
// become a notification every five minutes. Nor must one that fails on and off: a run that ends
// well between two that fail doesn't make the next failure news again that day. What says so is
// kept on the job, so a restart, or the watcher taking over, doesn't tell of it afresh. The
// system's notification and the phone are counted apart: the watcher shows the one and has no
// phone, so a job that began failing while the outpost was closed still reaches the phone with
// its first failure once the outpost is open.
//
// "Once a day" is twenty hours: a daily job's run starts a little earlier or later each day (where
// in the minute the clock's look falls, a wait behind another run, a restart, a laptop that woke
// late), and a full day's wait would pass over every day it started sooner than the day before.
export const TELL_AGAIN_MS = 20 * 3_600_000;
// (A date that's ahead of the clock was written by a clock that has since been put back: it's no reason for silence.)
const toldLately = (told: string | undefined, at: Date) => { const then = dateOf(told); return !!then && Math.abs(at.getTime() - then.getTime()) < TELL_AGAIN_MS; };
// A run failed. times: how many in a row that makes. since: when the first of them started.
// bad, first: how many have failed, runs that went well between them or not, and since when.
// tell: whether this one is worth the system's notification, which is then counted as shown.
// phone: whether it's worth the phone's, which it can only be when there is one to hear it
// (`reaches`); that one is counted when ntfy has taken it (toldOnPhone), not here.
export function ranBadly(name: string, at = new Date(), reaches = false): { times: number; since: string; bad: number; first: string; tell: boolean; phone: boolean } {
  return changingJobs(() => {
    const jobs = loadJobs();
    const was = jobs.find((j) => j.name === name)?.failing;
    const count = (n: unknown) => (Number.isInteger(n) && (n as number) > 0 ? (n as number) : 0);
    const before = count(was?.times);
    const times = before + 1;
    const since = before && dateOf(was!.since) ? was!.since : at.toISOString();
    const bad = Math.max(count(was?.bad), before) + 1;
    const first = was && dateOf(was.first) ? was.first! : since;
    const tell = !toldLately(was?.told, at), phone = reaches && !toldLately(was?.toldPhone, at);
    const told = tell ? at.toISOString() : was?.told;
    // (A run that failed wasn't skipped by its script: what the card says of its skips ends here.)
    const now = ({ scriptSkips: _, ...j }: Job): Job => ({ ...j, failing: { since, times, first, bad, ...(told ? { told } : {}), ...(was?.toldPhone ? { toldPhone: was.toldPhone } : {}) } });
    if (jobs.some((j) => j.name === name)) saveJobs(jobs.map((j) => (j.name === name ? now(j) : j)));
    return { times, since, bad, first, tell, phone };
  });
}
// The phone has the notification of a job's failure: ntfy took it (phone.service.ts). Until then
// the phone hasn't been told, whatever was sent its way.
export function toldOnPhone(name: string, at = new Date()) {
  changingJobs(() => {
    const jobs = loadJobs();
    if (jobs.some((j) => j.name === name && j.failing)) saveJobs(jobs.map((j) => (j.name === name && j.failing ? { ...j, failing: { ...j.failing, toldPhone: at.toISOString() } } : j)));
  });
}
// A run ended well, or as far as its script goes: what the job remembers is brought up to date.
// patch: what the run leaves on the job (its report, how far it has looked). script: how its
// script went this time, when it has one: "output", or why it skipped. A script that printed
// something is no longer skipping. A run that ended well (or that its script skipped) ends the
// count of runs that have failed in a row, and when you were last told stays for its day: a job
// that fails on and off would otherwise be a notification every time it fails. Once that day is
// over, a run that ends well leaves nothing of it. Nothing is written when nothing changes, which
// is most quiet runs. Returns the job's skips as they now stand.
export function ranWell(name: string, at: Date, o: { patch?: Partial<Job>; script?: string; ended?: boolean } = {}): Job["scriptSkips"] {
  return changingJobs(() => {
    const jobs = loadJobs();
    const job = jobs.find((j) => j.name === name);
    if (!job) return undefined;
    const { failing, scriptSkips, ...rest } = job;
    const same = scriptSkips && scriptSkips.why === o.script && Number.isInteger(scriptSkips.times) && scriptSkips.times > 0;
    const skips = o.script === undefined ? scriptSkips : o.script === "output" ? undefined
      : { why: o.script, since: same ? scriptSkips.since : at.toISOString(), times: same ? scriptSkips.times + 1 : 1 };
    const still = !failing ? undefined : o.ended === false ? failing
      : toldLately(failing.told, at) || toldLately(failing.toldPhone, at) ? { ...failing, times: 0 } : undefined;
    const now: Job = { ...rest, ...o.patch, ...(still ? { failing: still } : {}), ...(skips ? { scriptSkips: skips } : {}) };
    if (JSON.stringify(now) !== JSON.stringify(job)) saveJobs(jobs.map((j) => (j.name === name ? now : j)));
    return skips;
  });
}

// ---------- Due, and not started ----------
// A job that comes due while nothing may start (everything paused, the plan's limit used up) is
// passed over on every look, twice a minute. Why is said once per job for as long as the same
// cause lasts: what has been said is kept on disk by name, so a restart or the watcher's next pass
// doesn't say it again, and forgotten when the job next starts. The watcher's telling reaches only
// its own log, so it's kept as "<cause>@watch": the outpost still says it in the feed, once, when
// it next looks under the same cause.
const JOB_WAITS_PATH = campFile("job-waits.json");
const waitsHere = new Map<string, string>(); // so a file that can't be written doesn't mean saying it on every look
const heldWaits = (): Map<string, string> => {
  const held = readJsonOr(JOB_WAITS_PATH, {});
  return new Map(Object.entries(held && typeof held === "object" && !Array.isArray(held) ? held : {}).filter((e): e is [string, string] => typeof e[1] === "string"));
};
function keepWaits(was: Map<string, string>, now: Map<string, string>) {
  if (was.size === now.size && [...now].every(([name, cause]) => was.get(name) === cause)) return;
  try { writeJsonAtomic(JOB_WAITS_PATH, Object.fromEntries(now)); } catch { /* said again after a restart, then */ }
}
// These jobs are due and aren't started, for this cause: `tell` each one that hasn't heard so yet.
// feed: whether the telling is one the page shows (false from the watcher).
export function tellWaiting(names: string[], cause: string, tell: (name: string) => void, feed = true) {
  const was = heldWaits();
  const now = new Map(was);
  const logged = `${cause}@watch`;
  const said = (held?: string) => held === cause || (!feed && held === logged);
  for (const name of names) {
    if (!said(was.get(name)) && !said(waitsHere.get(name))) { try { tell(name); } catch { continue; } }
    const keep = feed || was.get(name) === cause || waitsHere.get(name) === cause ? cause : logged;
    now.set(name, keep);
    waitsHere.set(name, keep);
  }
  keepWaits(was, now);
}
// Nothing holds these back any more: a job that has started (by name), or every job held for one
// of these causes (they've lifted). What held them is forgotten, so the next time is said afresh.
export function doneWaiting(o: { name?: string; causes?: string[] }) {
  const gone = (name: string, cause: string) => name === o.name || !!o.causes?.some((c) => cause === c || cause === `${c}@watch`);
  for (const [name, cause] of waitsHere) if (gone(name, cause)) waitsHere.delete(name);
  const was = heldWaits();
  if (!was.size) return;
  keepWaits(was, new Map([...was].filter(([name, cause]) => !gone(name, cause))));
}

// Hand a due job out to be run, once. The file is read again, the job checked to be still due,
// and its lastRun stamped before anything is started: so the next run time has already moved on
// when the run begins, and a crash (or a second process looking at the same moment) can't start
// the same slot twice. A slot whose run never got going is lost, not repeated. Returns the job as
// it was before the stamp (its last run and report are what the run compares against), or null
// when there's nothing to hand out: not due any more, switched off, gone, or everything is paused.
export function claimJob(name: string, now = new Date()): Job | null {
  return claimSlot(name, now)?.job ?? null;
}
// The same, with the slot that was handed out: what the queue keeps beside the run (and on disk),
// so a slot whose run the outpost closed or went down under can be handed back (giveBackSlot).
// stamp: the lastRun written here. before: the lastRun it replaced.
export type JobSlot = { name: string; stamp: string; before?: string };
export function claimSlot(name: string, now = new Date()): { job: Job; slot: JobSlot } | null {
  if (isPaused()) return null;
  return changingJobs(() => {
    const jobs = loadJobs();
    const job = jobs.find((j) => j.name === name);
    if (!job || !isDue(job, now)) return null;
    const stamp = now.toISOString();
    saveJobs(jobs.map((j) => (j.name === name ? { ...j, lastRun: stamp } : j)));
    return { job, slot: { name, stamp, ...(job.lastRun ? { before: job.lastRun } : {}) } };
  });
}
// Hand a slot back: the job's last run goes back to what it was before the claim, so it's due
// again and runs once. Only while the job still carries this claim's own stamp: a slot handed back
// already, or a job that has run (or been claimed) since, is left alone, so nothing runs twice.
// A later run may be handed back in its turn, though, and what it puts back would be this slot's
// stamp, a run that never counted. So the job remembers what this one would have put back.
export function giveBackSlot(slot: JobSlot): boolean {
  return changingJobs(() => {
    const jobs = loadJobs();
    const job = jobs.find((j) => j.name === slot.name);
    if (!job) return false;
    const under = job.handedBack;
    const before = under && under.stamp === slot.before ? under.before : slot.before;
    const put = (changed: Job) => saveJobs(jobs.map((j) => (j.name === slot.name ? changed : j)));
    if (job.lastRun !== slot.stamp) {
      if (job.lastRun !== before && under?.stamp !== slot.stamp) put({ ...job, handedBack: { stamp: slot.stamp, ...(before ? { before } : {}) } });
      return false;
    }
    const { lastRun: _stamp, handedBack: _under, ...rest } = job;
    put(before ? { ...rest, lastRun: before } : rest);
    return true;
  });
}

// ---------- A job's script, and your say-so ----------
// A script is a shell command that runs with nobody watching, so it runs only as you approved it:
// on the card when the crew proposes the job, or by saving the job yourself in mission control.
// What you approved is kept by job name in camp/job-scripts.json, which no crew member's file
// tools or sandboxed commands can touch (it's among the private camp files in tools.tool.ts).
// camp/jobs.json itself is open to them and to hand edits, so a script that appears or changes
// there without your say-so simply doesn't run, and the job tells you why.
export const JOB_SCRIPTS_PATH = campFile("job-scripts.json");
const scriptHash = (script: string) => createHash("sha256").update(script.trim()).digest("hex");
const approvedScripts = (): Record<string, string> => {
  const held = readJsonFile(JOB_SCRIPTS_PATH, {});
  return held && typeof held === "object" && !Array.isArray(held) ? (held as Record<string, string>) : {};
};
// What you approved can't be read: it throws, saying which file. In a run that's the job failed and in
// your inbox, script not run; the lists say "not approved", which is as true as can be told.
export function scriptApproved(job: Pick<Job, "name" | "script">): boolean {
  return !!job.script?.trim() && approvedScripts()[job.name] === scriptHash(job.script);
}
// script undefined: the job has none (any more), and its entry is dropped.
export function approveScript(name: string, script?: string) {
  changingFile(JOB_SCRIPTS_PATH, () => { // read and written back under the file's lock, as the jobs are under theirs
    const { [name]: _was, ...rest } = approvedScripts();
    writeJsonAtomic(JOB_SCRIPTS_PATH, script?.trim() ? { ...rest, [name]: scriptHash(script) } : rest);
  });
}

// The fields a job may carry beyond its name, schedule and task, read from whatever was sent (the
// schedule_job tool, mission control's form, or the file by hand, where no_agent and context_from
// are as welcome as noAgent and contextFrom). Anything unusable is an error in words, not a guess.
export type JobExtras = Pick<Job, "timezone" | "script" | "noAgent" | "skipExit" | "contextFrom" | "conversation">;
export function jobExtras(input: Record<string, unknown>, name: string, known: string[]): JobExtras | { error: string } {
  const out: JobExtras = {};
  const zone = input.timezone ?? input.tz;
  if (typeof zone === "string" && zone.trim()) out.timezone = zone.trim();
  if (typeof input.script === "string" && input.script.trim()) out.script = input.script.trim();
  if ((input.noAgent ?? input.no_agent) === true) out.noAgent = true;
  const exit = input.skipExit ?? input.skip_exit;
  if (exit !== undefined && exit !== null && exit !== "") {
    const n = Number(exit);
    if (!Number.isInteger(n) || n < 1 || n > 255) return { error: "The exit code that means 'nothing to do' must be a whole number from 1 to 255." };
    out.skipExit = n;
  }
  const from = input.contextFrom ?? input.context_from;
  const names = [...new Set((Array.isArray(from) ? from : typeof from === "string" ? from.split(",") : []).filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter(Boolean))];
  if (names.includes(name)) return { error: "A job can't take its own output as context." };
  const missing = names.filter((n) => !known.includes(n));
  if (missing.length) return { error: `No job named ${missing.map((n) => `"${n}"`).join(", ")} to take output from.` };
  if (names.length) out.contextFrom = names;
  // "each" is what a job without the field does, so only "same" is written down.
  const where = input.conversation;
  if (where !== undefined && where !== null && where !== "" && where !== "each" && where !== "same") return { error: "A job runs in 'each' (a new conversation each run) or 'same' (the same conversation each run)." };
  if (where === "same") out.conversation = "same";
  if (out.noAgent && !out.script) return { error: "A job with no agent needs a script: the script is the whole job." };
  if (out.noAgent && out.conversation) return { error: "A job with no agent has no conversation to continue: leave it at a new conversation each run." };
  if (out.skipExit !== undefined && !out.script) return { error: "An exit code to skip on only means something with a script." };
  if (out.timezone !== undefined && !validTimeZone(out.timezone)) return { error: `Unknown time zone '${out.timezone}'. Use a name like 'Europe/London' or 'America/New_York'.` };
  return out;
}

export function loadJobs(): Job[] {
  // The file invites hand edits, and this runs on a timer: a typo must not take the camp down.
  // An unreadable file is kept aside (atomic.ts) and no jobs run until it's fixed; one that can't
  // be opened is left as it is, and none run until it can.
  const jobs = readJsonOr(JOBS_PATH, []);
  return Array.isArray(jobs) ? (jobs as Job[]).filter((j) => j && typeof j.name === "string").map(byHand) : [];
}
// Written by hand, the newer fields may be spelled the way other tools spell them.
function byHand(job: Job): Job {
  const { no_agent, context_from, skip_exit, tz, ...rest } = job as Job & { no_agent?: unknown; context_from?: unknown; skip_exit?: unknown; tz?: unknown };
  if (no_agent === undefined && context_from === undefined && skip_exit === undefined && tz === undefined) return job;
  return {
    ...rest,
    ...(rest.noAgent === undefined && no_agent === true ? { noAgent: true } : {}),
    ...(rest.contextFrom === undefined && (Array.isArray(context_from) || typeof context_from === "string") ? { contextFrom: (Array.isArray(context_from) ? context_from : [context_from]).filter((n): n is string => typeof n === "string") } : {}),
    ...(rest.skipExit === undefined && typeof skip_exit === "number" ? { skipExit: skip_exit } : {}),
    ...(rest.timezone === undefined && typeof tz === "string" ? { timezone: tz } : {}),
  };
}

// The whole list, written as given. A change to what's there goes inside changingJobs, with the
// list read again inside it, or a change another process made meanwhile is put back.
export function saveJobs(jobs: Job[]) {
  changingJobs(() => writeJsonAtomic(JOBS_PATH, jobs));
  emit({ type: "changed", what: "jobs" });
}

export function describeJobs(jobs = loadJobs()): string {
  if (jobs.length === 0) return "No scheduled jobs.";
  return jobs
    .map((j) => {
      const state = j.enabled ? "on" : "off";
      const last = j.lastRun
        ? `last ran ${dateTime(j.lastRun)}`
        : "never run";
      const cost = [j.model, j.effort && `${j.effort} effort`, j.maxTurns != null && `${j.maxTurns} turns`].filter(Boolean).join(", ");
      const watch = j.watch?.length ? `, skipped while ${j.watch.join(", ")} unchanged` : "";
      const approved = () => { try { return scriptApproved(j); } catch { return false; } };
      const script = j.script ? `, ${j.noAgent ? "script only" : "script first"}${approved() ? "" : " (not approved yet, so it won't run)"}` : "";
      const context = j.contextFrom?.length ? `, given the latest from ${j.contextFrom.join(", ")}` : "";
      const problem = jobProblem(j);
      const where = sameConversation(j) ? ", every run in the same conversation" : "";
      return `- ${j.name} (${j.schedule}${j.timezone ? ` ${j.timezone}` : ""}, ${state}, ${last}${cost ? `, ${cost}` : ""}${watch}${script}${context}${where}${problem ? `; it has a problem: ${problem}` : ""}): ${j.task}`;
    })
    .join("\n");
}

// The newest change under a path: a file's own time, or for a folder the newest of everything in
// it, however deep (a folder's own time only moves when something is added to or removed from it
// directly, so it can't be trusted by itself). null when the path is missing or too big to check.
const WATCH_MAX_ENTRIES = 5000;
const WATCH_SKIP = new Set([".git", "node_modules"]);
function newestChange(path: string, budget: { left: number }): number | null {
  let st;
  try { st = statSync(path); } catch { return null; }
  if (--budget.left < 0) return null;
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = st.mtimeMs;
  let names: string[];
  try { names = readdirSync(path); } catch { return null; }
  for (const name of names) {
    if (WATCH_SKIP.has(name)) continue;
    const inner = newestChange(join(path, name), budget);
    if (inner === null) return null;
    if (inner > newest) newest = inner;
  }
  return newest;
}
const watchPath = (p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

// A job is only ever skipped when it asks to be: it lists what it watches (`watch`), and a run is
// passed over while nothing there has changed since the last one. A job with no `watch` always
// runs, whatever paths its task happens to mention, because most jobs are about something outside
// the camp's files (the web, mail, the date). Anything uncertain (no earlier report, a path that's
// gone, a folder too big to check) means run.
export function nothingChanged(job: Pick<Job, "watch" | "lastReport"> & { task?: string }, since?: string): boolean {
  if (!since || !job.lastReport || !job.watch?.length) return false;
  const at = new Date(since).getTime();
  if (!Number.isFinite(at) || aheadOf(since, new Date())) return false; // a date still to come (a clock since put right) says nothing about what's changed
  const budget = { left: WATCH_MAX_ENTRIES };
  for (const p of job.watch) {
    const newest = newestChange(watchPath(p), budget);
    if (newest === null || newest > at) return false;
  }
  return true;
}

function jobWatch(input: unknown): Pick<Job, "watch"> {
  if (!Array.isArray(input)) return {};
  const watch = [...new Set(input.filter((p): p is string => typeof p === "string").map((p) => p.trim()).filter(Boolean))];
  return watch.length ? { watch } : {};
}

function jobCost(input: { model?: unknown; effort?: unknown; maxTurns?: unknown }): Pick<Job, "model" | "effort" | "maxTurns"> {
  const out: Pick<Job, "model" | "effort" | "maxTurns"> = {};
  if (typeof input.model === "string" && input.model.trim()) out.model = input.model.trim();
  if (typeof input.effort === "string" && (EFFORTS as string[]).includes(input.effort)) out.effort = input.effort as Effort;
  if (typeof input.maxTurns === "number" && Number.isFinite(input.maxTurns)) {
    out.maxTurns = Math.max(TURNS_MIN, Math.min(TURNS_MAX, Math.round(input.maxTurns)));
  }
  return out;
}

// A job saved by you, from mission control's form: a new one, or an edit, which keeps what the
// job has learned (when it last ran, what it last said). Your saving it is your say-so for its
// script. What isn't on the form (model, effort, turns) stays as the job had it, and so does the
// conversation it continues, while it's still set to continue one.
export function saveJobByHand(input: Record<string, unknown>): { job: Job } | { error: string } {
  return changingJobs(() => savedByHand(input));
}
function savedByHand(input: Record<string, unknown>): { job: Job } | { error: string } {
  const name = String(input.name ?? "").trim();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return { error: `Job names are lower-case words joined by dashes, like "morning-digest" (got '${name}').` };
  const schedule = String(input.schedule ?? "").trim();
  const task = String(input.task ?? "").trim();
  const jobs = loadJobs();
  const was = jobs.find((j) => j.name === name);
  const extras = jobExtras(input, name, jobs.map((j) => j.name));
  if ("error" in extras) return extras;
  if (!task && !extras.noAgent) return { error: "Say what the job should do." };
  const problem = scheduleProblem(schedule, extras.timezone);
  if (problem) return { error: problem };
  const watch = jobWatch(typeof input.watch === "string" ? input.watch.split(",") : input.watch);
  // How far a watch job has looked stays, while it watches the same things: something new to
  // watch is looked at from the start.
  const sameWatch = !!watch.watch && JSON.stringify(watch.watch) === JSON.stringify(was?.watch);
  const job: Job = {
    name, schedule, task: task || `Run the script and report what it prints.`,
    created: was?.created ?? new Date().toISOString(), enabled: was?.enabled ?? true,
    ...(was?.lastRun ? { lastRun: was.lastRun } : {}), ...(was?.lastReport ? { lastReport: was.lastReport } : {}), ...(was?.lastReportAt ? { lastReportAt: was.lastReportAt } : {}),
    ...(sameWatch && was?.seenUpTo ? { seenUpTo: was.seenUpTo } : {}),
    ...(was?.ahead ? { ahead: was.ahead } : {}), ...(was?.handedBack ? { handedBack: was.handedBack } : {}),
    ...(was?.project ? { project: was.project } : typeof input.project === "string" && input.project && input.project !== "general" ? { project: input.project } : {}),
    ...jobCost({ model: input.model ?? was?.model, effort: input.effort ?? was?.effort, maxTurns: input.maxTurns ?? was?.maxTurns }),
    ...watch, ...extras,
    ...(extras.conversation === "same" && was?.thread ? { thread: was.thread } : {}),
  };
  approveScript(name, job.script);
  saveJobs(was ? jobs.map((j) => (j.name === name ? job : j)) : [...jobs, job]);
  return { job };
}

export const scheduleJob: Tool = {
  get def(): Tool["def"] { return { // built as it's asked for: the words are the active pack's
    name: "schedule_job",
    description:
      say("Schedule {an expedition} to run on its own, on time, while the user's outpost is running. ") +
      "Each run starts fresh with only `task` to go on, so make it self-contained: what " +
      "to check or produce, where to save it, and what counts as worth reporting (with " +
      "`conversation: 'same'` its runs are replies in one conversation instead, and each has the " +
      "earlier ones to go on). Runs cannot " +
      "use the shell. The user confirms every new job. Schedules: 'every 30m', 'every 2h', " +
      "'daily 08:00', 'weekdays 08:00', or a standard 5-field cron line ('*/15 9-17 * * 1-5'); at " +
      "most every 5 minutes, in local time unless `timezone` says otherwise. A job may have a " +
      "`script`: one shell command run before each run, whose output is added to the task (and when " +
      "it prints nothing, the run is skipped at no cost), so use it to fetch or check the facts " +
      "a run starts from. The user sees the script and approves it with the job.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "kebab-case, e.g. 'morning-brief'" },
        schedule: { type: "string", description: "'every 30m', 'every 2h', 'daily 08:00', 'weekdays 08:00', or a cron line: 'minute hour day-of-month month day-of-week'." },
        timezone: { type: "string", description: "Optional: the IANA time zone the schedule's time of day is read in, e.g. 'Europe/London'. Default: the user's own." },
        task: { type: "string" },
        model: { type: "string", description: "Optional: a cheaper model for this job (otherwise the defaults for jobs)." },
        effort: { type: "string", enum: [...EFFORTS], description: "Optional: how hard this job thinks (default: low)." },
        maxTurns: { type: "number", description: `Optional: turn cap for this job (${TURNS_MIN}–${TURNS_MAX}; default: 12).` },
        watch: { type: "array", items: { type: "string" }, description: "Optional: files or folders this job watches. When set, a run is skipped while nothing in them has changed since the last run. Only for jobs whose whole subject is those files; leave it out for anything that depends on the web, mail, the date or the time." },
        script: { type: "string", description: "Optional: a shell command run before each run, in the outpost's folder (2 minutes at most). Its output is added to the task. No output, or the exit code in skip_exit, means nothing to do: the run is skipped and no model is called. Any other failure is reported." },
        no_agent: { type: "boolean", description: "Optional, with script: the script is the whole job. Its output is the report, word for word, and no model is called." },
        skip_exit: { type: "number", description: "Optional, with script: the exit code (1-255) by which the script says there's nothing to do this time." },
        context_from: { type: "array", items: { type: "string" }, description: "Optional: names of other jobs whose latest report this job's run is given (a digest job reading what a collector job found, say)." },
        conversation: { type: "string", enum: ["each", "same"], description: "Optional: where its runs happen. 'each' (the default): a new conversation each run, with only its last report carried over. 'same': every run is a reply in one conversation the user can open and answer in, so a run has the earlier runs to build on. Use 'same' for work that goes on from run to run (a log, a long piece of work done a step at a time); not with no_agent." },
      },
      required: ["name", "schedule", "task"],
    },
  }; },
  run: async (input) => {
    const { name, schedule, task, model, effort, maxTurns, watch } = input;
    if (campMode.unattended) { wouldHaveAsked("tool", `Schedule the job "${name}": ${task}`); return "A run with nobody at the page can't create jobs."; }
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return `Job names must be kebab-case (got '${name}').`;
    const extras = jobExtras(input, name, loadJobs().map((j) => j.name));
    if ("error" in extras) return extras.error;
    const problem = scheduleProblem(schedule, extras.timezone);
    if (problem) return problem;
    const cost = { ...jobCost({ model, effort, maxTurns }), ...jobWatch(watch), ...extras };
    const existing = loadJobs().some((j) => j.name === name);
    const ok = await ask({
      kind: "job",
      // A yes approves the script to run unattended, so it's taken only from this machine (refusedFromAway).
      ...(extras.script ? { standing: "A job with a script is approved" } : {}),
      title: `⏰ ${existing ? "Replace" : "New"} scheduled job "${name}" (${schedule}${extras.timezone ? `, ${extras.timezone}` : ""}):`,
      body: [
        task,
        cost.watch && `Skipped while nothing changes in: ${cost.watch.join(", ")}`,
        // The script word for word: saying yes is what lets it run unattended.
        extras.script && `${extras.noAgent ? "Runs this command each time, and reports what it prints (no model is called)" : "Runs this command first, each time, and adds what it prints to the task"}:\n\n    ${extras.script.replace(/\n/g, "\n    ")}` +
          (extras.skipExit !== undefined ? `\n\nExit code ${extras.skipExit} from it means nothing to do.` : ""),
        extras.contextFrom && `Given the latest report from: ${extras.contextFrom.join(", ")}`,
        extras.conversation === "same" && "Every run is a reply in the same conversation, which you can open from the job.",
      ].filter(Boolean).join("\n\n"),
    });
    if (ok.toLowerCase() !== "y") return "The user declined this job.";
    const project = currentProjectId();
    const job: Job = { name, schedule, task, created: new Date().toISOString(), enabled: true, ...cost, ...(project && project !== "general" ? { project } : {}) };
    // Read again: the answer can be minutes in coming, and meanwhile the watcher has marked runs
    // and other jobs may have been added or cancelled. What was approved is this job under this
    // name, so it takes that name's place if one is there now, and is added if not.
    changingJobs(() => {
      approveScript(name, job.script);
      const jobs = loadJobs();
      saveJobs(jobs.some((j) => j.name === name) ? jobs.map((j) => (j.name === name ? job : j)) : [...jobs, job]);
    });
    return `Scheduled "${name}" (${schedule}). It runs on schedule while the outpost is running.`;
  },
};

export const listJobs: Tool = {
  get def(): Tool["def"] { return {
    name: "list_jobs",
    description: say("List the {camp}'s scheduled jobs."),
    input_schema: { type: "object", properties: {} },
  }; },
  run: async () => describeJobs(),
};

export const cancelJob: Tool = {
  def: {
    name: "cancel_job",
    description: "Remove a scheduled job by name.",
    input_schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
  },
  run: async ({ name }) => {
    if (campMode.unattended) { wouldHaveAsked("tool", `Cancel the job "${name}"`); return "A run with nobody at the page can't cancel jobs."; }
    return changingJobs(() => {
      const jobs = loadJobs();
      if (!jobs.some((j) => j.name === name)) return `No job named "${name}".`;
      saveJobs(jobs.filter((j) => j.name !== name));
      approveScript(name); // a later job of the same name starts with nothing approved
      return `Cancelled "${name}".`;
    });
  },
};
