// Put Outpost.app where apps live: /Applications/Outpost.app.  npm run app:install
// Another folder:  npm run app:install -- --to ~/Applications
//
// It builds first, as `npm run app:build` does (scripts/desktop-build.ts, then
// scripts/desktop-app.ts), and then copies desktop/dist/Outpost.app into the folder: a clone
// where the disk allows it, so the copy takes next to no room. The copy is the same launcher,
// tied to this checkout, so after a `git pull` it's `npm run app:build` (or this) that brings it
// up to date, and the copy in the folder only changes when the app itself was made again.
//
// What it decides, and why, is in desktop/install.ts: the copy is replaced only when the app as
// built differs from it (macOS asks again about a checkout under Documents for a new app, so a
// needless copy costs a prompt), never while it's open, never when it's an Outpost.app this
// didn't make, and never into an Applications folder from a linked git worktree. It doesn't use
// sudo: a folder it can't write is said to be that.
//
// The copy is put together beside where it's going, under a name Finder doesn't show, and moved
// into place whole; the one it replaces is moved aside first and put back if that fails.

import { execFileSync, spawnSync } from "node:child_process";
import { gitSafe } from "../src/utils/gitsafe.ts";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { againFor } from "../desktop/checkout.ts";
import { INSTALLING, MADE_FROM, askedNote, cantWrite, checkoutOf, folderFrom, fromWorktree, isApplications, mainCheckoutFrom, planFor, runningFrom } from "../desktop/install.ts";
import { DIST, NAME, ROOT, run } from "./desktop-bundle.ts";

function stop(said: string): never { console.error(said); process.exit(1); }
// What the system said, in a line: the end of what a command printed, or the error's own code.
const why = (e: unknown) => {
  const err = e as NodeJS.ErrnoException & { stderr?: Buffer | string };
  const printed = String(err.stderr ?? "").trim().split("\n").pop();
  return printed || err.code || err.message || String(e);
};

if (process.platform !== "darwin") stop("npm run app:install puts the macOS app in /Applications. On this system, npm run app starts Outpost's desktop app from the checkout.");

const home = homedir();
// npm runs this in the checkout; a folder given relative is taken from where the command was typed.
const asked = folderFrom(process.argv.slice(2), home, process.env.INIT_CWD || process.cwd());
if ("wrong" in asked) stop(asked.wrong);
let folder = asked.folder;
try { folder = realpathSync(folder); } catch { /* not there yet: made below */ }

// Before anything is built or written: an app tied to a worktree doesn't belong with the apps.
const git = (() => {
  try { return execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: gitSafe(process.env), timeout: 10_000 }).trim().split("\n"); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ETIMEDOUT") stop("Git took too long to say whether this is the main checkout, so nothing was built or installed. Try again."); return []; } // no git, or not a repository: nothing to clean it up
})();
const main = mainCheckoutFrom(git[0] ?? "", git[1] ?? "");
if (main && isApplications(folder, home)) stop(fromWorktree(ROOT, main, folder));

// The folder, before the wait for a build. /Applications is always there; another may not be yet.
try {
  mkdirSync(folder, { recursive: true });
  folder = realpathSync(folder);
  accessSync(folder, constants.W_OK);
} catch (e) { stop(cantWrite(folder, home, why(e))); }

// Build, as app:build does. The two scripts say for themselves what they did or couldn't.
for (const script of ["desktop-build.ts", "desktop-app.ts"]) {
  const ran = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), join(ROOT, "scripts", script)], { cwd: ROOT, stdio: "inherit", env: { ...process.env, [INSTALLING]: "1" } });
  if (ran.status !== 0) process.exit(ran.status ?? 1);
}

const built = join(DIST, `${NAME}.app`);
const to = join(folder, `${NAME}.app`);
const read = (app: string) => { try { return readFileSync(join(app, MADE_FROM), "utf8"); } catch { return null; } };
const sound = (app: string) => { try { run("codesign", ["--verify", "--deep", "--strict", app]); return true; } catch { return false; } };
const record = read(built);
if (record === null) stop(`${built} has no record of what it was made from. Run npm run app:build, then this again.`);
const was = read(to);
const again = againFor(to);

const plan = planFor({
  built: record,
  there: existsSync(to),
  record: was,
  sound: sound(to),
  open: runningFrom(execFileSync("ps", ["-axo", "command="], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }), to),
});

if (plan === "same") {
  console.log(`${to} is up to date: it's the app as now built, and runs Outpost from ${ROOT}.`);
  process.exit(0);
}
if (plan === "foreign") stop(`There's an ${NAME}.app in ${folder} that this command didn't put there, so it's left as it is. Move it away, or pick another folder:  npm run app:install -- --to <folder>`);
if (plan === "quit") stop(`${to} is open, and it has to be replaced (the app was made again since it was put there). Quit Outpost, then run ${again} again.`);

// Put together beside where it's going, and checked before anything there is touched.
const making = join(folder, `.${NAME}.app.installing`);
const aside = join(folder, `.${NAME}.app.replaced`);
try {
  rmSync(making, { recursive: true, force: true });
  run("cp", ["-cR", built, making]);
} catch (e) {
  rmSync(making, { recursive: true, force: true });
  stop(cantWrite(folder, home, why(e)));
}
if (!sound(making)) {
  rmSync(making, { recursive: true, force: true });
  stop(`The copy made in ${folder} didn't keep the app's signature, so it wasn't put in place. ${built} is still there to open.`);
}

try {
  if (plan === "replace") {
    rmSync(aside, { recursive: true, force: true });
    renameSync(to, aside);
  }
  try { renameSync(making, to); }
  catch (e) { if (plan === "replace") renameSync(aside, to); throw e; }
} catch (e) {
  rmSync(making, { recursive: true, force: true });
  stop(`macOS didn't let this command ${plan === "replace" ? "replace" : "make"} ${to} (${why(e)}).${plan === "replace" ? ` Move that copy to the Trash, then run ${again} again.` : ""}`);
}
// The old one is out of the way and the new one is in place: what's left is tidying.
try { rmSync(aside, { recursive: true, force: true }); } catch { console.error(`The copy that was replaced is still at ${aside}; it can be thrown away.`); }

const from = checkoutOf(was);
console.log(plan === "replace"
  ? `Replaced ${to} with the app as now built. ${from && from !== ROOT ? `It ran Outpost from ${from}, and now runs it from ${ROOT}.` : `It runs Outpost from ${ROOT}.`}`
  : `Put ${NAME}.app in ${folder}. It runs Outpost from ${ROOT}.`);
console.log(`Open it from Finder, Spotlight or Launchpad, or:  open ${JSON.stringify(to)}`);
const note = askedNote(ROOT, home);
if (note) console.log(note);
