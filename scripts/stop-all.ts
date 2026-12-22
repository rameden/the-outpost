// Stops every Outpost running on this machine: the desktop app, the star chart and every outpost's
// server (Mae and those in ~/Outposts), however each was started.
//
//   npm run stop               stop them all
//   npm run stop -- --dry-run  only say what would be stopped
//
// An outpost's server is found by the port it's set to and by the claim it holds on its folder
// (claim.service.ts), so one that isn't listening yet, or listens on another port, is stopped too.
//
// Each gets SIGTERM first, which they all take as a clean shut-down (the desktop app quits without
// asking, the chart stops the outposts it started); what is still there after a while gets SIGKILL.
// An outpost kept alive by a launchd job (KeepAlive) or a systemd user service (Restart=always) comes
// back: that is said at the end.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { campFile } from "../src/config/paths.ts";
import { holderOf } from "../src/services/outposts/claim.service.ts";
import { HUB_PORT } from "../src/services/outposts/hub.service.ts";
import { outposts } from "./outpost.ts";

const dryRun = process.argv.includes("--dry-run");
const WAIT_MS = 10_000;
const APP_WAIT_MS = 25_000; // the app gives its chart 20s to stop its outposts (STOP_WAIT, desktop/main.ts)

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: "utf8" }).stdout ?? "";
const commandOf = (pid: number) => run("ps", ["-o", "command=", "-p", String(pid)]).trim();
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// The desktop app's main process: Outpost.app in /Applications, or the copy in desktop/dist.
function desktopApps(): number[] {
  return run("ps", ["-axo", "pid=,command="]).split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m && /\/Contents\/MacOS\/Outpost$/.test(m[2]))
    .map((m) => Number(m[1]));
}

const isNode = (pid: number) => /\bnode\b|tsx/.test(commandOf(pid));

// What listens on a port, if it's node (so nothing else that happens to hold the port is touched).
function nodeOn(port: number): number[] {
  return run("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"]).split("\n").filter(Boolean).map(Number).filter(isNode);
}

// The desktop app goes first: it stops the chart it started, which stops its outposts, in order.
// Then whatever is still listening (a chart or outpost started elsewhere) is stopped directly.
function servers(): Map<number, string> {
  const found = new Map<number, string>();
  const hubPort = Number(process.env.HUB_PORT ?? HUB_PORT);
  for (const pid of nodeOn(hubPort)) found.set(pid, `the star chart (:${hubPort})`);
  for (const o of outposts()) {
    for (const pid of nodeOn(o.port)) found.set(pid, `${o.name} (:${o.port})`);
    const has = holderOf(join(o.dir, campFile(".server.json")));
    // (A claim with no start time could name a process that only got the same pid since.)
    if (has?.start && !found.has(has.pid) && isNode(has.pid)) found.set(has.pid, `${o.name} (:${has.port})`);
  }
  return found;
}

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

const apps = new Map(desktopApps().map((pid) => [pid, "the desktop app"] as [number, string]));
await stop(apps, APP_WAIT_MS);
const rest = servers();
await stop(rest, WAIT_MS);
if (!apps.size && !rest.size) console.log("No Outpost is running.");
else if (!dryRun) console.log("Stopped.");

// launchd jobs that start an outpost again as soon as it stops (the remote-access ones).
const jobs = run("launchctl", ["list"]).split("\n").map((l) => l.split("\t")[2]?.trim()).filter((l): l is string => !!l && /outpostmae\.camp|outpost\.camp/i.test(l));
for (const job of jobs) console.log(`Note: the launchd job ${job} is loaded and will start its outpost again. To stop it: launchctl bootout gui/$(id -u)/${job}`);
// Their Linux twins: systemd user services (scripts/keep/service.sh).
const units = run("systemctl", ["--user", "list-units", "--type=service", "--state=active,activating", "--no-legend", "--plain"]).split("\n").map((l) => l.trim().split(/\s+/)[0]).filter((u): u is string => !!u && /outpostmae\.camp|outpost\.camp/i.test(u));
for (const unit of units) console.log(`Note: the systemd service ${unit} is running and will start its outpost again. To stop it: systemctl --user stop ${unit}`);
