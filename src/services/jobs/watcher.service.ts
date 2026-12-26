// The background watcher: a launchd agent, one per outpost, that runs the outpost's due jobs every
// minute while the outpost is closed (scripts/watch-agent.ts installs and removes it). These are
// the parts that decide things without running anything: each outpost's label, its log, the
// command and the plist, and whether this outpost has one installed (which the Scheduled jobs
// page asks, GET /api/jobs/background).
//
// Each watcher runs `src/watch.ts --once` in its outpost's own folder, so it reads that outpost's
// camp/ and .env, and takes that outpost's camp/scheduler.lock: while the outpost is open, its own
// server holds the lock and the watcher stands by; another outpost's watcher never sees it.
//
// Labels follow scripts/keep/outpost.sh's: app.outpostmae for Tosche Station (this checkout),
// app.outpostmae.<folder> for the others, with .watch on the end. The folder is the outpost's
// folder under ~/Outposts, which keeps the name it was made with, so renaming an outpost doesn't
// orphan its watcher. The checkout's earlier label (app.mae.watch, from when the app was called Mae)
// and the app's older names still count as its watcher, and installing its watcher replaces them.

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, renameSync, statSync } from "node:fs";
import { escapeMarkup as xml } from "../../utils/text.js";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { JOB_PREFIX, WATCH_ROLE } from "../../config/jobnames.js";
import { CODE_ROOT, campFile } from "../../config/paths.js";

export const MAE_WATCH_LABEL = `${JOB_PREFIX}.${WATCH_ROLE}`;
// What the checkout's watcher was called before, under the app's old names: still its watcher, replaced when it's installed again.
export const OLD_MAE_LABELS = ["app.mae.watch", "camp.guild.watch", "app.satchel.watch"];

const same = (a: string, b: string) => resolve(a) === resolve(b);
export const isMae = (dir: string, root = CODE_ROOT) => same(dir, root);

// The outpost's folder as a label part: "home-lab" stays, anything else odd becomes "-".
const labelPart = (dir: string) => basename(resolve(dir)).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "outpost";

export function watchLabel(dir: string, root = CODE_ROOT): string {
  return isMae(dir, root) ? MAE_WATCH_LABEL : `${JOB_PREFIX}.${labelPart(dir)}.${WATCH_ROLE}`;
}

// Every label that counts as this outpost's watcher: its own, and for Tosche Station the older ones.
export const watchLabels = (dir: string, root = CODE_ROOT) => [watchLabel(dir, root), ...(isMae(dir, root) ? OLD_MAE_LABELS : [])];

export const watchLog = (dir: string) => join(resolve(dir), campFile("watch.log"));

// The log is launchd's to write (it opens it for each run and hands it to the watch as its output),
// so nothing else limits it. Each watch looks at it as it starts: past WATCH_LOG_MAX it becomes
// watch.log.1, in place of the one before, and the next run starts a new one. So there's at most
// the last two, with the outpost open or closed. The run that moved it still writes to the old one.
// Only a run whose own output (`out`) is the log moves it: one you started in a terminal leaves it be.
export const WATCH_LOG_MAX = 1_000_000;
export function rotateWatchLog(log: string, max = WATCH_LOG_MAX, out = 1): boolean {
  try {
    const mine = fstatSync(out), st = statSync(log);
    if (mine.ino !== st.ino || mine.dev !== st.dev || st.size <= max) return false;
    renameSync(log, `${log}.1`);
    return true;
  } catch { return false; } // none yet, or it can't be moved: the watch runs all the same
}

// Is this line the last thing the log says? launchd starts a new watch every minute, so "standing
// by" would be written every minute the outpost is open. Only when `out` (this run's output) is
// the log: a terminal, or cron's mail, hasn't been told.
export function logSaysLast(line: string, log: string, out = 1): boolean {
  let fd: number | undefined;
  try {
    const mine = fstatSync(out), st = statSync(log);
    if (mine.ino !== st.ino || mine.dev !== st.dev) return false;
    const want = Buffer.from(`${line}\n`);
    const from = Math.max(0, st.size - want.length - 1); // and the newline before it, unless it's the first line
    const tail = Buffer.alloc(st.size - from);
    fd = openSync(log, "r");
    readSync(fd, tail, 0, tail.length, from);
    return from === 0 ? tail.equals(want) || tail.equals(Buffer.from(`\n${line}\n`)) : tail.equals(Buffer.from(`\n${line}\n`));
  } catch { return false; } finally { if (fd !== undefined) closeSync(fd); }
}

