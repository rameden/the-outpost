// Set the panel (desktop/panel/main.ts) to start with the desktop on the Linux box that runs Outpost
// under systemd, and start it now.  npm run panel:install   (-- --remove takes it away)
//
//   npm run panel:install -- --kiosk                  the panel as the box's own screen instead
//   npm run panel:install -- --kiosk --screen=800x480 (desktop/panel/kiosk.ts): it fills a small
//                                                     touch screen and stays. --screen names that
//                                                     screen by its size when it isn't the smallest.
//   --wallpapers=<dir>  a folder of your own pictures for the kiosk's frame, in place of the
//                       Outpost wallpapers it turns through behind the clock.
// Installing again without --kiosk puts it back in the top bar alone.
//
//   --autologin      GDM logs this user in by itself at boot, so the box's screen comes up with the
//                    panel after a power cut with nobody there (desktop/panel/autologin.ts). It
//                    edits GDM's custom.conf with sudo, keeping the old one beside it. Anyone at the
//                    box then has this user's desktop; screen blanking and the lock screen are left
//                    as they are. --no-autologin takes it away (with or without --remove).
//
// The panel is a systemd user job too, outpost-panel.service, tied to the graphical session: it
// starts when you log in at the box's screen and stops when you log out, and systemd hands it the
// session's display. So it can be started (or started again after a pull) over SSH as well,
// while someone is logged in there: systemctl --user restart outpost-panel.
//
// It runs from X11 (XWayland), not Wayland: under Wayland a window can't say where it goes, and the
// panel goes in the top right corner, under the indicator. And without Chromium's sandbox
// (--no-sandbox): Ubuntu from 24.04 keeps programs from making the user namespaces it needs
// (kernel.apparmor_restrict_unprivileged_userns), and the way round that is root's (an AppArmor
// profile, or a setuid chrome-sandbox). The panel's one page is its own, from a data: address, with
// no script but its preload and nothing loaded from anywhere, so there's nothing for a sandbox to hold.
//
// Linux only: on a Mac, Outpost's jobs are launchd's and the desktop app shows them
// (npm run panel -- --demo still shows the panel there, with a made-up state).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { autologinOf, GDM_CONFS, withAutologin } from "../desktop/panel/autologin.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NAME = "outpost-panel.service";
const UNIT = join(homedir(), ".config", "systemd", "user", NAME);

const say = (s: string) => console.log(s);
const KIOSK = process.argv.includes("--kiosk");
const SCREEN = process.argv.find((a) => a.startsWith("--screen="));
const PICTURES = process.argv.find((a) => a.startsWith("--wallpapers="))?.slice("--wallpapers=".length);
if (PICTURES !== undefined && !existsSync(PICTURES)) {
  console.error(`--wallpapers=${PICTURES}: there's no such folder.`);
  process.exit(1);
}
if (SCREEN && !/^--screen=\d{2,5}x\d{2,5}$/.test(SCREEN)) {
  console.error(`${SCREEN}: give the screen's size as WIDTHxHEIGHT, as in --screen=800x480.`);
  process.exit(1);
}
const sd = (...args: string[]) => execFileSync("systemctl", ["--user", ...args], { stdio: "inherit" });

const AUTOLOGIN = process.argv.includes("--autologin") ? true : process.argv.includes("--no-autologin") ? false : null;

