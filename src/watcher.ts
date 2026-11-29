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
// Labels follow the relay's (scripts/relay/outpost.sh): app.outpostmae for Mae (this checkout),
// app.outpostmae.<folder> for the others, with .watch on the end. The folder is the outpost's
// folder under ~/Outposts, which keeps the name it was made with, so renaming an outpost doesn't
// orphan its watcher. Mae's earlier label (app.mae.watch) and the app's older names still count
// as Mae's watcher, and installing Mae's replaces them.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The checkout this code is in (src/.., or dist/.. once built): Mae's folder.
export const CODE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const MAE_WATCH_LABEL = "app.outpostmae.watch";
// What Mae's watcher was called before: still Mae's, replaced when Mae's is installed again.
export const OLD_MAE_LABELS = ["app.mae.watch", "camp.guild.watch", "app.satchel.watch"];

const same = (a: string, b: string) => resolve(a) === resolve(b);
export const isMae = (dir: string, root = CODE_ROOT) => same(dir, root);

// The outpost's folder as a label part: "home-lab" stays, anything else odd becomes "-".
const labelPart = (dir: string) => basename(resolve(dir)).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "outpost";

export function watchLabel(dir: string, root = CODE_ROOT): string {
  return isMae(dir, root) ? MAE_WATCH_LABEL : `app.outpostmae.${labelPart(dir)}.watch`;
}

// Every label that counts as this outpost's watcher: its own, and for Mae the older ones.
export const watchLabels = (dir: string, root = CODE_ROOT) => [watchLabel(dir, root), ...(isMae(dir, root) ? OLD_MAE_LABELS : [])];

export const watchLog = (dir: string) => join(resolve(dir), "camp", "watch.log");

// Where launchd agents for this user live. CAMP_LAUNCH_AGENTS points it elsewhere (the tests do).
export const launchAgentsDir = (env: NodeJS.ProcessEnv = process.env) => env.CAMP_LAUNCH_AGENTS || join(homedir(), "Library", "LaunchAgents");
export const plistPath = (label: string, agents = launchAgentsDir()) => join(agents, `${label}.plist`);

export const sh = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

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

// What to type to install it: from the checkout, naming the outpost unless it's Mae.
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