// Where launchd agents for this user live. CAMP_LAUNCH_AGENTS points it elsewhere (the tests do).
export const launchAgentsDir = (env: NodeJS.ProcessEnv = process.env) => env.CAMP_LAUNCH_AGENTS || join(homedir(), "Library", "LaunchAgents");
export const plistPath = (label: string, agents = launchAgentsDir()) => join(agents, `${label}.plist`);

export const sh = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

// What the agent runs, in a login shell (so node and claude are found as in your terminal): the
// watch, once, in the outpost's folder, with the code and its loader from this checkout, the way
// scripts/outpost.ts starts an outpost's server. tsx: the loader's file URL (import.meta.resolve).
export function watchCommand(dir: string, tsx: string, root = CODE_ROOT): string {
  const env = pathToFileURL(join(root, "scripts", "env.mjs")).href; // loads the outpost's own .env
  return `cd ${sh(resolve(dir))} && exec node --import ${sh(env)} --import ${sh(tsx)} ${sh(join(root, "src", "watch.ts"))} --once`;
}

export type WatchAgent = { label: string; command: string; log: string; env?: Record<string, string> };

export function watchPlist({ label, command, log, env = {} }: WatchAgent): string {
  const vars = Object.entries(env);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/zsh</string><string>-lc</string><string>${xml(command)}</string></array>
${vars.length ? `  <key>EnvironmentVariables</key>\n  <dict>\n${vars.map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join("\n")}\n  </dict>\n` : ""}  <key>StartInterval</key><integer>60</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

// The agent for this outpost, all of it. OUTPOSTS_DIR goes along when it's set, so the watch
// finds the outposts (and their projects) where you keep them.
export function watchAgent(dir: string, tsx: string, root = CODE_ROOT, env: NodeJS.ProcessEnv = process.env): WatchAgent {
  return {
    label: watchLabel(dir, root), command: watchCommand(dir, tsx, root), log: watchLog(dir),
    ...(env.OUTPOSTS_DIR ? { env: { OUTPOSTS_DIR: env.OUTPOSTS_DIR } } : {}),
  };
}

// Is a watcher installed for the outpost in this folder? Its plist is there, and (for the
// newer ones, which name the folder they run in) it runs here. Read-only: it looks at files and
// asks launchd nothing.
export function watcherInstalled(dir: string, root = CODE_ROOT, agents = launchAgentsDir()): boolean {
  return watchLabels(dir, root).some((label) => {
    const file = plistPath(label, agents);
    if (!existsSync(file)) return false;
    if (OLD_MAE_LABELS.includes(label)) return true; // these ran `npm run watch` in the checkout
    try { return readFileSync(file, "utf8").includes(xml(`cd ${sh(resolve(dir))} `)); } catch { return false; }
  });
}

// What to type to install it: from the checkout, naming the outpost unless it's Tosche Station.
export function installCommand(name: string, dir: string, root = CODE_ROOT): string {
  return `cd ${sh(root)} && npm run watch:install${isMae(dir, root) ? "" : ` -- ${sh(name)}`}`;
}

export type WatcherStatus = { on: boolean; command: string | null };

// For the Scheduled jobs page: on or not, and if not, how to turn it on (macOS only; elsewhere
// there's no installer, so no command).
export function watcherStatus(name: string, dir = process.cwd(), root = CODE_ROOT, platform: string = process.platform, agents = launchAgentsDir()): WatcherStatus {
  if (platform !== "darwin") return { on: false, command: null };
  const on = watcherInstalled(dir, root, agents);
  return { on, command: on ? null : installCommand(name, dir, root) };
}
