// The Chrome behind the in-app browser: finding it, starting it, and stopping it.
//
// It's the Chrome already installed on this machine (OUTPOST_CHROME names another), started
// headless with a profile of its own in camp/browser/profile, never yours: none of your sign-ins,
// history or extensions are in it, and nothing it does reaches your own Chrome. It speaks the
// DevTools Protocol over a pipe to the process that started it (--remote-debugging-pipe: its file
// descriptors 3 and 4, cdp.service.ts), never on a port: anything that could reach a port (a crew
// command in its sandbox, a page in another tab, another program here) could drive every tab, with
// whatever you're signed in to there, from outside the sandbox.
//
// browser.service.ts decides when: it starts Chrome when a tab is first opened, starts it again
// if it has crashed, and stops it when nothing has watched it for a while, and when its own
// process ends.
//
// One profile, one Chrome, one owner. The server, a terminal session (npm run cli), a headless run
// and a watcher started in the same folder all share camp/browser/profile, and only one of them can
// run its Chrome at a time. Whichever starts it says so in a file beside the profile
// (profile.owner.json: its pid, and Chrome's), and takes it away when it stops Chrome. Another
// process that finds a live owner there leaves that Chrome alone and says the browser is in use;
// one that finds a dead owner's Chrome still running ends it and takes the profile.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, uptime } from "node:os";
import { dirname, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { Cdp, pipeSocket } from "./cdp.service.js";
import { campOf, outpostDir } from "../../config/paths.js";

// owner: the process the profile was taken for (this one).
export type Chrome = { proc: ChildProcess; cdp: Cdp; profile: string; owner: number };

// The usual places for Chrome (or a Chrome-based browser that speaks the same protocol), by system.
export function chromeCandidates(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === "darwin") {
    const apps = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "Brave Browser.app/Contents/MacOS/Brave Browser"];
    return apps.flatMap((a) => [join("/Applications", a), join(homedir(), "Applications", a)]);
  }
  // Linux: the usual places, then wherever PATH has one (a distribution's own place for
  // it, Nix, a user's ~/.local/bin), in PATH's order.
  const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"];
  const usual = names.flatMap((n) => [join("/usr/bin", n), join("/usr/local/bin", n)]).concat(["/snap/bin/chromium", "/opt/google/chrome/chrome"]);
  const onPath = (env.PATH ?? "").split(":").filter((d) => d.startsWith("/")).flatMap((d) => names.map((n) => join(d, n)));
  return [...new Set([...usual, ...onPath])];
}

// Where Chrome is, or why there isn't one. OUTPOST_CHROME comes first, and if it's set it's the only place looked.
export function findChrome(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync, platform: NodeJS.Platform = process.platform): { path: string } | { reason: string } {
  const named = env.OUTPOST_CHROME?.trim();
  if (named) return exists(named) ? { path: named } : { reason: `OUTPOST_CHROME says Chrome is at ${named}, but nothing is there.` };
  const path = chromeCandidates(platform, env).find((p) => exists(p));
  return path ? { path } : { reason: "No Chrome was found on this machine. Install Google Chrome (or Chromium), or set OUTPOST_CHROME to where it is, and start the outpost again." };
}

export const profileDir = (root = outpostDir()) => campOf(root, "browser", "profile");

export function chromeArgs(profile: string): string[] {
  return [
    "--headless=new",
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-sync",
    "--disable-component-update",
    "--disable-features=Translate,MediaRouter",
    // Headless Chrome paints at 1× whatever a tab is told its scale is, unless it's started at 2×;
    // then each tab's own scale (Emulation.setDeviceMetricsOverride, 1 or 2) is what its frames come at.
    "--force-device-scale-factor=2",
    "--hide-scrollbars",
    "--mute-audio",
    // WebRTC's UDP doesn't go through a proxy, so it would leave the crew's tabs by a way their proxy
    // never sees (crewproxy.service.ts). With this it has what a proxy carries, or nothing. It's the
    // whole browser's, your own tabs too, which have no microphone or sound here for a call anyway.
    // (Chrome has dropped the older --force-webrtc-… spelling: it's taken without a word and does nothing.)
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--password-store=basic",
    "--use-mock-keychain",
    "about:blank",
  ];
}

// ---- whose the profile is ----

// boot: when this machine started, as near as it can be told. A file left by a machine that lost
// power names pids that mean something else after the restart, so one from another boot counts for nothing.
// born: when the owning process itself started, as the system tells it (bornOf). A pid is handed
// to another process once its own has gone, and a stranger with the owner's number is no owner.
// token: this claim's own, so a process can tell its file from one made in its place.
type Owner = { pid: number; host: string; chrome?: number; at: number; boot: number; born?: string; token?: string };
const BOOT_SLACK_MS = 2 * 60_000;
const bootTime = () => Date.now() - uptime() * 1000;
const owning = (me: number, token: string, chrome?: number): Owner => {
  const born = bornOf(me);
  return { pid: me, host: hostname(), ...(chrome ? { chrome } : {}), at: Date.now(), boot: Math.round(bootTime()), ...(born ? { born } : {}), token };
};
const ownerFile = (profile: string) => join(dirname(profile), "profile.owner.json");
const LAUNCHING_MS = 60_000; // an owner that hasn't said which Chrome is its own is still starting it, for this long

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } // (there, and someone else's)
}

