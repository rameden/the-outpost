// Make Outpost.app, the desktop app you open from Finder: desktop/dist/Outpost.app.  npm run app:build
//
// The app is a launcher tied to this checkout, not a copy of Outpost. It's Electron's own bundle
// (a clone of the one in node_modules, as `npm run app` uses: scripts/desktop-bundle.ts) with
// Outpost's name, icon and a bundle id of its own, and in it a small loader (desktop/loader.ts)
// and a note of where this checkout is (desktop/checkout.ts). Opened, it runs
// desktop/dist/main.cjs from the checkout, the file `npm run app` runs. So after a `git pull`,
// building that file again is all the app needs (this command does that first; so does
// `npm run app`), and the bundle is only made again when what it was made from changes:
// Electron's version, the icon, the plist's lines, the loader, the checkout's place or its version.
//
// Made by hand and not with @electron/packager: the bundle differs from Electron's own by a
// handful of plist keys, an icon and two small files, which the tools macOS ships (plutil, sips,
// iconutil, codesign) already do for `npm run app`; the packager would add a dependency tree and
// its own download of Electron to do the same, and most of what it's for (an asar of the app's
// code, pruned node_modules, other systems) isn't wanted by a launcher.
//
// Signed ad hoc, the whole bundle, so macOS takes it as one app with its own id on this Mac. It
// isn't signed with a Developer ID or notarised, so it won't open on another Mac without being
// let through by hand, and it's tied to this checkout's path anyway.
//
// With an id of its own the app also answers to macOS for the files it reads, where `npm run app`
// goes by the terminal's permissions. So for a checkout under Documents, Desktop or Downloads,
// macOS asks once whether Outpost may read that folder, and the app waits on the answer; "Don't
// Allow" gets the loader's box saying so. The same goes for the microphone, asked for the first
// time a page dictates. Each permission is kept against the bundle as signed, so macOS asks again
// after the bundle has been made again (tried with the microphone: it did).
//
// It's left in desktop/dist. `npm run app:install` runs this and then puts a copy of it in
// /Applications (scripts/desktop-install.ts); nothing puts it in the Dock.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { NOTE, noteFor } from "../desktop/checkout.ts";
import { BUNDLE_ID, INSTALLING, MADE_FROM, askedNote, runningFrom } from "../desktop/install.ts";
import { DIST, NAME, NOINDEX, ROOT, cloneBundle, electronBundle, iconMark, plistMark, run } from "./desktop-bundle.ts";

const APP = join(DIST, `${NAME}.app`);
const RESOURCES = join("Contents", "Resources");
// Run as the first half of `npm run app:install`, what's said names that command and leaves the
// closing lines to it.
const installing = Boolean(process.env[INSTALLING]);
const command = installing ? "npm run app:install" : "npm run app:build";

if (process.platform !== "darwin") {
  console.error("npm run app:build and app:install make the macOS app. On this system, npm run app starts Outpost's desktop app from the checkout.");
  process.exit(1);
}

// The loader, built to one CommonJS file as the main process is (scripts/desktop-build.ts).
const built = await build({
  entryPoints: [join(ROOT, "desktop", "loader.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  write: false,
  logLevel: "warning",
});
const loader = built.outputFiles[0].text;

const version = String(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version ?? "0.0.0");
const madeFrom = `${JSON.stringify({
  electron: electronBundle().version,
  icon: iconMark(),
  plist: plistMark(),
  loader: createHash("sha256").update(loader).digest("hex"),
  checkout: ROOT,
  version,
  id: BUNDLE_ID,
}, null, 2)}\n`;

const signed = () => { try { run("codesign", ["--verify", "--deep", "--strict", APP]); return true; } catch { return false; } };
const where = `desktop/dist/${NAME}.app`;

if (existsSync(join(APP, MADE_FROM)) && readFileSync(join(APP, MADE_FROM), "utf8") === madeFrom && signed()) {
  console.log(`${where} is up to date: it runs this checkout as it's now built.`);
  process.exit(0);
}

// Making it again takes the old one away, which an app that's open wouldn't survive.
const open = runningFrom(execFileSync("ps", ["-axo", "command="], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }), APP);
if (open) {
  console.error(`${where} is open, and it has to be made again (Electron, the icon, the plist, the loader or the checkout's version changed). Quit Outpost, then run ${command} again.`);
  process.exit(1);
}

cloneBundle(APP, join(NOINDEX, "making-app.app"), (making) => {
  const plist = join(making, "Contents", "Info.plist");
  const set = (key: string, value: string) => run("plutil", ["-replace", key, "-string", value, plist]);
  set("CFBundleIdentifier", BUNDLE_ID);
  set("CFBundleShortVersionString", version);
  set("CFBundleVersion", version);
  // The program takes the app's name too, so that's what a process list says. (Its helpers keep
  // Electron's names: that's where Electron looks for them first.)
  renameSync(join(making, "Contents", "MacOS", "Electron"), join(making, "Contents", "MacOS", NAME));
  set("CFBundleExecutable", NAME);

  // What Electron runs when the app is opened: Contents/Resources/app, a package of three files.
  const app = join(making, RESOURCES, "app");
  mkdirSync(app);
  writeFileSync(join(app, "package.json"), `${JSON.stringify({ name: "outpost-app", productName: NAME, version, main: "main.cjs", private: true }, null, 2)}\n`);
  writeFileSync(join(app, "main.cjs"), loader);
  writeFileSync(join(app, NOTE), noteFor(ROOT));
  writeFileSync(join(making, MADE_FROM), madeFrom);

  // Last, since the signature seals everything above.
  run("codesign", ["--force", "--deep", "--sign", "-", making]);
  run("codesign", ["--verify", "--deep", "--strict", making]);
});

console.log(`Made ${where} (Electron ${electronBundle().version}, ${BUNDLE_ID}). It runs Outpost from ${ROOT}.`);
if (!installing) {
  console.log(`Open it from Finder, or:  open ${JSON.stringify(APP)}`);
  console.log(`To keep it with your other apps:  npm run app:install  (puts a copy in /Applications)`);
  // Said here because the first time it's opened is when macOS asks, and the app shows nothing until it's answered.
  const asked = askedNote(ROOT, homedir());
  if (asked) console.log(asked);
}
