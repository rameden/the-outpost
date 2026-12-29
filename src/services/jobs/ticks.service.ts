// What mission control does by the clock while it's up: scheduled jobs every tick, uploads and the
// feed file kept tidy, the morning brief, retros, debriefs, the skills curator and the night shift,
// and your pull requests read again. Nothing here runs until server.ts calls its start function.
import { emit } from "../run/events.service.js";
import { afterResume, besideWork, enqueue, isRunning, onLostSlot, queuedJob, queuedWork, runningWork } from "../run/queue.service.js";
import { campClosing } from "../run/oplog.service.js";
import { commandsLeft, sweepForeground } from "../run/foreground.service.js";
import { describeLeft, listProcs, stillLeft, sweepOrphans } from "../run/procs.service.js";
import { claimSlot, isDue, loadJobs } from "./jobs.service.js";
import { cutOffHere, dueJobs, jobModel, runJob, claimScheduler, handBackLeftSlot, holderText, returnSlot, sayWaiting, schedulerOwner, toInbox } from "./scheduler.service.js";
import { IDLE_FOR, lastAsked, nightDue, nightFailure, nightHeld, runNight, watchNight } from "./nightshift.service.js";
import { restartTick, type RestartHeld } from "./nightrestart.service.js";
import { catchingUp, catchUpTick } from "./nightcatchup.service.js";
import { terminalAtWork } from "../outposts/term.service.js";
import { packagesInDoubt } from "../outposts/update.service.js";
import { CODE_ROOT } from "../../config/paths.js";
import { prWatchOn, uploadKeepDays } from "../outposts/settings.service.js";
import { pruneUploads } from "../outposts/uploads.service.js";
import { BUSY, scanFeed } from "../outposts/uploadrefs.service.js";
import { tidyReports } from "../browser/reportkeeping.service.js";
import { freshPulls } from "../projects/pulls.service.js";
import { freshTeamPulls } from "../projects/teampulls.service.js";
import { markClosedTickets } from "../projects/donechats.service.js";
import { briefDue, writeBrief } from "../reports/brief.service.js";
import { debriefProject, debriefsDue, retrosDue, rulesReportsDue, runDebrief, runRetro, writeRulesReport } from "../reports/reports.service.js";
import { applyDue, memoryBrief, proposals, sayUnseen } from "../memory/keeping.service.js";
import { checkpointIndex, flushIndex } from "../memory/searchindex.service.js";
import { installSkill, pendingDetails } from "../skills/forge.service.js";
import { curatorTick } from "../skills/curator.service.js";
import { w as word } from "../crew/words.service.js";
import { date } from "../../shared/dates.js";
import { isPaused } from "../../stores/pause.store.js";
import { pausedUntil } from "../../stores/limits.store.js";
import { trimFeed } from "../../stores/feed.store.js";
import { newlyStuck, type Tidy } from "../../stores/tidysaid.store.js";
import { failed } from "../../stores/errlog.store.js";
import { smallHeldUntil, smallOutOfMoney } from "../../providers/small.provider.js";
import { ProviderError } from "../../providers/providers.provider.js";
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
// While another process holds the scheduler lock, the feed and the log say which one, once per
// holder: "no job runs here because pid 4242 has the scheduler" should never have to be guessed.
let standingFor: string | null = null;
function standingBy() {
  const held = schedulerOwner();
  const key = held ? `${held.pid}:${held.since}` : "";
  if (key === standingFor) return;
  standingFor = key;
  if (!held) return;
  console.log(`⏸  Scheduled jobs are run by ${holderText(held)}, which holds camp/scheduler.lock; this server stands by.`);
  emit({ type: "notice", who: "Scheduled jobs", emoji: "⏰", depth: 0, text: `Scheduled jobs are being run by ${holderText(held)}, not from here, for as long as it holds the scheduler's lock. What they report still lands in the inbox.` });
}
// A job that comes due while the outpost is closing isn't started (the queue wouldn't run it). It
// says so once: it's still due, and whoever runs the jobs next (the next start, or a background
// watcher) starts it. Not while a pause or the plan's limit holds everything, which has said so
// itself, nor while another process has the jobs.
const closingSaid = new Set<string>();
function sayClosing() {
  if (isPaused() || pausedUntil()) return;
  const held = schedulerOwner();
  if (held && held.pid !== process.pid) return;
  for (const job of loadJobs()) {
    if (closingSaid.has(job.name) || cutOffHere.has(job.name) || !isDue(job)) continue; // (one the close cut off was started, and has said so)
    closingSaid.add(job.name);
    sayWaiting(job.name, "came due while the outpost was closing, so it wasn't started. It's still due, and starts when the jobs are next run.");
  }
}
// A job that comes due again while its last run is still going (or waiting its turn) is left for
// when that has ended, and says so once for that run, not on every tick until it ends; and once a
// day at most, or a job that always outlasts its interval would add a line for every run for good.
// Which run it was said of is kept here and not on file: a run's id means nothing to the next process.
const STILL_AGAIN_MS = 24 * 3_600_000;
const stillSaid = new Map<string, { run: string; at: number }>();
function sayStillGoing(name: string) {
  const label = `job:${name}`;
  const running = [...runningWork().values()].find((w) => w.label === label);
  const going = running ?? queuedWork().find((w) => w.label === label);
  const run = going?.id ?? "";
  const said = stillSaid.get(name);
  if (said && (said.run === run || Math.abs(Date.now() - said.at) < STILL_AGAIN_MS)) return;
  stillSaid.set(name, { run, at: Date.now() });
  sayWaiting(name, running ? "came due again before its last run had ended. It runs once more when that has."
    : "came due again while its last run was still waiting its turn. It runs once more when that one has ended.");
}
export function startJobTick() {
  wasPaused = isPaused();
  setInterval(jobTick, TICK_MS);
}
export function jobTick() { // (exported for its test)
  try {
    // camp/PAUSE can come and go by hand: the page hears of it, and a pause lifted starts the queue again.
    if (isPaused() !== wasPaused) {
      wasPaused = !wasPaused;
      emit({ type: "changed", what: "pause" });
      if (!wasPaused) afterResume();
    }
    if (campClosing()) { sayClosing(); return; } // nothing is handed out to a queue that won't start it
    if (!claimScheduler("ui")) { standingBy(); return; } // `npm run watch` already has the jobs
    standingFor = null;
    handBackLeftSlot(); // a background watcher died part-way through a job: it runs once more here
    for (const due of dueJobs()) {
      if (queuedJob(due.name)) { sayStillGoing(due.name); continue; }
      const claim = claimSlot(due.name);
      if (claim) enqueue({ label: `job:${claim.job.name}`, job: claim.slot, model: () => jobModel(claim.job), run: (signal, id, steering) => runJob(claim.job, signal, id, { claimed: claim.slot, steering }) });
    }
  } catch (e: any) {
    failed("scheduled jobs", e); // a timer has nobody to catch for it: one bad tick mustn't end the camp
  }
}

