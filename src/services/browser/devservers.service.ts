// The dev servers this outpost has up, for the browser's address bar to suggest when you click in it.
//
// A dev server is a port something on this machine listens on, whose process was started from one
// of the outpost's terminals (term.service.ts) or by a command the crew ran (the bash tool's
// runShell, which notes each command it starts here). Which ports are listened on, and by which
// process, comes from lsof (macOS, and Linux where it's installed) or else ss (Linux); which
// process started which from one ps. A process counts when one of its parents is a terminal's
// shell or a crew command's, or (for a server the crew started in the background, whose command
// has finished, so it has no parent of ours any more) when it is still in that command's process
// group. Elsewhere (Windows), or when those tools aren't there, there are simply no suggestions.
//
// Asked whenever the address bar gets focus, so it's cheap: nothing is run at all while no
// terminal is open and the crew has started nothing still running, and an answer is reused for a
// couple of seconds.

import { execFile } from "node:child_process";
import { basename, resolve, sep } from "node:path";
import type { BrowserDevServer } from "../../shared/browser.js";
import { loadLinks } from "../projects/links.service.js";
import { canon, groupAlive, stopGroup } from "../../utils/platform.js";

export type Listening = { pid: number; port: number; host: string };
export type Proc = { ppid: number; pgid: number; command: string };
// Where a process may have come from: a terminal's shell, or a command the crew ran (whose
// process group is its own pid: runShell starts each one detached).
// A crew member's background process (procs.service.ts) also says whose it is and its id.
export type Root = { pid: number; from: "terminal" | "crew"; folder: string; terminal?: string; command?: string; by?: string; proc?: string };

// ---- the terminals ----

// The terminals' shells still running, as term.service.ts lists them: it hands its list over when
// it loads (the terminals load the bash tool, which notes its commands here, so this module can't
// load them). No terminal module loaded means no terminals open.
type Shell = { pid: number; title: string; cwd: string };
let terminalShells: () => Shell[] = () => [];
export function listTerminalsWith(list: () => Shell[]): void { terminalShells = list; }

// ---- the crew's commands ----

const SHELLS_KEPT = 500;
// owner: the run (expedition) and quest it was run for, if any, so what it leaves behind is
// stopped when they end (stopLeftBehind).
export type ShellOwner = { expedition?: string; quest?: string };
const shells = new Map<number, { folder: string; command: string; by?: string; proc?: string } & ShellOwner>();

// runShell has started a command (pid, which leads its own process group) in folder.
export function noteShell(pid: number | undefined, command: string, folder: string, owner: ShellOwner = {}): void {
  if (!pid || process.platform === "win32") return;
  shells.delete(pid); // (a pid used again goes to the end, as the newest)
  shells.set(pid, { folder, command: command.trim().split("\n")[0].slice(0, 200), ...owner });
  if (shells.size > SHELLS_KEPT) shells.delete(shells.keys().next().value!);
}
// A command noted here is a background process (procs.service.ts): proc, its id, started by the crew
// member called by. The address bar says so.
export function nameShell(pid: number | undefined, o: { by: string; proc: string }): void {
  const s = pid ? shells.get(pid) : undefined;
  if (s) Object.assign(s, o);
}
// Its shell has exited: forgotten, unless something it started is still running in its group.
export function shellEnded(pid: number | undefined): void {
  if (!pid || !shells.has(pid)) return;
  try { process.kill(-pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") shells.delete(pid); }
}

// A run or quest has ended: whatever its commands left running (a server started with nohup or
// &, a watcher) is stopped, so it doesn't outlive the run, keep writing after its changes are
// sealed, or hold files open in a worktree about to be removed. A run's end stops everything its
// commands started, its quests' included; a quest's end, only what runs in the folders given
// (its own worktrees), since what it started elsewhere may be for whoever goes next in the run.
// The groups are stopped together: SIGTERM, then SIGKILL for any still there a few seconds later.
// Says how many were still running.
export async function stopLeftBehind(of: { expedition: string } | { quest: string; under: string[] }, graceMs?: number): Promise<number> {
  const roots = "under" in of ? of.under.map(canon) : [];
  const within = (folder: string) => { const f = canon(folder); return roots.some((r) => f === r || f.startsWith(r + sep)); };
  const theirs = [...shells].filter(([, s]) => ("expedition" in of ? s.expedition === of.expedition : s.quest === of.quest && within(s.folder)));
  const running: number[] = [];
  for (const [pid] of theirs) {
    shells.delete(pid);
    if (groupAlive(pid)) running.push(pid);
  }
  await Promise.all(running.map((pid) => stopGroup(pid, process.platform, graceMs)));
  return running.length;
}

// ---- reading what the tools print ----

// `lsof -nP -iTCP -sTCP:LISTEN -Fpn`: a "p<pid>" line, then one "n<host>:<port>" line per socket
// (with "c", "f" and other fields mixed in, which are skipped).
export function parseLsof(out: string): Listening[] {
  const found: Listening[] = [];
  let pid = 0;
  for (const line of out.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1)) || 0;
    else if (line.startsWith("n") && pid) {
      const at = hostPort(line.slice(1));
      if (at) found.push({ pid, ...at });
    }
  }
  return found;
}

