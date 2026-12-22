// What of Outpost is running on this machine, for `npm run stop` (scripts/stop-all.ts): the desktop
// app, the star chart, the outposts' servers and the jobs that would start them again.
// Only looked for here: nothing in this file signals a process.
//
// An outpost's server is found by the port it's set to and by the claim it holds on its folder
// (claim.service.ts), so one that isn't listening yet, or listens on another port, is found too.
// Being on the port isn't enough to be stopped: any program may have taken it. A process counts as
// Outpost's when it holds the claim, or its command names one of our entry points in a checkout of
// ours. Anything else on one of those ports is handed back as `left`, to be said and not touched.
//
// The deciding (appsAmong, serversAmong, jobsAmong) is apart from the looking (look), so the tests
// feed it made-up listings.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { keepsRunning } from "../../config/jobnames.ts";
import { campFile } from "../../config/paths.ts";
import { holderOf } from "./claim.service.ts";

export type Place = { name: string; dir: string; port: number };
export type Claim = { pid: number; port: number };
export type Left = { pid: number; port: number; command: string };

// What was seen of the machine. processes: each pid's command. listeners: who listens on each port,
// or null when nothing here could tell (neither lsof nor ss).
export type Seen = {
  processes: Map<number, string>;
  listeners: Map<number, number[]> | null;
  claimOf: (o: Place) => Claim | null;     // the outpost's claim, when its holder is still that process
  cwdOf: (pid: number) => string | null;
  isCheckout: (dir: string) => boolean;    // a folder that is Outpost's code
  isOurApp: (bundle: string) => boolean;   // a macOS bundle that is Outpost.app
};

const SERVERS = ["src/server.ts", "dist/server.js", "scripts/ui-dev.ts"];
const CHART = "scripts/launch.ts";
const APP = "desktop/dist/main.cjs";
const isNode = (command: string) => /\bnode\b|tsx/.test(command);

// Whether a command names `entry` in a checkout of Outpost's: by its full path, or as npm's scripts
// do, relative to the folder it runs in. ps doesn't quote, so a folder with spaces in its name is
// tried from each place the path could begin. Answers with where in the command the path begins.
function namesOurs(pid: number, command: string, entry: string, seen: Pick<Seen, "cwdOf" | "isCheckout">): number | null {
  for (let at = command.indexOf(entry); at >= 0; at = command.indexOf(entry, at + 1)) {
    const after = command[at + entry.length];
    if (after !== undefined && !/\s/.test(after)) continue;
    const before = command.slice(0, at);
    const relative = before.match(/(^|\s)(\.\/)?$/);
    if (relative) {
      const cwd = seen.cwdOf(pid);
      if (cwd && seen.isCheckout(cwd)) return relative.index!;
      continue;
    }
    if (!before.endsWith("/")) continue;
    for (const m of before.matchAll(/(?:^|\s)(?=\/)/g)) {
      const from = m.index + m[0].length;
      if (seen.isCheckout(before.slice(from, -1) || "/")) return from;
    }
  }
  return null;
}

// The desktop app's main process, however it was opened: Outpost.app (from Finder, or started again
// by itself, which adds words to its command), or Electron given the checkout's main.cjs (npm run
// app, and Linux). Its helpers (--type=…) go with it.
export function appsAmong(seen: Pick<Seen, "processes" | "cwdOf" | "isCheckout" | "isOurApp">): number[] {
  const apps: number[] = [];
  for (const [pid, command] of seen.processes) {
    if (/\s--type=/.test(command)) continue;
    const bundle = command.match(/^(\/.*?)\/Contents\/MacOS\/Outpost(?=\s|$)/)?.[1];
    if (bundle) { if (seen.isOurApp(bundle)) apps.push(pid); continue; }
    if (!command.includes(APP)) continue;
    const from = namesOurs(pid, command, APP, seen);
    if (from !== null && /(^|\/)electron(\s|$)/i.test(command.slice(0, from))) apps.push(pid);
  }
  return apps;
}

// Each server's pid, and what it is; and what else holds one of their ports.
export function serversAmong(seen: Omit<Seen, "isOurApp">, hubPort: number, places: Place[]): { found: Map<number, string>; left: Left[] } {
  const found = new Map<number, string>();
  const left = new Map<number, Left>();
  const ours = (pid: number) => {
    const command = seen.processes.get(pid) ?? "";
    return isNode(command) && [CHART, ...SERVERS].some((entry) => namesOurs(pid, command, entry, seen) !== null);
  };
  const onPort = (port: number, label: string) => {
    for (const pid of seen.listeners?.get(port) ?? []) {
      if (ours(pid)) found.set(pid, label);
      else left.set(pid, { pid, port, command: seen.processes.get(pid) ?? "" });
    }
  };
  onPort(hubPort, `the star chart (:${hubPort})`);
  for (const o of places) {
    onPort(o.port, `${o.name} (:${o.port})`);
    const has = seen.claimOf(o);
    if (has && !found.has(has.pid) && isNode(seen.processes.get(has.pid) ?? "")) found.set(has.pid, `${o.name} (:${has.port})`);
  }
  return { found, left: [...left.values()].filter((l) => !found.has(l.pid)) };
}