// What an outpost that went down left running (procs.service.ts, foreground.service.ts), looked at
// again every minute after server.ts has swept it at start: a stop that didn't take is tried
// again, and a terminal or a headless run killed meanwhile has left its own. What can't be stopped
// or told from something else is said in the feed, once for each.
const leftSaid = new Set<string>();
export function sayLeftBehind(): void { // (exported for its test)
  const left = [
    ...stillLeft().map((k) => ({ key: `${k.id}:${k.pid ?? ""}:${k.fate}`, command: k.command, note: `${describeLeft(k)}. The Terminal pane lists it until it's gone or you take it off` })),
    ...commandsLeft().map((c) => ({ key: `${c.key}:${c.how}`, command: c.command, note: c.how === "unstopped"
      ? `it was still running when the outpost restarted, and wouldn't stop: something in its process group (${c.pid}) is still there, and it's tried again every minute`
      : `it may still be running: the outpost went down with it, and what has its process group's number now (${c.pid}) can't be told from something else, so it has been left alone` })),
  ];
  for (const k of left) {
    if (leftSaid.has(k.key)) continue;
    leftSaid.add(k.key);
    emit({ type: "notice", who: "Left running", emoji: "⚠️", depth: 0, text: `${k.command.split("\n")[0]!.slice(0, 120)}: ${k.note}.` });
  }
}
export function startLeftoverSweeps(): void {
  try { sayLeftBehind(); } catch (e) { failed("saying what was left running", e); } // (the sweeps start whatever it was)
  setInterval(() => {
    void Promise.all([sweepOrphans(), sweepForeground()]).then(([procs, commands]) => {
      const n = procs + commands;
      if (n) console.log(`🧹 Stopped ${n} process${n === 1 ? "" : "es"} an outpost that went down had left running.`);
      sayLeftBehind();
    }).catch((e) => failed("stopping what was left running", e));
  }, 60_000).unref();
}

