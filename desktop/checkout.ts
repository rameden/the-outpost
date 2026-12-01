// Outpost.app and its checkout. The app you open from Finder (made by `npm run app:build`,
// scripts/desktop-app.ts) is a launcher, not a copy of Outpost: it holds a small loader
// (desktop/loader.ts) and a note of where the checkout is, and runs desktop/dist/main.cjs from
// there. So a `git pull` and a build changes what the app runs, and the app is only made again
// when Electron, the icon or the checkout's place changes. `npm run app:install` puts a copy of
// it in /Applications (desktop/install.ts), and that copy runs the same loader.
//
// This is the note, and what the loader decides from it. Nothing here imports Electron, so
// `node --test` runs it (desktop/checkout.test.ts).

import { posix } from "node:path";

// The paths here are macOS's (the app is only made there), whatever system the tests run on.
const { join } = posix;

// The note's file, beside the loader in the bundle (Contents/Resources/app).
export const NOTE = "checkout.json";

// How main.ts knows the loader started it and not `npm run app`: the loader puts the bundle's
// path in the environment under this name, and main.ts takes it out again before it starts
// anything, so the chart and the outposts never see it.
export const STARTED_BY = "OUTPOST_APP_BUNDLE";

// The note as it's written into the bundle.
export function noteFor(checkout: string): string {
  return `${JSON.stringify({ checkout }, null, 2)}\n`;
}

// The checkout a note names, or null when it names none (the file is missing, or isn't the note).
export function checkoutIn(note: string | null): string | null {
  if (note === null) return null;
  try {
    const at = (JSON.parse(note) as { checkout?: unknown } | null)?.checkout;
    return typeof at === "string" && at.startsWith("/") ? at : null;
  } catch { return null; }
}

// The file the loader runs, or what to tell whoever opened the app when it can't.
export type Found = { main: string; checkout: string } | { message: string; detail: string };

// What the loader sees at a path. "refused" is macOS keeping the app out: a checkout under
// Documents, Desktop or Downloads is one the system asks about the first time an app reads it,
// and "Don't Allow" there looks to the app like a file it isn't permitted to open.
export type Seen = "there" | "missing" | "refused";

// From the error opening a path gave (its code), or none when it opened.
export function seenFrom(code?: string): Seen {
  if (code === undefined) return "there";
  return code === "EPERM" || code === "EACCES" ? "refused" : "missing";
}

// The command that makes an app again, for the copy that's asking: the one in the checkout's own
// desktop/dist is made by app:build, and one put anywhere else by app:install (which builds
// first), told the folder when it isn't /Applications. `bundle` is the app's own path.
const BUILT = "npm run app:build";
export function againFor(bundle: string | null): string {
  if (!bundle || bundle.endsWith("/desktop/dist/Outpost.app")) return BUILT;
  const folder = posix.dirname(bundle);
  return folder === "/Applications" ? "npm run app:install" : `npm run app:install -- --to ${JSON.stringify(folder)}`;
}

// What to say when the system keeps the app out of `path`.
export function refused(path: string): { message: string; detail: string } {
  return {
    message: "Outpost isn't allowed to read its checkout",
    detail: `macOS kept this app out of ${path}. It asks before an app reads a folder under Documents, Desktop or Downloads, and this app wasn't allowed. Turn it on in System Settings → Privacy & Security → Files and Folders → Outpost, then open the app again.`,
  };
}

// `again` is the command to name for making the app again (againFor): app:build unless told.
export function mainFor(note: string | null, look: (path: string) => Seen, again = BUILT): Found {
  const checkout = checkoutIn(note);
  if (!checkout) return { message: "Outpost.app is incomplete", detail: `It has no note of where Outpost's checkout is. Make the app again: run ${again} in the checkout.` };
  const folder = look(checkout);
  if (folder === "refused") return refused(checkout);
  if (folder === "missing") return { message: "Outpost's checkout isn't where it was", detail: `This app runs Outpost from ${checkout}, and that folder isn't there now. If it was moved, run ${again} in its new place to make the app again.` };
  const main = join(checkout, "desktop", "dist", "main.cjs");
  const file = look(main);
  if (file === "refused") return refused(main);
  if (file === "missing") return { message: "Outpost hasn't been built", detail: `${main} isn't there. Run ${again} in ${checkout}, then open the app again.` };
  return { main, checkout };
}
