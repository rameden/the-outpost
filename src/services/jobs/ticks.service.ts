// What mission control does by the clock while it's up: scheduled jobs every tick, uploads and the
// feed file kept tidy, the morning brief, retros, debriefs, the skills curator and the night shift,
// and your pull requests read again. Nothing here runs until server.ts calls its start function.
import { emit } from "../run/events.service.js";
import { afterResume, enqueue, isRunning, onLostSlot, queuedJob, queuedWork, runningWork } from "../run/queue.service.js";
import { campClosing } from "../run/oplog.service.js";
import { claimSlot } from "./jobs.service.js";
import { dueJobs, runJob, claimScheduler, handBackLeftSlot, holderText, returnSlot, schedulerOwner, toInbox } from "./scheduler.service.js";
import { IDLE_FOR, lastAsked, nightDue, nightFailure, runNight } from "./nightshift.service.js";
import { prWatchOn, uploadKeepDays } from "../outposts/settings.service.js";
import { pruneUploads } from "../outposts/uploads.service.js";
import { tidyReports } from "../browser/reportkeeping.service.js";
import { freshPulls } from "../projects/pulls.service.js";
import { freshTeamPulls } from "../projects/teampulls.service.js";
import { markClosedTickets } from "../projects/donechats.service.js";
import { briefDue, writeBrief } from "../reports/brief.service.js";
import { debriefsDue, retrosDue, rulesReportsDue, runDebrief, runRetro, writeRulesReport } from "../reports/reports.service.js";
import { applyDue, memoryBrief, proposals } from "../memory/keeping.service.js";
import { checkpointIndex, flushIndex } from "../memory/searchindex.service.js";
import { installSkill, pendingDetails } from "../skills/forge.service.js";
import { curatorTick } from "../skills/curator.service.js";
import { w as word } from "../crew/words.service.js";
import { date } from "../../shared/dates.js";
import { isPaused } from "../../stores/pause.store.js";
import { pausedUntil } from "../../stores/limits.store.js";
import { trimFeed } from "../../stores/feed.store.js";
import { failed } from "../../stores/errlog.store.js";
import { Backoffs } from "../../utils/backoff.js";

const TICK_MS = 30_000;
// Every tick. Each due job is claimed before it's queued (claimJob stamps its last run, which
// moves its next run on), so whatever happens between here and the run starting, the same slot is
// never queued twice: not by the next tick, not by a watcher, not after a crash and restart.
// The slot goes with the work, into the queue file: if the camp closes or goes down before the run
// has finished, the next start hands the slot back (returnSlot) and the job runs then, once.
onLostSlot(returnSlot);
let wasPaused = false;
// You paused or resumed from the page: the tick needn't notice it a second time.
export const notePaused = (on: boolean) => { wasPaused = on; };
// While another process holds the scheduler lock, the log says which one, once per holder: "no
// job runs here because pid 4242 has the scheduler" should never have to be guessed.
let standingFor: string | null = null;
function standingBy() {
  const held = schedulerOwner();
  const key = held ? `${held.pid}:${held.since}` : "";
  if (key === standingFor) return;
  standingFor = key;
  if (held) console.log(`⏸  Scheduled jobs are run by ${holderText(held)}, which holds camp/scheduler.lock; this server stands by.`);
}
export function startJobTick() {
  wasPaused = isPaused();
  setInterval(jobTick, TICK_MS);
}
function jobTick() {
  try {
    // camp/PAUSE can come and go by hand: the page hears of it, and a pause lifted starts the queue again.
    if (isPaused() !== wasPaused) {
      wasPaused = !wasPaused;
      emit({ type: "changed", what: "pause" });
      if (!wasPaused) afterResume();
    }
    if (campClosing()) return; // nothing is handed out to a queue that won't start it
    if (!claimScheduler("ui")) { standingBy(); return; } // `npm run watch` already has the jobs
    standingFor = null;
    handBackLeftSlot(); // a background watcher died part-way through a job: it runs once more here
    for (const due of dueJobs()) {
      if (queuedJob(due.name)) continue;
      const claim = claimSlot(due.name);
      if (claim) enqueue({ label: `job:${claim.job.name}`, job: claim.slot, run: (signal, id, steering) => runJob(claim.job, signal, id, { claimed: claim.slot, steering }) });
    }
  } catch (e: any) {
    failed("scheduled jobs", e); // a timer has nobody to catch for it: one bad tick mustn't end the camp
  }
}

