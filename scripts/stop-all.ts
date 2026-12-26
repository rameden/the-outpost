// Stops every Outpost running on this machine: the desktop app, the star chart and every outpost's
// server (Tosche Station and those in ~/Outposts), however each was started.
//
//   npm run stop               stop them all
//   npm run stop -- --dry-run  only say what would be stopped
//
// An outpost's server is found by the port it's set to and by the claim it holds on its folder
// (running.service.ts), so one that isn't listening yet, or listens on another port, is stopped too.
// Only what can be shown to be Outpost's is stopped: another program on one of those ports is named
// and left running.
//
// Each gets SIGTERM first, which they all take as a clean shut-down (the desktop app quits without
// asking, the chart stops the outposts it started); what is still there after a while gets SIGKILL.
// What a launchd job (KeepAlive) or a systemd user service (Restart=always) keeps running comes back:
// that is said at the end.
import { HUB_PORT } from "../src/services/outposts/hub.service.ts";
import { appsAmong, jobsRunning, look, serversAmong } from "../src/services/outposts/running.service.ts";
import { outposts } from "./outpost.ts";

const dryRun = process.argv.includes("--dry-run");
const WAIT_MS = 10_000;
const APP_WAIT_MS = 25_000; // the app gives its chart 20s to stop its outposts (STOP_WAIT, desktop/keeping.ts)

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function stop(targets: Map<number, string>, waitMs: number) {
  for (const [pid, what] of targets) {
    console.log(`${dryRun ? "Would stop" : "Stopping"} ${what}, pid ${pid}.`);
    if (!dryRun) { try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ } }
  }
  if (dryRun) return;
  const until = Date.now() + waitMs;
  while (Date.now() < until && [...targets.keys()].some(alive)) await new Promise((r) => setTimeout(r, 250));
  for (const [pid, what] of targets) {
    if (!alive(pid)) continue;
    console.log(`${what} didn't stop in ${waitMs / 1000}s: killing pid ${pid}.`);
    try { process.kill(pid, "SIGKILL"); } catch { /* gone just now */ }
  }
}

// The desktop app goes first: it stops the chart it started, which stops its outposts, in order.
// Then whatever is still running (a chart or outpost started elsewhere) is stopped directly.
const apps = new Map(appsAmong(look()).map((pid) => [pid, "the desktop app"] as [number, string]));
await stop(apps, APP_WAIT_MS);
const seen = look();
const { found: rest, left } = serversAmong(seen, Number(process.env.HUB_PORT ?? HUB_PORT), outposts());
await stop(rest, WAIT_MS);
if (!seen.listeners) console.log("Note: neither lsof nor ss is here to say what listens on a port, so only outposts that hold a claim on their folder could be found. A star chart, if one is running, is still running: stop it where it was started, or install lsof and run this again.");
if (!apps.size && !rest.size) console.log(seen.listeners && !left.length ? "No Outpost is running." : "Nothing that could be shown to be Outpost's was found.");
else if (!dryRun) console.log("Stopped.");
for (const { pid, port, command } of left) console.log(`Note: pid ${pid} is on port ${port}, which is one of Outpost's, but couldn't be shown to be Outpost's, so it was left running${command ? `: ${command.slice(0, 200)}` : "."}`);

// Jobs that start the chart or an outpost again as soon as it stops (scripts/keep/).
const jobs = jobsRunning();
for (const { job, keeps } of jobs.launchd) console.log(`Note: the launchd job ${job} is loaded and will start ${keeps} again. To stop it: launchctl bootout gui/$(id -u)/${job}`);
for (const { job, keeps } of jobs.systemd) console.log(`Note: the systemd service ${job} is running and will start ${keeps} again. To stop it: systemctl --user stop ${job}`);
