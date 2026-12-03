// The Chrome behind the in-app browser: finding it, starting it, and stopping it.
//
// It's the Chrome already installed on this machine (OUTPOST_CHROME names another), started
// headless with a profile of its own in camp/browser/profile, never yours: none of your sign-ins,
// history or extensions are in it, and nothing it does reaches your own Chrome. It listens for the
// DevTools Protocol on a port Chrome picks itself (--remote-debugging-port=0), which it writes to
// DevToolsActivePort in that profile; we read it there and connect (cdp.service.ts).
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
import { existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, uptime } from "node:os";
import { dirname, join } from "node:path";
import { Cdp } from "./cdp.service.js";

// port: the one Chrome listens for the DevTools Protocol on (anything that reaches it can drive every tab).
// owner: the process the profile was taken for (this one).
export type Chrome = { proc: ChildProcess; cdp: Cdp; profile: string; port: number; owner: number };

// The usual places for Chrome (or a Chrome-based browser that speaks the same protocol), by system.
export function chromeCandidates(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === "darwin") {
    const apps = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "Brave Browser.app/Contents/MacOS/Brave Browser"];
    return apps.flatMap((a) => [join("/Applications", a), join(homedir(), "Applications", a)]);
  }
  if (platform === "win32") {
    const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return roots.flatMap((r) => [join(r, "Google", "Chrome", "Application", "chrome.exe"), join(r, "Chromium", "Application", "chrome.exe"), join(r, "Microsoft", "Edge", "Application", "msedge.exe")]);
  }
  // Linux and the rest: the usual places, then wherever PATH has one (a distribution's own place for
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

export const profileDir = (root = process.cwd()) => join(root, "camp", "browser", "profile");

export function chromeArgs(profile: string): string[] {
  return [
    "--headless=new",
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-sync",
    "--disable-component-update",
    // No crash reports: nobody reads them here, and where writing one stalls (seen on Linux), a
    // crashed page's process never ends, so Chrome never says the page crashed.
    "--disable-breakpad",
    "--disable-features=Translate,MediaRouter",
    // Headless Chrome paints at 1× whatever a tab is told its scale is, unless it's started at 2×;
    // then each tab's own scale (Emulation.setDeviceMetricsOverride, 1 or 2) is what its frames come at.
    "--force-device-scale-factor=2",
    "--hide-scrollbars",
    "--mute-audio",
    "--password-store=basic",
    "--use-mock-keychain",
    "about:blank",
  ];
}

// ---- whose the profile is ----

// boot: when this machine started, as near as it can be told. A file left by a machine that lost
// power names pids that mean something else after the restart, so one from another boot counts for nothing.
type Owner = { pid: number; host: string; chrome?: number; at: number; boot: number };
const BOOT_SLACK_MS = 2 * 60_000;
const bootTime = () => Date.now() - uptime() * 1000;
const owning = (me: number, chrome?: number): Owner => ({ pid: me, host: hostname(), ...(chrome ? { chrome } : {}), at: Date.now(), boot: Math.round(bootTime()) });
const ownerFile = (profile: string) => join(dirname(profile), "profile.owner.json");
const LAUNCHING_MS = 60_000; // an owner that hasn't said which Chrome is its own is still starting it, for this long

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } // (there, and someone else's)
}

// Who owns the profile now, if they're still there: another process with its Chrome up, or starting it.
export function profileOwner(profile: string, me = process.pid): Owner | null {
  let o: Owner;
  try { o = JSON.parse(readFileSync(ownerFile(profile), "utf8")); } catch { return null; }
  if (!o || !Number.isInteger(o.pid) || o.pid === me || o.host !== hostname() || !alive(o.pid)) return null;
  if (Math.abs(Number(o.boot) - bootTime()) > BOOT_SLACK_MS) return null; // (written before this machine last started)
  if (Number.isInteger(o.chrome) ? !chromeOn(o.chrome!, profile) : Date.now() - Number(o.at) > LAUNCHING_MS) return null; // (its Chrome has gone: it holds nothing)
  return o;
}

