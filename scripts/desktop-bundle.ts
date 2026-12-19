// Outpost's own copies of Electron's app bundle, on macOS. Two scripts make one each, and this is
// what they share: scripts/desktop-start.ts (the copy `npm run app` runs from) and
// scripts/desktop-app.ts (Outpost.app, the app you open from Finder).
//
// A copy is a clone (APFS shares the files, so it takes next to no room until one is changed)
// with the names and the lines in PLIST in its Info.plist and its icon changed, and then whatever the script that asked
// for it changes besides. It's made beside where it's going and moved into place whole, so a
// copy that's there is always a finished one.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const NAME = "Outpost";
export const ICON = join(ROOT, "desktop", "icon.png");
export const DIST = join(ROOT, "desktop", "dist");
// Where copies are made, and where the one `npm run app` runs from stays: a folder Spotlight
// leaves alone (its name ends in .noindex), so a copy that isn't an app on its own isn't offered as one.
export const NOINDEX = join(DIST, "mac.noindex");

const ICON_SIZES = [16, 32, 128, 256, 512]; // each at 1x and 2x: what an .icns holds

// Lines in the copy's Info.plist besides its names. macOS shows a usage description in the box
// where it asks whether the app may use something; Electron's own bundle has a generic one for the
// microphone, which this replaces. The microphone is for dictation in the message box: the page
// asks for sound only (desktop/windows.ts, permitted), and macOS asks once whether Outpost may.
// No entitlement goes with it: the copies are signed without the hardened runtime, and only an app
// with that (or in the App Sandbox) needs com.apple.security.device.audio-input.
export const PLIST: Record<string, string> = {
  NSMicrophoneUsageDescription:
    "Outpost uses the microphone for dictation in the message box. What you say is sent to the speech provider chosen in Settings to be written out, and isn't kept.",
};

// What a copy says it was made with, so one made before PLIST changed is made again.
export const plistMark = () => createHash("sha256").update(JSON.stringify(PLIST)).digest("hex").slice(0, 12);

export const run = (cmd: string, args: string[]) => { execFileSync(cmd, args, { stdio: ["ignore", "ignore", "pipe"] }); };

// Electron as installed: under plain Node the electron package is the path to its program.
export const electronProgram = () => createRequire(import.meta.url)("electron") as unknown as string;

// The bundle that program is in (macOS), and Electron's version.
export function electronBundle(): { bundle: string; version: string } {
  const bundle = resolve(dirname(electronProgram()), "..", ".."); // …/Electron.app/Contents/MacOS/Electron
  return { bundle, version: readFileSync(join(dirname(bundle), "version"), "utf8").trim() };
}

// The icon as it is now, for a copy to say which one it was made with.
export function iconMark(): string {
  const icon = statSync(ICON);
  return `${icon.size} ${Math.round(icon.mtimeMs)}`;
}

// Make a copy of Electron's bundle at `to`, named Outpost and with Outpost's icon. `change` is
// handed the copy before it's moved into place, to change what else it needs to; if anything
// throws, what was at `to` is left as it was. `making` is where it's put together.
export function cloneBundle(to: string, making: string, change: (making: string) => void) {
  rmSync(making, { recursive: true, force: true });
  mkdirSync(dirname(making), { recursive: true });
  mkdirSync(dirname(to), { recursive: true });
  run("cp", ["-cR", electronBundle().bundle, making]);
  const plist = join(making, "Contents", "Info.plist");
  for (const key of ["CFBundleName", "CFBundleDisplayName"]) run("plutil", ["-replace", key, "-string", NAME, plist]);
  for (const [key, value] of Object.entries(PLIST)) run("plutil", ["-replace", key, "-string", value, plist]);

  const set = `${making}.iconset`;
  rmSync(set, { recursive: true, force: true });
  mkdirSync(set);
  for (const size of ICON_SIZES) {
    for (const [times, tag] of [[1, ""], [2, "@2x"]] as const) {
      run("sips", ["-z", String(size * times), String(size * times), ICON, "--out", join(set, `icon_${size}x${size}${tag}.png`)]);
    }
  }
  run("iconutil", ["-c", "icns", set, "-o", join(making, "Contents", "Resources", "electron.icns")]);
  rmSync(set, { recursive: true, force: true });

  change(making);
  rmSync(to, { recursive: true, force: true });
  renameSync(making, to);
}