// Uploads nothing uses any more are deleted once they're as old as you said (Settings → General),
// a little after start-up and then once a day. Never, unless you set a number of days.
function tidyUploads() {
  const days = uploadKeepDays();
  if (!days) return;
  try {
    const gone = pruneUploads(days);
    if (gone.batches) console.log(`🧹 Cleared ${gone.files} upload${gone.files === 1 ? "" : "s"} nothing uses any more (older than ${days} days).`);
  } catch (e: any) { failed("clearing uploads", e); }
}
export function startUploadTidy() {
  setTimeout(tidyUploads, 60_000).unref();
  setInterval(tidyUploads, 24 * 3_600_000).unref();
}

// Bug reports this outpost has had for 90 days are deleted, unless a ticket or a conversation still
// refers to one (reportkeeping.service.ts, which says what went in the feed): a little after
// start-up and then once a day, and never from inside a save or a listing.
function tidyOldReports() {
  try {
    if (tidyReports().unsure) console.log("🧹 Couldn't work out which bug reports are still referred to, so none was deleted for its age this time.");
  } catch (e: any) { failed("clearing old bug reports", e); }
}
export function startReportTidy() {
  setTimeout(tidyOldReports, 90_000).unref();
  setInterval(tidyOldReports, 24 * 3_600_000).unref();
}

// The feed file is trimmed at start-up; a camp that stays up for weeks checks now and then too.
export function startFeedTrim() {
  setInterval(() => { trimFeed(); }, 6 * 3_600_000).unref();
}

// Keep the search index's WAL truncated (and migrate/compact if needed) shortly after start-up
// and every 6 hours while the camp stays up. Does nothing if no index exists yet.
export function startIndexTidy() {
  const tidy = () => { try { flushIndex(); checkpointIndex({ compact: true }); } catch (e: unknown) { failed("search index tidy", e); } };
  setTimeout(tidy, 30_000).unref();
  setInterval(tidy, 6 * 3_600_000).unref();
}