// A clean-up that can't tell what's safe to delete says so in the feed, with the file and why: once,
// not every day, until it can again or it's another reason. (One that only met a file as it was being
// written says nothing: the next day's settles it.)
function sayStuck(tidy: Tidy, why: string | undefined, text: string) {
  if (why?.includes(BUSY)) return;
  if (newlyStuck(tidy, why)) emit({ type: "notice", who: "Housekeeping", emoji: "🧹", depth: 0, text });
}

// Uploads nothing uses any more are deleted once they're as old as you said (Settings → General),
// a little after start-up and then once a day. Never, unless you set a number of days.
export async function tidyUploads() {
  const days = uploadKeepDays();
  if (!days) return;
  try {
    const gone = await pruneUploads(days);
    if (gone.batches) console.log(`🧹 Cleared ${gone.files} upload${gone.files === 1 ? "" : "s"} nothing uses any more (older than ${days} days).`);
    sayStuck("uploads", gone.unsure, `Unused uploads weren't all cleared. ${gone.unsure}`);
  } catch (e: any) { failed("clearing uploads", e); }
}
export function startUploadTidy() {
  setTimeout(tidyUploads, 60_000).unref();
  setInterval(tidyUploads, 24 * 3_600_000).unref();
}

// Bug reports this outpost has had for 90 days are deleted, unless a ticket or a conversation still
// refers to one (reportkeeping.service.ts, which says what went in the feed): a little after
// start-up and then once a day, and never from inside a save or a listing.
export async function tidyOldReports() {
  try {
    await scanFeed(); // (the feed and its archive read a piece at a time, so the sweep has only what's new to read)
    const { unsure } = tidyReports();
    sayStuck("reports", unsure, `Couldn't work out which bug reports are still referred to, so none is deleted for its age until this is put right: ${unsure}.`);
  } catch (e: any) { failed("clearing old bug reports", e); }
}
export function startReportTidy() {
  setTimeout(() => void tidyOldReports(), 90_000).unref();
  setInterval(() => void tidyOldReports(), 24 * 3_600_000).unref();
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
// neither starts while it's used up: they go on at the reset, with no wait on top. The same for a
// weekly limit on the one model small jobs go to (small.provider.ts: smallHeldUntil), and for a
// provider that's out of money with no other to go to (smallOutOfMoney), which is tried again every few
// hours. (The brief and the rules report ask no such leave: they're written during a limit too, so
// they always wait.)
const smallWaits = (project?: string) => !!smallHeldUntil(project) || smallOutOfMoney(project);
// Out of money is one error, however many retros and debriefs it stops and however long it lasts: what
// each provider said of it, until one of them is written again.
const spentTold = new Set<string>();
function putOffAsked(key: string, what: string, e: unknown, project?: string) {
  if (!smallWaits(project)) unaskedWaits.failed(key);
  if (e instanceof ProviderError && e.spent) {
    if (spentTold.has(e.message)) return;
    spentTold.add(e.message);
  }
  failed(what, e);
}
function wasWritten(key: string) {
  unaskedWaits.succeeded(key);
  spentTold.clear();
}
const lessonsLine = (n: number) => (n ? ` ${n} ${n === 1 ? "lesson is" : "lessons are"} waiting for your say in Settings, Memory.` : "");
let nighting = false;
export function startUnasked() {
  setInterval(unaskedTick, 60_000).unref();
}
export function unaskedTick() { // (exported for its test)
  try {
    // Level-2 memory changes whose 24 hours since you were shown them are up, unless you said no (keeping.service.ts). No model, a few file reads.
    try { applyDue(undefined, { installSkill }); } catch (e) { failed("memory changes due", e); }
    // And once in the feed, when held ones pile up with nobody to see them.
    try { sayUnseen(); } catch (e) { failed("memory changes waiting unseen", e); }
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
      try { due = retrosDue().filter((r) => !unaskedWaits.waiting(key(r)) && !smallWaits(r.id)); } catch (e) { failed("retro", e); }
      if (due.length) {
        retroing = true;
        void (async () => {
          for (const r of due) {
            if (pausedUntil() || isPaused()) return; // since the last one: the rest are still due after it
            if (smallWaits(r.id)) continue; // (another project's may go to a model that isn't held)
            await runRetro(r.id, r.week).then(() => wasWritten(key(r)), (e) => putOffAsked(key(r), "retro", e, r.id));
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
      try { due = debriefsDue().filter((d) => !unaskedWaits.waiting(id(d)) && !smallWaits(debriefProject(d))); } catch (e) { failed("debriefs", e); }
      if (due.length) {
        debriefing = true;
        void (async () => {
          for (const one of due) {
            if (pausedUntil() || isPaused()) return;
            if (smallWaits(debriefProject(one))) continue;
            try {
              const d = await runDebrief(one.key, undefined, undefined, one.tracker);
              wasWritten(id(one));
              emit({ type: "notice", who: "Tickets", emoji: "🎫", depth: 0, text: `${one.key} is debriefed: how the ${word("crew")} did on it is on the ticket.${lessonsLine(d.proposed.length)}` });
            } catch (e: any) { putOffAsked(id(one), `debrief ${one.key}`, e, debriefProject(one)); }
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
    // What holds it back is noted as it's seen, so a night that never starts can say why in the morning.
    const now = new Date();
    const held = isPaused() ? "paused" : nightHeld(now, { busy: runningWork().size > 0 || queuedWork().length > 0 || retroing || debriefing });
    if (!nighting) {
      try {
        const missed = watchNight(now, held);
        if (missed && !missed.seen) emit({ type: "notice", who: "Night shift", emoji: "🌙", depth: 0, text: missed.notes[0] });
      } catch (e) { failed("night shift", e); }
    }
    if (!nighting && held === null) {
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
// The nightly restart (nightrestart.service.ts): looked at every minute, off unless switched on.
// `restart` ends this process so that it's started again (server.ts).
export function startNightlyRestart(restart: () => void) {
  setInterval(() => { void restartTick({ going: goingNow, terminal: terminalAtWork, restart }).catch((e) => failed("nightly restart", e)); }, 60_000).unref();
}
// The nightly catch-up of the linked folders (nightcatchup.service.ts): looked at every minute, off
// unless switched on.
export function startNightlyCatchUp() {
  setInterval(() => { void catchUpTick().catch((e) => failed("nightly catch-up", e)); }, 60_000).unref();
}
// What a restart now would cut off, or come in the way of. A job that's due and about to be handed
// out counts as work waiting, and so does a night shift that's due.
export function goingNow(now = new Date()): RestartHeld | null { // (exported for its test)
  if (isPaused()) return "paused";
  if (runningWork().size || besideWork().size) return "runs";
  if (queuedWork().length || (!pausedUntil() && schedulerOwner()?.pid === process.pid && loadJobs().some((j) => isDue(j)))) return "queued";
  if (listProcs((p) => p.state === "running").length) return "commands";
  if (briefing || retroing || debriefing || nighting || nightDue(now) || catchingUp()) return "upkeep";
  if (packagesInDoubt(CODE_ROOT)) return "update"; // the star chart starts nothing on it until it's finished
  if (now.getTime() - lastAsked() < IDLE_FOR) return "asked";
  return null;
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
