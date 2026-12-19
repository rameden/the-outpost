// Start the desktop app: Electron on desktop/dist/main.cjs. `npm run app` runs this after the build
// (scripts/desktop-build.ts), and what follows `--` goes on to the app.
//
// On macOS the name in the menu bar, the Dock and the app switcher is the name of the app bundle
// the program runs from, and Electron's own bundle in node_modules says "Electron"; nothing the
// app does once it's running changes it. So there this runs the app from a copy of that bundle
// that says Outpost and carries Outpost's icon: desktop/dist/mac.noindex/Outpost.app, made the
// first time and again when Electron's version, the icon or the plist's lines change
// (scripts/desktop-bundle.ts).
//
// The copy has two things changed: its Info.plist (the names, and the microphone's usage line)
// and its icon. Electron's signature is the one the linker gave its program and covers neither,
// so the copy runs as it is and is the same program to the keychain. Started from a terminal, it
// goes by the terminal's permissions, the microphone's among them. Its folder ends in .noindex so Spotlight doesn't offer the copy as
// an app: opened on its own it has no Outpost in it, only Electron's welcome page. The app you
// open from Finder is a different copy, with a loader in it: `npm run app:build` makes that one
// (scripts/desktop-app.ts).
//
// Off macOS, and if the copy can't be made, it's Electron as installed, as before.

import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NAME, NOINDEX, ROOT, cloneBundle, electronBundle, electronProgram, iconMark, plistMark } from "./desktop-bundle.ts";

const COPY = join(NOINDEX, `${NAME}.app`);
const MADE_FROM = join("Contents", "Resources", "made-from.txt"); // in the copy: what it was made from

// The program to run: the copy's on macOS, made first if it's missing or out of date.
function program(): string {
  const installed = electronProgram();
  if (process.platform !== "darwin") return installed;
  const within = join("Contents", "MacOS", "Electron");
  try {
    const from = `${electronBundle().version} ${iconMark()} ${plistMark()}`;
    if (existsSync(join(COPY, MADE_FROM)) && readFileSync(join(COPY, MADE_FROM), "utf8") === from) return join(COPY, within);
    cloneBundle(COPY, join(NOINDEX, "making.app"), (making) => writeFileSync(join(making, MADE_FROM), from));
    return join(COPY, within);
  } catch (e) {
    console.error(`Couldn't make the app's own copy of Electron, so the menu bar says Electron: ${e instanceof Error ? e.message : String(e)}`);
    return installed;
  }
}

// From here on it's what node_modules/electron/cli.js does: run it, pass signals on, end as it ends.
const child = spawn(program(), [join(ROOT, "desktop", "dist", "main.cjs"), ...process.argv.slice(2)], { stdio: "inherit" });
let closed = false;
child.on("close", (code, signal) => {
  closed = true;
  if (code === null) { console.error(`The app was stopped by ${signal}.`); process.exit(1); }
  process.exit(code);
});
for (const signal of ["SIGINT", "SIGTERM", "SIGUSR2"] as const) process.on(signal, () => { if (!closed) child.kill(signal); });
