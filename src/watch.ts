// The watch: runs scheduled jobs when mission control isn't open. Most people never run this by
// hand: an open outpost runs its own jobs, and `npm run watch:install` covers the rest.
//   npm run watch                    keep running; check for due jobs every 30 seconds
//   npm run watch -- --once          run whatever is due now, then exit (for cron or launchd)
//   npm run watch -- --run <name>    run one job right now, due or not (to try it out)
//   npm run watch:install [-- Work]  (macOS) run an outpost's due jobs in the background every
//                                    minute, even while it's closed; npm run watch:uninstall
//                                    [-- Work] removes that one (src/services/jobs/watcher.service.ts, one per outpost)
// Mission control (`npm run ui`) runs jobs too. Only one of them runs jobs at a time (a lock in
// camp/scheduler.lock), so it's safe to have both going.

import { rl } from "./tools/tools.tool.js";
import { attachConsole } from "./services/run/events.service.js";
import { CREW } from "./services/crew/crew.service.js";
import { say, w } from "./services/crew/words.service.js";
import { claimSlot, loadJobs } from "./services/jobs/jobs.service.js";
import { isPaused, pausedNote } from "./stores/pause.store.js";
import { claimScheduler, dropWatchSlot, dueJobs, handBackLeftSlot, holderText, keepWatchSlot, runJob, schedulerOwner } from "./services/jobs/scheduler.service.js";
import { logSaysLast, rotateWatchLog, watchLog } from "./services/jobs/watcher.service.js";
import { failed } from "./stores/errlog.store.js";
import { clearRecordOnExit } from "./services/run/procs.service.js";
import { finishIndex } from "./services/memory/searchindex.service.js";
import { holdLater } from "./utils/later.js";

const TICK_MS = 30_000;
attachConsole(() => ({ lead: CREW.quartermaster.name, back: w("back"), say }));
clearRecordOnExit();

// Mission control (or another watcher) may already be running jobs: then this one stands by.
let standingBy = false;
async function runDue() {
  if (!claimScheduler("watch")) {
    if (!standingBy) {
      const held = schedulerOwner();
      const who = held?.owner === "ui" ? w("Hq") : "Another watcher";
      const line = `⏸  ${who} is running the scheduled jobs${held ? ` (${holderText(held)} holds camp/scheduler.lock)` : ""}; standing by.`;
      if (!logSaysLast(line, watchLog(process.cwd()))) console.log(line);
    }
    standingBy = true;
    return;
  }
  standingBy = false;
  // A slot an earlier watcher died part-way through is handed back first, so it's due again below.
  handBackLeftSlot();
  // One at a time. Each is claimed first (its next run time moves on before it starts), so a second
  // watcher never runs the same slot. The slot is kept on disk while it runs (camp/watch-slot.json),
  // so if this watcher dies part-way, the next start runs it once more.
  for (const due of dueJobs()) {
    const claim = claimSlot(due.name);
    if (!claim) continue;
    keepWatchSlot(claim.slot);
    try { await runJob(claim.job, undefined, undefined, { claimed: claim.slot }); } finally { dropWatchSlot(claim.slot); }
  }
}

async function main() {
  holdLater(); // first, whichever way it was started: an update may move the checkout while a job runs
  rotateWatchLog(watchLog(process.cwd()));
  const args = process.argv.slice(2);
  const runIdx = args.indexOf("--run");
  if (runIdx >= 0) {
    const job = loadJobs().find((j) => j.name === args[runIdx + 1]);
    if (!job) console.log(`No job named "${args[runIdx + 1]}".`);
    else if (isPaused()) console.log(`⏸  ${pausedNote()}`);
    else await runJob(job, undefined, undefined, { asked: true });
    return;
  }
  if (args.includes("--once")) return runDue();

  const jobs = loadJobs();
  console.log(`🔭 Watching ${jobs.length} job${jobs.length === 1 ? "" : "s"}. Ctrl+C to stop.`);
  for (;;) {
    // One bad pass (a file it couldn't read or write) mustn't end the watcher: try again next tick.
    try { await runDue(); } catch (e) { failed("scheduled jobs", e); console.error(e); }
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
}

main()
  .catch((e) => console.error(e))
  .finally(async () => {
    rl.close();
    if (!process.argv.includes("--once") && !process.argv.includes("--run")) return;
    await finishIndex(); // one a job's search started building: left half made, the next pass would start it again
    process.exit(0);
  });