// `ss -ltnpH`: "LISTEN 0 511 127.0.0.1:5173 0.0.0.0:* users:(("node",pid=1234,fd=20))". A socket
// several processes share lists each of them.
export function parseSs(out: string): Listening[] {
  const found: Listening[] = [];
  for (const line of out.split("\n")) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || !/^LISTEN$/i.test(cols[0])) continue;
    const at = hostPort(cols[3]);
    if (!at) continue;
    for (const m of line.matchAll(/pid=(\d+)/g)) found.push({ pid: Number(m[1]), ...at });
  }
  return found;
}

// "127.0.0.1:5173", "*:3000", "[::1]:8080", "[::]:80" → host and port.
function hostPort(s: string): { host: string; port: number } | null {
  const m = s.match(/^(.*):(\d+)$/);
  if (!m) return null;
  const port = Number(m[2]);
  return port > 0 && port < 65536 ? { host: m[1].replace(/%.*$/, ""), port } : null;
}

// `ps -A -o pid=,ppid=,pgid=,command=`: each process's parent, group and command line.
export function parsePs(out: string): Map<number, Proc> {
  const procs = new Map<number, Proc>();
  for (const line of out.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    if (m) procs.set(Number(m[1]), { ppid: Number(m[2]), pgid: Number(m[3]), command: m[4].trim() });
  }
  return procs;
}

// "node /Users/me/app/node_modules/.bin/vite --port 5173" → "node vite --port 5173": each path by its last part.
export function shortCommand(command: string): string {
  const words = command.trim().split(/\s+/).map((w) => (w.includes("/") && !w.includes("=") && !/^[a-z]+:\/\//i.test(w) ? basename(w) || w : w));
  const s = words.join(" ");
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}

// The address to open a server at: localhost, unless it listens on one particular other address.
export function urlOf(host: string, port: number): string {
  const h = host.replace(/^\[|\]$/g, "");
  const local = !h || h === "*" || h === "0.0.0.0" || h === "::" || h === "::1" || h === "localhost" || /^127\./.test(h);
  return `http://${local ? "localhost" : h.includes(":") ? `[${h}]` : h}:${port}/`;
}

const HOPS = 64;

// What, of what's listening, belongs to process group pgid: a process in that group, or one
// started by a process in it (which may have made a group of its own).
export function inGroup(listening: Listening[], procs: Map<number, Proc>, pgid: number): Listening[] {
  const ours = (pid: number): boolean => {
    let at: number | undefined = pid;
    for (let hop = 0; at && at > 1 && hop < HOPS; hop++) {
      if (at === pgid) return true;
      const p = procs.get(at);
      if (!p) return false;
      if (p.pgid === pgid) return true;
      at = p.ppid;
    }
    return false;
  };
  return listening.filter((l) => ours(l.pid));
}

// The servers among what's listening that came from one of the roots: one per port, lowest first.
// name: a folder's project (a linked folder's name), when it is in one.
export function pickServers(listening: Listening[], procs: Map<number, Proc>, roots: Root[], name: (folder: string) => string | undefined = () => undefined): BrowserDevServer[] {
  const byPid = new Map(roots.map((r) => [r.pid, r]));
  const crewGroups = new Map(roots.filter((r) => r.from === "crew").map((r) => [r.pid, r]));
  const rootOf = (pid: number): Root | undefined => {
    let at: number | undefined = pid;
    for (let hop = 0; at && at > 1 && hop < HOPS; hop++) {
      const r = byPid.get(at);
      if (r) return r;
      const p = procs.get(at);
      if (!p) break;
      const group = crewGroups.get(p.pgid);
      if (group) return group;
      at = p.ppid;
    }
    return undefined;
  };
  const seen = new Map<number, BrowserDevServer>();
  for (const l of listening) {
    if (seen.has(l.port)) continue;
    const root = rootOf(l.pid);
    if (!root) continue;
    const own = procs.get(l.pid)?.command ?? "";
    const project = name(root.folder) ?? (basename(root.folder) || undefined);
    seen.set(l.port, {
      port: l.port, url: urlOf(l.host, l.port),
      command: root.from === "crew" && root.command ? shortCommand(root.command) : shortCommand(own),
      from: root.from,
      ...(root.by ? { by: root.by } : {}),
      ...(root.proc ? { proc: root.proc } : {}),
      ...(project ? { project } : {}),
      ...(root.terminal ? { terminal: root.terminal } : {}),
    });
  }
  return [...seen.values()].sort((a, b) => a.port - b.port);
}

// ---- asking the machine ----

const TOOL_MS = 2000;
// What a tool printed, or null when it isn't there or failed outright. (lsof says 1 when it found nothing.)
function run(file: string, args: string[]): Promise<string | null> {
  return new Promise((done) => {
    execFile(file, args, { timeout: TOOL_MS, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      if (!err) return done(String(stdout));
      done(typeof (err as { code?: unknown }).code === "number" && stdout ? String(stdout) : null);
    });
  });
}

async function listening(): Promise<Listening[]> {
  const lsof = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]);
  if (lsof !== null) return parseLsof(lsof);
  if (process.platform !== "linux") return [];
  const ss = await run("ss", ["-ltnpH"]);
  return ss === null ? [] : parseSs(ss);
}

