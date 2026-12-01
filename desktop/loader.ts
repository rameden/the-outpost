// Outpost.app's loader: the whole of what the app bundle runs itself (Contents/Resources/app/main.cjs,
// built from this by scripts/desktop-app.ts). It reads the note of where the checkout is, and runs
// the checkout's desktop/dist/main.cjs, the same file `npm run app` runs. Everything the app does
// is in that file, so this one stays small and seldom needs building again.
//
// When the checkout has moved, was never built, or is in a folder macOS won't let the app read, it
// says so in a box and quits, since an app opened from Finder has nowhere else to say it. What it
// decides is in checkout.ts.

import { closeSync, openSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { app, dialog } from "electron";
import { NOTE, STARTED_BY, againFor, mainFor, refused, seenFrom, type Seen } from "./checkout.ts";

function tell(message: string, detail: string) {
  void app.whenReady().then(() => {
    dialog.showMessageBoxSync({ type: "error", title: "Outpost", message, detail, buttons: ["OK"] });
    app.exit(1);
  });
}

// Opening it for reading is the test: a folder the system keeps the app out of can still be seen
// to be there, and only says no when it's opened.
function look(path: string): Seen {
  try { closeSync(openSync(path, "r")); return "there"; }
  catch (e) { return seenFrom((e as NodeJS.ErrnoException).code ?? "unknown"); }
}

// …/Outpost.app/Contents/Resources/app → …/Outpost.app
const bundle = resolve(__dirname, "..", "..", "..");
// What to run to make this copy again: it differs for the one in the checkout and one installed.
const again = againFor(bundle);
const noteAt = join(__dirname, NOTE);
let note: string | null = null;
try { note = readFileSync(noteAt, "utf8"); } catch { /* no note: mainFor says so */ }
// The bundle itself can be in such a folder too (it's made in the checkout).
const found = note === null && look(noteAt) === "refused" ? refused(noteAt) : mainFor(note, look, again);

if ("main" in found) {
  process.env[STARTED_BY] = bundle;
  try { require(found.main); }
  catch (e) { tell("Outpost couldn't start", `${found.main} failed as it loaded:\n\n${e instanceof Error ? e.stack ?? e.message : String(e)}\n\nBuilding it again may help: ${again} in ${found.checkout}.`); }
} else tell(found.message, found.detail);