// ---------- What the camp does unasked: the morning brief and the weekly retro ----------
// Both are worked out from the record (brief.service.ts, retro.ts). The brief calls no model; the retro
// makes one small call per project per week, and only proposes: you approve what's kept.
export const memoryNow = () => { try { return memoryBrief(); } catch { return undefined; } };
export const waitingOnYou = () => { try { return { memory: proposals().length, skills: pendingDetails().length }; } catch { return { memory: 0, skills: 0 }; } };
let briefing = false;
let retroing = false;
// A ticket's debrief (debrief.ts): one small call when it's done, which only proposes too.
let debriefing = false;
// One that couldn't be done is still due on the next tick, a minute later, and a retro or a debrief
// has been paid for by the time it fails to be written. So each waits before it's tried again: an
// hour, then twice as long each time, a day at most.
export const unaskedWaits = new Backoffs(3_600_000, 24 * 3_600_000);
function putOff(key: string, what: string, e: unknown) {
  unaskedWaits.failed(key);
  failed(what, e);
}
// The plan's limit running out part-way through a retro or a debrief isn't the work's fault, and
// neither starts while it's used up: they go on at the reset, with no wait on top. (The brief and
// the rules report ask no such leave: they're written during a limit too, so they always wait.)
function putOffAsked(key: string, what: string, e: unknown) {
  if (pausedUntil()) failed(what, e);
  else putOff(key, what, e);
}
const lessonsLine = (n: number) => (n ? ` ${n} ${n === 1 ? "lesson is" : "lessons are"} waiting for your say in Settings, Memory.` : "");
let nighting = false;
export function startUnasked() {
  setInterval(unaskedTick, 60_000).unref();
}
export function unaskedTick() { // (exported for its test)
  try {
    // Level-2 memory changes whose 24 hours are up, unless you said no (keeping.service.ts). No model, a few file reads.
    try { applyDue(Date.now(), { installSkill }); } catch (e) { failed("memory changes due", e); }
    const brief = `brief:${date(new Date())}`;
    if (!briefing && !isPaused() && briefDue() && !unaskedWaits.waiting(brief)) {
      briefing = true;
      void writeBrief({ running: isRunning, waiting: waitingOnYou(), memory: memoryNow(), announce: true })
        .then(() => unaskedWaits.succeeded(brief), (e) => putOff(brief, "morning brief", e)).finally(() => { briefing = false; });
    }
    if (!retroing && !pausedUntil() && !isPaused()) {
      // (Each of these looks at files of its own: one that can't be read is told of, and the rest still go.)
      let due: ReturnType<typeof retrosDue> = [];
      const key = (r: { id: string; week: string }) => `retro:${r.id}:${r.week}`;
      try { due = retrosDue().filter((r) => !unaskedWaits.waiting(key(r))); } catch (e) { failed("retro", e); }
      if (due.length) {
        retroing = true;
        void (async () => {
          for (const r of due) {
            if (pausedUntil() || isPaused()) return; // since the last one: the rest are still due after it
            await runRetro(r.id, r.week).then(() => unaskedWaits.succeeded(key(r)), (e) => putOffAsked(key(r), "retro", e));
          }
        })().finally(() => { retroing = false; });
      }
    }
    // The weekly Rules report, with the retros (no model: a few file reads).
    try {
      for (const week of rulesReportsDue()) {
        const key = `rules:${week}`;
        if (unaskedWaits.waiting(key)) continue;
        try { writeRulesReport(week); unaskedWaits.succeeded(key); } catch (e) { putOff(key, "rules report", e); }
      }
    } catch (e) { failed("rules report", e); }
    if (!debriefing && !pausedUntil() && !isPaused()) {
      const id = (d: { key: string; tracker?: string }) => `debrief:${d.tracker ?? ""}:${d.key}`;
      let due: ReturnType<typeof debriefsDue> = [];
      try { due = debriefsDue().filter((d) => !unaskedWaits.waiting(id(d))); } catch (e) { failed("debriefs", e); }
      if (due.length) {
        debriefing = true;
        void (async () => {
          for (const one of due) {
            if (pausedUntil() || isPaused()) return;
            try {
              const d = await runDebrief(one.key, undefined, undefined, one.tracker);
              unaskedWaits.succeeded(id(one));
              emit({ type: "notice", who: "Tickets", emoji: "🎫", depth: 0, text: `${one.key} is debriefed: how the ${word("crew")} did on it is on the ticket.${lessonsLine(d.proposed.length)}` });
            } catch (e: any) { putOffAsked(id(one), `debrief ${one.key}`, e); }
          }
        })().finally(() => { debriefing = false; });
      }
    }
    // The skills curator (curator.service.ts): a look over the crew's own skills when the camp is idle and
    // the last look is old enough. It archives, never deletes, and says what it moved.
    if (!pausedUntil()) {
      const pass = curatorTick(Date.now(), { busy: runningWork().size > 0 || queuedWork().length > 0 || retroing || debriefing || nighting, asked: lastAsked(), idleFor: IDLE_FOR });
      if (pass?.archived.length) toInbox(`Skills archived (${date(pass.at)})`,
        `Nobody had used ${pass.archived.length === 1 ? "this skill" : "these skills"} in a while, so ${pass.archived.length === 1 ? "it's" : "they're"} in the archive now (skills/_archive). Nothing was deleted: restore from Settings → Skills.\n\n${pass.archived.map((k) => `- ${k}`).join("\n")}`);
    }
    // The night shift (nightshift.service.ts): off unless switched on, and only when nothing else is going on.
    if (!nighting && !isPaused() && nightDue(new Date(), { busy: runningWork().size > 0 || queuedWork().length > 0 || retroing || debriefing })) {
      nighting = true;
      void runNight().catch(nightFailed).finally(() => { nighting = false; });
    }
  } catch (e: any) {
    failed("brief and retro", e);
  }
}
// A night shift that couldn't finish (its record can't be written, most likely) says so on the page,
// not only in errors.jsonl; it's tried again at most NIGHT_TRIES times a night (nightshift.service.ts).
// After the last try the inbox has it too, if the inbox can be written.
export function nightFailed(e: unknown) {
  failed("night shift", e);
  try {
    const { text, last } = nightFailure(e);
    emit({ type: "notice", who: "Night shift", emoji: "🌙", depth: 0, text });
    if (last) try { toInbox(`Night shift didn't finish (${date(Date.now())})`, text); } catch { /* the page has it */ }
  } catch (err) { failed("night shift notice", err); }
}
// Your pull requests, and your teammates' open ones, are read again every minute while the watch
// is on (the same switch as prs.ts), so what's new on them reaches the Activity page soon after it
// happens. Each read is one search query to GitHub; a read is skipped if one went out just before.
// Conversations whose ticket has closed are marked done (donechats.service.ts), every five minutes.
export function startDoneWatch() {
  const round = () => { void markClosedTickets().catch((e) => failed("done chats", e)); };
  setInterval(round, 5 * 60_000).unref();
  setTimeout(round, 45_000).unref();
}
export function startPullRefresh() {
  const read = () => { if (prWatchOn()) { void freshPulls(50_000).catch(() => { /* next time */ }); void freshTeamPulls(50_000).catch(() => {}); } };
  setInterval(read, 60_000).unref();
  setTimeout(read, 25_000).unref();
}