// GDM logging this user in by itself, or not: the conf made new (autologin.ts) and put in place with sudo.
function setAutologin(on: boolean) {
  const conf = GDM_CONFS.find((f) => existsSync(f));
  if (!conf) {
    say(on ? "No GDM here (no custom.conf in /etc/gdm3 or /etc/gdm): set up automatic login in this desktop's own login manager." : "No GDM here: nothing to take away.");
    return;
  }
  const user = userInfo().username;
  const was = readFileSync(conf, "utf8");
  const next = withAutologin(was, on ? user : null);
  if (next === was) { say(on ? `GDM already logs ${user} in at boot.` : "GDM doesn't log anyone in by itself."); return; }
  if (on && autologinOf(was) && autologinOf(was) !== user) say(`GDM logs ${autologinOf(was)} in at boot now; changing it to ${user}.`);
  const dir = mkdtempSync(join(tmpdir(), "outpost-gdm-"));
  try {
    writeFileSync(join(dir, "custom.conf"), next);
    say(`Changing ${conf} with sudo (the old one is kept as ${conf}.before-outpost)…`);
    execFileSync("sudo", ["cp", "-n", conf, `${conf}.before-outpost`], { stdio: "inherit" });
    execFileSync("sudo", ["install", "-m", "644", "-o", "root", "-g", "root", join(dir, "custom.conf"), conf], { stdio: "inherit" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
  say(on ? `GDM logs ${user} in at boot from the next start.` : "GDM asks for a login at boot again from the next start.");
}

if (process.platform !== "linux") {
  console.error("The panel is for the Linux box that runs Outpost under systemd. To look at it here: npm run panel -- --demo");
  process.exit(1);
}

if (process.argv.includes("--remove")) {
  if (existsSync(UNIT)) {
    try { sd("disable", "--now", NAME); } catch { /* already stopped */ }
    rmSync(UNIT);
    sd("daemon-reload");
    say("The panel is stopped, and won't start with the desktop again.");
  } else say("The panel isn't set up here.");
  if (AUTOLOGIN === false) setAutologin(false);
  process.exit(0);
}

// Electron's own binary: npm leaves it out when the install skipped downloads (ELECTRON_SKIP_BINARY_DOWNLOAD).
const require = createRequire(import.meta.url);
let electron = "";
try { electron = require("electron") as string; } catch { /* not downloaded */ }
if (!electron || !existsSync(electron)) {
  say("Downloading Electron's binary (it wasn't installed)…");
  execFileSync(process.execPath, [join(ROOT, "node_modules", "electron", "install.js")], { cwd: ROOT, stdio: "inherit" });
  delete require.cache[require.resolve("electron")];
  electron = require("electron") as string;
}

say("Building the panel…");
execFileSync(process.execPath, ["--import", "tsx", join(ROOT, "scripts", "desktop-build.ts")], { cwd: ROOT, stdio: "inherit" });

// Node for what the panel runs (git, npm, the desktop build after a pull), at a path that lasts
// past this shell: fnm's per-shell folder is gone at the next boot (scripts/keep/service.sh, lasting_bin).
const nodeBin = /fnm_multishells|^\/run\/|^\/tmp\//.test(process.execPath) ? realpathSync(process.execPath) : process.execPath;
const PATH = [dirname(nodeBin), join(homedir(), ".local", "bin"), "/usr/local/bin", "/usr/bin", "/bin"].join(":");

// One word for a unit file, in double quotes, with what systemd would otherwise expand escaped.
const q = (s: string) => `"${s.replace(/[\\"]/g, "\\$&").replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;

// On the kiosk, Chromium keeps its own key in a file rather than the login keyring: after an
// automatic login the keyring is still locked, and Chromium would ask for its password on the
// touch screen. The panel keeps nothing secret.
const kioskArgs = KIOSK ? ["--password-store=basic"] : [];

const env = [`PATH=${PATH}`, ...["HUB_PORT"].flatMap((v) => (process.env[v] ? [`${v}=${process.env[v]}`] : []))];
mkdirSync(dirname(UNIT), { recursive: true });
writeFileSync(UNIT, `[Unit]
Description=Outpost: ${KIOSK ? "the panel on the box's own screen" : "the panel in the top bar"}
PartOf=graphical-session.target
After=graphical-session.target

[Service]
WorkingDirectory=${ROOT}
ExecStart=${[electron, "--ozone-platform=x11", "--no-sandbox", ...kioskArgs, join(ROOT, "desktop", "dist", "panel.cjs"), ...(KIOSK ? ["--kiosk"] : []), ...(KIOSK && SCREEN ? [SCREEN] : []), ...(KIOSK && PICTURES ? [`--wallpapers=${resolve(PICTURES)}`] : [])].map(q).join(" ")}
${env.map((e) => `Environment=${q(e)}`).join("\n")}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=graphical-session.target
`);
sd("daemon-reload");
sd("enable", NAME);
try {
  sd("restart", NAME);
  say(KIOSK
    ? "The panel is running on the box's own screen, and the dot is in the top bar. It starts with the desktop from now on."
    : "The panel is running: look for the dot in the top bar. It starts with the desktop from now on.");
} catch {
  say("Set up. It starts the next time someone logs in at this machine's screen.");
}
if (AUTOLOGIN !== null) setAutologin(AUTOLOGIN);