// When a process started, in the system's own words: the same every time it's asked of the same
// process, and not of another that has its number later. Linux counts it in ticks since the
// machine started (/proc/<pid>/stat); macOS gives a date (ps). null: gone, or nowhere to ask.
export function bornOf(pid: number): string | null {
  try {
    if (process.platform === "linux") {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      // (The name, in brackets, can hold anything: what follows the last bracket is the numbers, the 20th of them the start.)
      return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] || null;
    }
    return execFileSync("ps", ["-p", String(pid), "-o", "lstart="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch { return null; }
}

const readOwner = (profile: string): Owner | null => { try { return JSON.parse(readFileSync(ownerFile(profile), "utf8")) as Owner; } catch { return null; } };

// Who owns the profile now, if they're still there: another process with its Chrome up, or starting it.
export function profileOwner(profile: string, me = process.pid): Owner | null {
  const o = readOwner(profile);
  if (!o || !Number.isInteger(o.pid) || o.pid === me || o.host !== hostname() || !alive(o.pid)) return null;
  if (Math.abs(Number(o.boot) - bootTime()) > BOOT_SLACK_MS) return null; // (written before this machine last started)
  // (Something has that number, but it started at another time: not the process that wrote this.)
  if (typeof o.born === "string") { const born = bornOf(o.pid); if (born && born !== o.born) return null; }
  if (Number.isInteger(o.chrome) ? !chromeOn(o.chrome!, profile) : Date.now() - Number(o.at) > LAUNCHING_MS) return null; // (its Chrome has gone: it holds nothing)
  return o;
}

// Is that process a Chrome on this profile? A pid can have been handed to something else since.
function chromeOn(pid: number, profile: string): boolean {
  if (!alive(pid)) return false;
  try { return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).includes(`--user-data-dir=${profile}`); }
  catch { return false; }
}

// Thrown to whoever wanted the browser while another process on this folder has it.
export class BrowserInUse extends Error {
  constructor(readonly owner: number) {
    super(`The browser here is in use by another Outpost process started in this folder (pid ${owner}): the server, a terminal session, a headless run and a watcher share one browser, and one of them has it open. Use it there, or stop that one first.`);
  }
}

// Take the profile for this process, or throw BrowserInUse. The file is made with "wx", so of two
// that try at once only one makes it. Two that find a dead owner's file at the same moment can
// both get past that (one removes the file the other has just made), so the file is read back:
// here, and again before Chrome is started and once its pid is written (stillOurs). Whoever finds
// another's token there lets go.
function claim(profile: string, me: number): string {
  const file = ownerFile(profile);
  const token = randomUUID();
  const take = () => {
    try { writeFileSync(file, JSON.stringify(owning(me, token)), { flag: "wx" }); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; return false; }
    return readOwner(profile)?.token === token;
  };
  for (let tries = 0; ; tries++) {
    if (take()) return token;
    let was = "";
    try { was = readFileSync(file, "utf8"); } catch { /* gone already */ }
    const other = profileOwner(profile, me);
    if (other) throw new BrowserInUse(other.pid);
    if (tries > 3) throw new Error("The browser's profile couldn't be taken: its owner file keeps changing.");
    // A dead owner's, or our own from before: taken away, if it's still the one that was looked
    // at (another process may have made its own there since).
    try { if (readFileSync(file, "utf8") === was) rmSync(file, { force: true }); } catch { /* gone already */ }
  }
}
// Is the profile still this claim's? If another process has it now, BrowserInUse.
function stillOurs(profile: string, token: string) {
  const o = readOwner(profile);
  if (o?.token !== token) throw new BrowserInUse(o && Number.isInteger(o.pid) ? o.pid : 0);
}
// Written whole or not at all (a file beside it, renamed over it): nobody reads half of one.
function writeOwner(profile: string, o: Owner) {
  const file = ownerFile(profile), part = `${file}.${o.token}.part`;
  writeFileSync(part, JSON.stringify(o));
  try { renameSync(part, file); } catch (e) { rmSync(part, { force: true }); throw e; }
}
// (With a token: only that claim's file. Without: any file of this process's.)
function release(profile: string, me: number, token?: string) {
  const o = readOwner(profile);
  if (o && o.pid === me && (!token || o.token === token)) rmSync(ownerFile(profile), { force: true });
}

// ---- starting and stopping ----

// The launches under way: stopping the browser ends them too (endLaunches), so no Chrome is left
// starting behind a process that has decided to stop.
type Launch = { proc: ChildProcess; ended?: string; fail?: (why: string) => void };
const launching = new Set<Launch>();
const STOPPED = "The browser was stopped while it was starting.";
export function endLaunches(): void {
  for (const l of launching) {
    l.ended = STOPPED;
    l.fail?.(STOPPED);
    try { l.proc.kill("SIGKILL"); } catch { /* already gone */ }
  }
}

// Start Chrome and connect to it. Fails with words the panel can show. A cold start on a busy machine
// (a CI runner with every test file going at once) can pass 20 seconds, so it is given 40.
// me: the process the profile is taken for (a test's stand-in for another process).
// seams: for tests, something to do once the profile is taken and before Chrome is started.
export async function launchChrome(path: string, profile = profileDir(), timeoutMs = 40_000, me = process.pid, seams: { taken?: () => void } = {}): Promise<Chrome> {
  mkdirSync(profile, { recursive: true });
  const token = claim(profile, me);
  let l: Launch | undefined;
  let cdp: Cdp | undefined;
  try {
    seams.taken?.();
    stillOurs(profile, token); // (before anything of the last owner's is touched)
    // (A Chrome from before the pipe wrote its port here: it says nothing now, and nothing reads it.)
    rmSync(join(profile, "DevToolsActivePort"), { force: true });
    endLeftover(profile);
    // stdin, stdout ignored; stderr kept for what it says if it fails; 3 and 4 the DevTools pipe.
    const proc = spawn(path, chromeArgs(profile), { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
    const launch: Launch = (l = { proc });
    launching.add(launch);
    // Which Chrome is this owner's, written only over this claim's own file, and read back.
    stillOurs(profile, token);
    if (proc.pid) writeOwner(profile, owning(me, token, proc.pid));
    stillOurs(profile, token);
    let said = "";
    proc.stderr?.on("data", (d) => { said = (said + d).slice(-2000); });
    const over = new Cdp(pipeSocket(proc.stdio[3] as Writable, proc.stdio[4] as Readable));
    cdp = over;
    // Up once it answers. (Its pipe closing first says less than its exit does, which follows: that's what's told.)
    await new Promise<void>((resolve, reject) => {
      const giveUp = setTimeout(() => reject(new Error("Chrome didn't start in time.")), timeoutMs);
      const failed = (why: string) => { clearTimeout(giveUp); reject(new Error(why)); };
      launch.fail = failed;
      proc.once("error", (e) => failed(`Chrome couldn't be started: ${e.message}`));
      proc.once("exit", (code) => failed(launch.ended ?? `Chrome stopped as it started (exit ${code}).${said.trim() ? ` It said: ${said.trim().split("\n").slice(-3).join(" ")}` : ""}`));
      over.send("Browser.getVersion", {}, undefined, 0).then(() => { clearTimeout(giveUp); resolve(); }, () => { /* its exit, or the time running out, says why */ });
    });
    delete launch.fail;
    proc.removeAllListeners("exit");
    proc.removeAllListeners("error");
    if (launch.ended) throw new Error(launch.ended);
    return { proc, cdp: over, profile, owner: me };
  } catch (e) {
    cdp?.close(); // (its pipe's ends, which would otherwise keep this process up)
    try { l?.proc.kill("SIGKILL"); } catch { /* already gone */ }
    l?.proc.stderr?.destroy();
    l?.proc.unref();
    release(profile, me, token);
    throw l?.ended ? new Error(l.ended) : e;
  } finally { if (l) launching.delete(l); }
}

// Stop it: Chrome is asked to go (so what it has to write, your cookies for one, is written), ended
// for good if it hangs on, and the profile is nobody's again. Nothing here waits, so it can be
// called as the process ends.
export function stopChrome(c: Chrome): void {
  c.cdp.close();
  if (c.proc.exitCode === null && c.proc.signalCode === null) {
    try { c.proc.kill("SIGTERM"); } catch { /* already gone */ }
    // Chrome usually goes at once; if it hangs on, it's ended for good shortly after.
    setTimeout(() => { if (c.proc.exitCode === null && c.proc.signalCode === null) try { c.proc.kill("SIGKILL"); } catch { /* gone */ } }, 3000).unref();
  }
  // (Its helpers can keep their end of its output a while after it has gone: that's not for this process to wait on.)
  c.proc.stderr?.destroy();
  c.proc.unref();
  release(c.profile, c.owner);
}

// A Chrome left running on this profile by a process that was killed outright still holds the
// profile's lock, and a new one would hand itself over to it and quit. The profile is ours (claim
// found no live owner), so whatever holds its lock is a dead owner's Chrome: it's ended first. (Chrome's SingletonLock is a
// symlink to "<host>-<pid>".)
function endLeftover(profile: string) {
  let target = "";
  try { target = readlinkSync(join(profile, "SingletonLock")); } catch { return; }
  const dash = target.lastIndexOf("-");
  const host = target.slice(0, dash), pid = Number(target.slice(dash + 1));
  if (host !== hostname() || !Number.isInteger(pid) || pid <= 1 || pid === process.pid) return;
  // Only if that process really is a Chrome on this profile: a pid can have been handed to something else since.
  let command = "";
  try { command = execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }); } catch { /* not running */ }
  if (command.includes(`--user-data-dir=${profile}`)) try { process.kill(pid, "SIGKILL"); } catch { /* just ended */ }
  for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) rmSync(join(profile, f), { force: true });
}
