// What of Outpost is running on this machine, for `npm run stop` (scripts/stop-all.ts): the desktop
// app, the star chart, the outposts' servers and the jobs that would start them again.
// Only looked for here: nothing in this file signals a process.
//
// An outpost's server is found by the port it's set to and by the claim it holds on its folder
// (claim.service.ts), so one that isn't listening yet, or listens on another port, is found too.
// Being on the port isn't enough to be stopped: any program may have taken it. A process counts as
// Outpost's when it holds the claim, or its command names one of our entry points in a checkout of
// ours as the script being run: one only handed to some other program (a proxy, a watcher), or a
// command where which word is the script can't be told, isn't. Anything not shown to be Outpost's on
// one of those ports is handed back as `left`, to be said and not touched.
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

// ---- What a command runs. ps gives its words with nothing to show where one ends, so this reads
// only what the launchers write and what's plain beside it, and anything else is "can't tell".

// Node's options (tsx takes them too) that are whole in one word, and those whose value is the next.
const ALONE = /^--(?:no-[\w-]+|inspect(?:-brk)?|watch|enable-source-maps|preserve-symlinks(?:-main)?|expose-gc|trace-(?:warnings|deprecation|uncaught|exit)|throw-deprecation|pending-deprecation|experimental-(?:strip-types|transform-types))$/;
const TAKES_NEXT = /^(?:--(?:import|require|loader|experimental-loader|env-file(?:-if-exists)?|conditions)|-r|-C)$/;
const NO_SCRIPT = /^--(?:eval|print|run|test)\b/; // with these the words after are its arguments
// tsx's own two, which every one of our processes is given: by full path, so with any space in it.
const TSX_OWN = /^\/(?:(?!\s[-/]|\.[cm]?[jt]sx?\s).)*?\/tsx\/dist\/(?:preflight\.cjs|loader\.mjs)(?=\s|$)/;

// What follows the program `name` in a command that starts with it, by its name alone or its full
// path; null when it doesn't. A path may have spaces (fnm keeps Node in "Application Support"), but
// a word that starts with / or - begins something else, and one that ends as a script does was one.
function afterProgram(command: string, name: string): string | null {
  const m = command.match(new RegExp(`^(?:\\/(?:(?!\\s[-/]|\\.[cm]?[jt]sx?\\s).)*?\\/|\\/)?(?:${name})(?=\\s|$)`, "i"));
  return m ? command.slice(m[0].length).trim() : null;
}

// Whether these words are options and nothing else, so that what comes next is the script.
function onlyOptions(words: string): boolean {
  let rest = words.trim();
  while (rest) {
    const word = rest.match(/^\S+/)![0];
    rest = rest.slice(word.length).trim();
    if (TAKES_NEXT.test(word)) {
      const value = rest.match(TSX_OWN)?.[0] ?? rest.match(/^[^\s-]\S*/)?.[0];
      if (!value) return false;
      rest = rest.slice(value.length).trim();
    } else if (!ALONE.test(word) && !(/^--[\w-]+=\S+$/.test(word) && !NO_SCRIPT.test(word))) return false;
  }
  return true;
}

// Whether what comes before a path in a command makes that path the script Node is running:
// node, tsx, npx tsx, or node running tsx's own command, then only options.
function runsNext(before: string): boolean {
  const node = afterProgram(before, "node");
  if (node !== null) {
    if (onlyOptions(node)) return true;
    const cli = node.match(/(?:^|\s)\/(?:(?!\s[-/]|\.[cm]?[jt]sx?\s).)*?\/(?:\.bin\/tsx|tsx\/dist\/cli\.mjs)(?=\s|$)/);
    return !!cli && onlyOptions(node.slice(0, cli.index)) && onlyOptions(node.slice(cli.index! + cli[0].length));
  }
  const words = afterProgram(before, "tsx") ?? afterProgram(before, "npx")?.match(/^tsx(?=\s|$)(.*)/)?.[1];
  return words != null && onlyOptions(words);
}

// The same for Electron and the app it's given.
const electronRunsNext = (before: string): boolean => /^(?:--(?!require\b)[\w-]+(?:=\S+)?(?:\s+|$))*$/.test(afterProgram(before, "electron") ?? "no");

// Whether a command runs `entry` from a checkout of Outpost's: by its full path, or as npm's scripts
// do, relative to the folder it runs in. A folder with spaces in its name is tried from each place
// the path could begin. runs: whether what comes before the path makes it what's run.
function runsOurs(pid: number, command: string, entry: string, runs: (before: string) => boolean, seen: Pick<Seen, "cwdOf" | "isCheckout">): boolean {
  for (let at = command.indexOf(entry); at >= 0; at = command.indexOf(entry, at + 1)) {
    const after = command[at + entry.length];
    if (after !== undefined && !/\s/.test(after)) continue;
    const before = command.slice(0, at);
    const relative = before.match(/\s(\.\/)?$/);
    if (relative) {
      if (!runs(before.slice(0, relative.index).trim())) continue;
      const cwd = seen.cwdOf(pid);
      if (cwd && seen.isCheckout(cwd)) return true;
      continue;
    }
    if (!before.endsWith("/")) continue;
    for (const m of before.matchAll(/\s(?=\/)/g)) {
      if (seen.isCheckout(before.slice(m.index + 1, -1) || "/") && runs(before.slice(0, m.index).trim())) return true;
    }
  }
  return false;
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
    if (runsOurs(pid, command, APP, electronRunsNext, seen)) apps.push(pid);
  }
  return apps;
}

// Each server's pid, and what it is; and what else holds one of their ports.
export function serversAmong(seen: Omit<Seen, "isOurApp">, hubPort: number, places: Place[]): { found: Map<number, string>; left: Left[] } {
  const found = new Map<number, string>();
  const left = new Map<number, Left>();
  const ours = (pid: number) => {
    const command = seen.processes.get(pid) ?? "";
    return [CHART, ...SERVERS].some((entry) => runsOurs(pid, command, entry, runsNext, seen));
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
