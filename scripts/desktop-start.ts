// Start the desktop app: Electron on desktop/dist/main.cjs. `npm run app` runs this after the build
// (scripts/desktop-build.ts), and what follows `--` goes on to the app.
//
// On macOS the name in the menu bar, the Dock and the app switcher is the name of the app bundle
// the program runs from, and Electron's own bundle in node_modules says "Electron"; nothing the
// app does once it's running changes it. So there this runs the app from a copy of that bundle
// that says Outpost and carries Outpost's icon: desktop/dist/mac.noindex/Outpost.app, made the
// first time and again when Electron's version or the icon changes.
//
// The copy is a clone (APFS shares the files, so it takes next to no room) with two things changed:
// the names in its Info.plist and its icon. Electron's signature is the one the linker gave its
// program and covers neither, so the copy runs as it is and is the same program to the keychain.
// Its folder ends in .noindex so Spotlight doesn't offer the copy as an app: opened on its own it
// has no Outpost in it, only Electron's welcome page. An app you can open from Finder is a later step.
//
// Off macOS, and if the copy can't be made, it's Electron as installed, as before.

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NAME = "Outpost";
const ICON = join(ROOT, "desktop", "icon.png");
const HOME = join(ROOT, "desktop", "dist", "mac.noindex");
const COPY = join(HOME, `${NAME}.app`);
const MADE_FROM = join(COPY, "Contents", "Resources", "made-from.txt"); // what the copy was made from
const ICON_SIZES = [16, 32, 128, 256, 512]; // each at 1x and 2x: what an .icns holds

// Under plain Node the electron package is the path to its program.
const installed = createRequire(import.meta.url)("electron") as unknown as string;

const run = (cmd: string, args: string[]) => { execFileSync(cmd, args, { stdio: ["ignore", "ignore", "pipe"] }); };

// The program to run: the copy's on macOS, made first if it's missing or out of date.
function program(): string {
  if (process.platform !== "darwin") return installed;
  const bundle = resolve(dirname(installed), "..", ".."); // …/Electron.app/Contents/MacOS/Electron
  const within = join("Contents", "MacOS", "Electron");
  try {
    const icon = statSync(ICON);
    const from = `${readFileSync(join(dirname(bundle), "version"), "utf8").trim()} ${icon.size} ${Math.round(icon.mtimeMs)}`;
    if (existsSync(MADE_FROM) && readFileSync(MADE_FROM, "utf8") === from) return join(COPY, within);

    const making = join(HOME, "making.app");
    rmSync(making, { recursive: true, force: true });
    mkdirSync(HOME, { recursive: true });
    run("cp", ["-cR", bundle, making]);
    const plist = join(making, "Contents", "Info.plist");
    for (const key of ["CFBundleName", "CFBundleDisplayName"]) run("plutil", ["-replace", key, "-string", NAME, plist]);

    const set = join(HOME, "icon.iconset");
    rmSync(set, { recursive: true, force: true });
    mkdirSync(set);
    for (const size of ICON_SIZES) {
      for (const [times, tag] of [[1, ""], [2, "@2x"]] as const) {
        run("sips", ["-z", String(size * times), String(size * times), ICON, "--out", join(set, `icon_${size}x${size}${tag}.png`)]);
      }
    }
    run("iconutil", ["-c", "icns", set, "-o", join(making, "Contents", "Resources", "electron.icns")]);
    rmSync(set, { recursive: true, force: true });

    writeFileSync(join(making, "Contents", "Resources", "made-from.txt"), from);
    rmSync(COPY, { recursive: true, force: true });
    renameSync(making, COPY);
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
