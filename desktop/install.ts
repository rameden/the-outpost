// Putting Outpost.app where apps live: what `npm run app:install` decides (scripts/desktop-install.ts
// does it). The app made by `npm run app:build` sits in desktop/dist; this is the copy of it in
// /Applications, or in another folder the command is given.
//
// The copy is still a launcher tied to the checkout it was made in, so three things are decided
// with care. It's replaced only when the app as now built differs from it, since macOS keeps its
// say-so to read the checkout against the app as signed and asks again for a new one. It's never
// replaced while it's open. And it isn't put in an Applications folder from a linked git worktree,
// which goes away when the worktree is cleaned up and would leave an app that runs nothing.
//
// Nothing here imports Electron or touches a file, so `node --test` runs it
// (desktop/install.test.ts). The paths are macOS's, whatever system the tests run on.

import { posix } from "node:path";

// The app's id to macOS: what its settings, permissions and place in the Dock are kept under.
// Its own, so none of that is shared with other apps built on Electron.
export const BUNDLE_ID = "io.github.rameden.outpost";
// In the app: the record of what it was made from (scripts/desktop-app.ts writes it).
export const MADE_FROM = posix.join("Contents", "Resources", "made-from.json");
// Where the app goes unless the command is told another folder.
export const APPLICATIONS = "/Applications";
export const ownApplications = (home: string) => posix.join(home, "Applications");
// Set for the build `npm run app:install` runs first, so what that says fits the command typed.
export const INSTALLING = "OUTPOST_APP_INSTALLING";

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

// The folder the command's own arguments name (`-- --to <folder>`), or what's wrong with them.
// `from` is where the command was typed, for a folder given relative to it.
export function folderFrom(args: string[], home: string, from: string): { folder: string } | { wrong: string } {
  let to: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--to" && args[i + 1]) to = args[++i];
    else if (arg.startsWith("--to=") && arg.length > 5) to = arg.slice(5);
    else return { wrong: `npm run app:install takes one choice, the folder to put the app in:  npm run app:install -- --to <folder>  (it didn't understand ${JSON.stringify(arg)}).` };
  }
  if (to === null) return { folder: APPLICATIONS };
  if (to === "~") to = home;
  else if (to.startsWith("~/")) to = posix.join(home, to.slice(2));
  return { folder: posix.resolve(from, to) };
}

// Whether a folder is where apps are kept for good: /Applications or your own, or inside one.
export function isApplications(folder: string, home: string): boolean {
  return under(folder, APPLICATIONS) || under(folder, ownApplications(home));
}

// From what git says of a checkout (`git rev-parse --git-dir --git-common-dir`, as full paths):
// the main checkout when this one is a linked worktree of it, or null when it's the main one.
export function mainCheckoutFrom(gitDir: string, commonDir: string): string | null {
  if (!gitDir || !commonDir || gitDir === commonDir) return null;
  return posix.basename(commonDir) === ".git" ? posix.dirname(commonDir) : commonDir;
}

// Whether the app at `app` is open, from the process list (`ps -axo command=`): its own program
// and its helpers all run from inside the bundle.
export function runningFrom(ps: string, app: string): boolean {
  return ps.split("\n").some((line) => line.startsWith(`${app}/`));
}

// The checkout an app's record says it was made in, or null when the record isn't one of ours
// (no record, or another app's id): an app this command didn't make and so won't replace.
export function checkoutOf(record: string | null): string | null {
  if (record === null) return null;
  try {
    const made = JSON.parse(record) as { id?: unknown; checkout?: unknown } | null;
    return made?.id === BUNDLE_ID && typeof made.checkout === "string" ? made.checkout : null;
  } catch { return null; }
}

// What to do about the folder's Outpost.app. `built` is the record in the app as now built,
// `record` the one in the folder's (null without one); `there` is whether the folder has an
// Outpost.app at all, `sound` whether its signature still holds, `open` whether it's running.
//   put      nothing is there: copy it in
//   same     it's the app as built: leave it alone
//   replace  it's ours and differs: copy the new one in over it
//   quit     the same, but it's open: say to quit first
//   foreign  an Outpost.app this command didn't make: leave it alone and say so
export type Plan = "put" | "same" | "replace" | "quit" | "foreign";
export function planFor(at: { built: string; there: boolean; record: string | null; sound: boolean; open: boolean }): Plan {
  if (!at.there) return "put";
  if (checkoutOf(at.record) === null) return "foreign";
  if (at.record === at.built && at.sound) return "same";
  return at.open ? "quit" : "replace";
}

// The folder under your home that macOS asks about before an app reads it, when the checkout is
// in one; null when it's somewhere the system doesn't ask about.
export function askedAbout(checkout: string, home: string): string | null {
  return ["Documents", "Desktop", "Downloads"].find((folder) => checkout.startsWith(`${posix.join(home, folder)}/`)) ?? null;
}

// What to say of that, once the app has been made or put somewhere.
export function askedNote(checkout: string, home: string): string | null {
  const asked = askedAbout(checkout, home);
  return asked && `This checkout is under ${asked}: the first time the app is opened, and again after it has been made again, macOS asks whether Outpost may read files in your ${asked} folder. Allow it, or the app can't read the checkout.`;
}

// What to say when the app can't be put in an Applications folder from a linked worktree.
export function fromWorktree(checkout: string, main: string, folder: string): string {
  return `This checkout is a linked git worktree (${checkout}), and the app is tied to the checkout it's made in: put in ${folder}, it would run nothing once the worktree is cleaned up. Run npm run app:install in the main checkout instead: ${main}`;
}

// What to say when the folder can't be written. `why` is what the system said.
export function cantWrite(folder: string, home: string, why: string): string {
  const own = ownApplications(home);
  const other = under(folder, own)
    ? ""
    : under(folder, APPLICATIONS)
      ? ` Your own Applications folder does as well:  npm run app:install -- --to ~/Applications`
      : ` /Applications is where it goes without --to, and ~/Applications does as well.`;
  return `Outpost.app can't be put in ${folder}: that folder can't be written to (${why}). This command doesn't use sudo.${other}`;
}
