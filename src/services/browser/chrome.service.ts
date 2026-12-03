// The Chrome behind the in-app browser: finding it, starting it, and stopping it.
//
// It's the Chrome already installed on this machine (OUTPOST_CHROME names another), started
// headless with a profile of its own in camp/browser/profile, never yours: none of your sign-ins,
// history or extensions are in it, and nothing it does reaches your own Chrome. It listens for the
// DevTools Protocol on a port Chrome picks itself (--remote-debugging-port=0), which it writes to
// DevToolsActivePort in that profile; we read it there and connect (cdp.service.ts).
//
// browser.service.ts decides when: it starts Chrome when a tab is first opened, starts it again
// if it has crashed, and stops it when nothing has watched it for a while. The server stops it
// when the server stops.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { Cdp } from "./cdp.service.js";

// port: the one Chrome listens for the DevTools Protocol on (anything that reaches it can drive every tab).
export type Chrome = { proc: ChildProcess; cdp: Cdp; profile: string; port: number };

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
  return ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"].flatMap((n) => [join("/usr/bin", n), join("/usr/local/bin", n)])
    .concat(["/snap/bin/chromium", "/opt/google/chrome/chrome"]);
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

// Start Chrome and connect to it. Fails with words the panel can show. A cold start on a busy machine
// (a CI runner with every test file going at once) can pass 20 seconds, so it is given 40.
export async function launchChrome(path: string, profile = profileDir(), timeoutMs = 40_000): Promise<Chrome> {
  mkdirSync(profile, { recursive: true });
  const portFile = join(profile, "DevToolsActivePort");
  rmSync(portFile, { force: true }); // the last Chrome's, if it didn't tidy up
  endLeftover(profile);
  const proc = spawn(path, chromeArgs(profile), { stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  proc.stderr?.on("data", (d) => { said = (said + d).slice(-2000); });
  try {
    const { ws, port } = await new Promise<{ ws: string; port: number }>((resolve, reject) => {
      const giveUp = setTimeout(() => reject(new Error("Chrome didn't start in time.")), timeoutMs);
      const failed = (why: string) => { clearTimeout(giveUp); clearInterval(look); reject(new Error(why)); };
      proc.once("error", (e) => failed(`Chrome couldn't be started: ${e.message}`));
      proc.once("exit", (code) => failed(`Chrome stopped as it started (exit ${code}).${said.trim() ? ` It said: ${said.trim().split("\n").slice(-3).join(" ")}` : ""}`));
      const look = setInterval(() => {
        let text = "";
        try { text = readFileSync(portFile, "utf8"); } catch { return; }
        const [port, path] = text.split("\n").map((l) => l.trim());
        if (!port || !path) return; // half-written
        clearTimeout(giveUp); clearInterval(look);
        resolve({ ws: `ws://127.0.0.1:${port}${path}`, port: Number(port) });
      }, 50);
    });
    proc.removeAllListeners("exit");
    proc.removeAllListeners("error");
    const cdp = await Cdp.connect(ws);
    return { proc, cdp, profile, port };
  } catch (e) {
    try { proc.kill("SIGKILL"); } catch { /* already gone */ }
    throw e;
  }
}

export function stopChrome(c: Chrome): void {
  c.cdp.close();
  if (c.proc.exitCode === null && c.proc.signalCode === null) {
    try { c.proc.kill("SIGTERM"); } catch { /* already gone */ }
    // Chrome usually goes at once; if it hangs on, it's ended for good shortly after.
    setTimeout(() => { if (c.proc.exitCode === null && c.proc.signalCode === null) try { c.proc.kill("SIGKILL"); } catch { /* gone */ } }, 3000).unref();
  }
}

// A Chrome left running on this profile by a server that was killed outright still holds the
// profile's lock, and a new one would hand itself over to it and quit. The profile is ours alone,
// so whatever holds its lock is a Chrome of ours: it's ended first. (Chrome's SingletonLock is a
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