// The jobs that start the chart or an outpost again as soon as it stops, from what `launchctl list`
// (pid, status, label) or `systemctl --user list-units` (unit, load, active, sub, description) says.
export type Job = { job: string; keeps: string };
export function jobsAmong(kind: "launchd" | "systemd", listing: string): Job[] {
  const names = listing.split("\n").map((l) => kind === "launchd" ? l.split("\t")[2]?.trim() ?? "" : l.trim().split(/\s+/)[0] ?? "");
  return names.flatMap((job) => {
    const keeps = keepsRunning(kind === "systemd" ? job.replace(/\.service$/, "") : job);
    return keeps ? [{ job, keeps }] : [];
  });
}

// ---- Looking

const pidsBy = (pairs: Array<[number, number]>) => {
  const by = new Map<number, number[]>();
  for (const [port, pid] of pairs) if (!by.get(port)?.includes(pid)) by.set(port, [...(by.get(port) ?? []), pid]);
  return by;
};

// `ps -axww -o pid=,command=`
export function processesFrom(out: string): Map<number, string> {
  return new Map(out.split("\n").flatMap((l) => { const m = l.match(/^\s*(\d+)\s+(.*\S)/); return m ? [[Number(m[1]), m[2]] as [number, string]] : []; }));
}

// `lsof -nP -iTCP -sTCP:LISTEN -Fpn`: a line with a process, then one for each address it listens on.
export function lsofListeners(out: string): Map<number, number[]> {
  const pairs: Array<[number, number]> = [];
  let pid = 0;
  for (const line of out.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    const port = line[0] === "n" ? line.match(/:(\d+)$/)?.[1] : undefined;
    if (pid && port) pairs.push([Number(port), pid]);
  }
  return pidsBy(pairs);
}

// `ss -Hltnp`, on a Linux box with no lsof: LISTEN 0 511 127.0.0.1:4747 0.0.0.0:* users:(("node",pid=12,fd=20))
export function ssListeners(out: string): Map<number, number[]> {
  return pidsBy(out.split("\n").flatMap((line) => {
    const port = line.trim().split(/\s+/)[3]?.match(/:(\d+)$/)?.[1];
    return port ? [...line.matchAll(/\bpid=(\d+)/g)].map((m) => [Number(port), Number(m[1])] as [number, number]) : [];
  }));
}

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: "utf8", timeout: 10_000, maxBuffer: 64 * 1024 * 1024 });

function listeners(): Map<number, number[]> | null {
  const lsof = run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]);
  if (!lsof.error) return lsofListeners(lsof.stdout); // (it ends with 1 when it found nothing)
  const ss = run("ss", ["-Hltnp"]);
  return ss.status === 0 ? ssListeners(ss.stdout) : null;
}

function cwdOf(pid: number): string | null {
  if (process.platform === "linux") { try { return readlinkSync(`/proc/${pid}/cwd`); } catch { return null; } }
  return (run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]).stdout ?? "").match(/^n(\/.*)$/m)?.[1] ?? null;
}

const isCheckout = (dir: string) => {
  try { return (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name?: unknown }).name === "theoutpost"; } catch { return false; }
};

export function look(): Seen {
  return {
    processes: processesFrom(run("ps", ["-axww", "-o", "pid=,command="]).stdout ?? ""),
    listeners: listeners(),
    claimOf: (o) => {
      const has = holderOf(join(o.dir, campFile(".server.json")));
      // (A claim with no start time could name a process that only got the same pid since.)
      return has?.start ? { pid: has.pid, port: has.port } : null;
    },
    cwdOf,
    isCheckout,
    isOurApp: (bundle) => existsSync(join(bundle, "Contents", "Resources", "app", "checkout.json")), // desktop/checkout.ts's note
  };
}

// Jobs loaded now, by whichever of the two this system has.
export const jobsRunning = (): { launchd: Job[]; systemd: Job[] } => ({
  launchd: jobsAmong("launchd", run("launchctl", ["list"]).stdout ?? ""),
  systemd: jobsAmong("systemd", run("systemctl", ["--user", "list-units", "--type=service", "--state=active,activating", "--no-legend", "--plain"]).stdout ?? ""),
});