// The ports process group pgid listens on (a background process's: procs.service.ts), from the
// same lsof or ss and ps as the suggestions. None where those can't be asked (Windows).
export async function groupListening(pgid: number): Promise<Listening[]> {
  if (process.platform !== "darwin" && process.platform !== "linux") return [];
  const [ports, ps] = await Promise.all([listening(), run("ps", ["-A", "-o", "pid=,ppid=,pgid=,command="])]);
  if (!ports.length || ps === null) return [];
  return inGroup(ports, parsePs(ps), pgid);
}

// The linked folder a folder is in (the innermost, if they nest).
export function linkName(links: { name: string; path: string }[], folder: string): string | undefined {
  const at = resolve(folder);
  let best: { name: string; path: string } | undefined;
  for (const l of links) {
    const p = resolve(l.path); // (both sides alike: on Windows a bare /path gets the drive's letter)
    if ((at === p || at.startsWith(p + sep)) && (!best || p.length > best.path.length)) best = { name: l.name, path: p };
  }
  return best?.name;
}

const FRESH_MS = 2000;
let last: { at: number; answer: Promise<BrowserDevServer[]> } | null = null;

export async function devServers(): Promise<BrowserDevServer[]> {
  if (process.platform !== "darwin" && process.platform !== "linux") return [];
  if (last && Date.now() - last.at < FRESH_MS) return last.answer;
  const roots: Root[] = [
    ...terminalShells().map((t): Root => ({ pid: t.pid, from: "terminal", folder: t.cwd, terminal: t.title })),
    ...[...shells].map(([pid, s]): Root => ({ pid, from: "crew", folder: s.folder, command: s.command, ...(s.by ? { by: s.by } : {}), ...(s.proc ? { proc: s.proc } : {}) })),
  ];
  if (!roots.length) return [];
  const answer = (async () => {
    try {
      const [ports, ps] = await Promise.all([listening(), run("ps", ["-A", "-o", "pid=,ppid=,pgid=,command="])]);
      if (!ports.length || ps === null) return [];
      let links: { name: string; path: string }[] = [];
      try { links = loadLinks().map((l) => ({ name: l.name, path: l.path })); } catch { /* none: folders go by their own names */ }
      return pickServers(ports, parsePs(ps), roots, (folder) => linkName(links, folder));
    } catch { return []; }
  })();
  last = { at: Date.now(), answer };
  return answer;
}