// Is that process a Chrome on this profile? A pid can have been handed to something else since.
// (Windows has no ps to ask: there, that it's running is taken as enough.)
function chromeOn(pid: number, profile: string): boolean {
  if (!alive(pid)) return false;
  if (process.platform === "win32") return true;
  try { return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).includes(`--user-data-dir=${profile}`); }
  catch { return false; }
}

// Thrown to whoever wanted the browser while another process on this folder has it.
export class BrowserInUse extends Error {
  constructor(readonly owner: number) {
    super(`The browser here is in use by another Outpost process started in this folder (pid ${owner}): the server, a terminal session, a headless run and a watcher share one browser, and one of them has it open. Use it there, or stop that one first.`);
  }
}

// Take the profile for this process, or throw BrowserInUse. (Made with "wx", so of two that try at once one finds the other's.)
function claim(profile: string, me: number) {
  const file = ownerFile(profile);
  for (let tries = 0; ; tries++) {
    const other = profileOwner(profile, me);
    if (other) throw new BrowserInUse(other.pid);
    try { writeFileSync(file, JSON.stringify(owning(me)), { flag: "wx" }); return; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || tries > 2) throw e;
      if (!profileOwner(profile, me)) rmSync(file, { force: true }); // (a dead owner's, or our own from before)
    }
  }
}
function release(profile: string, me: number) {
  try { if ((JSON.parse(readFileSync(ownerFile(profile), "utf8")) as Owner).pid === me) rmSync(ownerFile(profile), { force: true }); }
  catch { /* none, or unreadable: nothing of ours to take away */ }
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
export async function launchChrome(path: string, profile = profileDir(), timeoutMs = 40_000, me = process.pid): Promise<Chrome> {
  mkdirSync(profile, { recursive: true });
  claim(profile, me);
  let l: Launch | undefined;
  try {
    const portFile = join(profile, "DevToolsActivePort");
    rmSync(portFile, { force: true }); // the last Chrome's, if it didn't tidy up
    endLeftover(profile);
    const proc = spawn(path, chromeArgs(profile), { stdio: ["ignore", "ignore", "pipe"] });
    const launch: Launch = (l = { proc });
    launching.add(launch);
    if (proc.pid) writeFileSync(ownerFile(profile), JSON.stringify(owning(me, proc.pid)));
    let said = "";
    proc.stderr?.on("data", (d) => { said = (said + d).slice(-2000); });
    const { ws, port } = await new Promise<{ ws: string; port: number }>((resolve, reject) => {
      const giveUp = setTimeout(() => reject(new Error("Chrome didn't start in time.")), timeoutMs);
      const failed = (why: string) => { clearTimeout(giveUp); clearInterval(look); reject(new Error(why)); };
      launch.fail = failed;
      proc.once("error", (e) => failed(`Chrome couldn't be started: ${e.message}`));
      proc.once("exit", (code) => failed(launch.ended ?? `Chrome stopped as it started (exit ${code}).${said.trim() ? ` It said: ${said.trim().split("\n").slice(-3).join(" ")}` : ""}`));
      const look = setInterval(() => {
        let text = "";
        try { text = readFileSync(portFile, "utf8"); } catch { return; }
        const [port, path] = text.split("\n").map((l) => l.trim());
        if (!port || !path) return; // half-written
        clearTimeout(giveUp); clearInterval(look);
        resolve({ ws: `ws://127.0.0.1:${port}${path}`, port: Number(port) });
      }, 50);
    });
    delete launch.fail;
    proc.removeAllListeners("exit");
    proc.removeAllListeners("error");
    const cdp = await Cdp.connect(ws);
    if (launch.ended) { cdp.close(); throw new Error(launch.ended); }
    return { proc, cdp, profile, port, owner: me };
  } catch (e) {
    try { l?.proc.kill("SIGKILL"); } catch { /* already gone */ }
    l?.proc.stderr?.destroy();
    l?.proc.unref();
    release(profile, me);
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
// symlink to "<host>-<pid>"; Windows keeps no such link, and there a leftover is left be.)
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
