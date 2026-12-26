// Updating Outpost from the star chart. The app runs this checkout's code, so updating it is
// moving the checkout's main forward to what's been merged, and then starting again on it.
//
// Looking (status): fetch main's upstream (origin/main) and say how far behind it this checkout
// is, with the commits an update would bring. A fetch is kept for half an hour unless asked
// afresh, so the page can ask each time it loads.
//
// Updating (apply): only a fast-forward of main, never a merge or a rebase, so a checkout with
// commits of its own on main, or on another branch, is left alone and says why. Git itself
// refuses when an edit that isn't committed is in a file the update changes. After the move it
// installs packages when package.json or its lock changed, and builds the desktop app's main
// process again when the desktop shell changed (it's what the app loads as it starts). Last, it
// builds what the next start runs from the new code: the page, and with `npm run prod` the server
// too. Both are left beside the ones in use and put in place by that start (builds.service.ts), so
// the outposts still running the old server go on with the page made for it. A start builds
// whatever isn't there by then, too: that's for a checkout moved by hand, and for an update made
// by an Outpost from before this. Building here as well means a build that fails is known while
// what's running still runs.
//
// What an update has left to do is kept on disk from before main moves until every step after it
// has worked (camp/.update-unfinished.json: the commit it set out from). So an install that failed,
// or that the machine went down in the middle of, isn't taken for an update that's done: the status
// says so, restarting waits for it, and updating again does what's left even with nothing new to
// bring in, or with no network to look for anything new. What's left is worked out from that commit,
// however many tries (and commits) it takes.
//
// The same file says whose update it is while one is going: the process at it and the npm (or build)
// it started, each by its pid and start time. The chart and the Linux box's panel each have an
// updater, and an npm install outlives a chart that was killed, so while either process is there the
// update is under way, wherever it was started: nobody starts a second one over it, and nobody but
// its own updater takes the file away.
//
// It asks first when work is going (`work`: the outposts with a run going or a request waiting, and
// any where that can't be told), and looks once more just before anything moves. With something to do
// and work going, apply() moves nothing and throws WorkGoing, which names them; whoever asked shows
// that and asks again with `anyway`, the go-ahead. So an update nobody is there to answer for doesn't
// happen: it's refused, with why. With nothing
// going, or nothing to do, nothing is asked.
//
// What's running doesn't change until it starts again: the chart and every outpost hold the code
// they started with (what they load later than that, they hold from soon after they start:
// utils/later.ts). `running` is the commit the chart started on, so the page can say a restart
// is due even after a `git pull` made in a terminal. What's built has a record of the code it was
// built from, so the status also says when that isn't the code here now (`builds`), whatever moved it.
//
// Next to nothing from the rest of the camp: the chart (scripts/launch.ts) and the Linux box's panel
// use it. (utils/gitsafe.ts knows nothing of the camp: git here runs nothing the checkout's own
// config names.)

import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { runGit } from "../../utils/gitrun.js";
import { gitSafe, gitSafeFor } from "../../utils/gitsafe.js";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { campFile } from "../../config/paths.js";
import { readJsonOr, writeAtomic } from "../../utils/atomic.js";
import { withFileLock } from "../../utils/filelock.js";
import { loadLater } from "../../utils/later.js";
import { processStart, stillGoing } from "../../utils/procstart.js";
import { BUILD_SCRIPT, buildId, builtAt, isBuilt, isLive, isReady, mixed, reasonIn, type Part } from "./builds.service.js";
import { goingLine, type Going } from "../../shared/going.js";

export const BRANCH = "main";
export const FRESH_MS = 30 * 60_000;
const SHOWN = 30; // commits listed

export type Commit = { sha: string; subject: string; when: string };
export type UpdateStatus = {
  branch: string;      // the checkout's branch, "" when it's on none
  upstream: string;    // where main comes from ("origin/main"), "" when it has nowhere
  head: string;        // the checkout's commit now (short)
  running: string;     // the commit the chart started on (short)
  behind: number;      // commits on the upstream that aren't here
  ahead: number;       // commits here that aren't on the upstream
  commits: Commit[];   // what an update brings, newest first
  checked: string;     // when the upstream was last fetched (ISO), "" if never
  restart: boolean;    // the checkout has moved since the chart started: start again to run it. So is a build in place that isn't from this code
  canRestart: boolean; // the desktop app or a job (launchd, systemd) keeps the chart running, so it can start again
  unfinished?: string; // an update moved the checkout, but what comes after hasn't all worked: why. Updating again finishes it
  builds?: { needed: Part[]; says: string }; // what's built to be run isn't from the code here, or the server's was built again: which nothing has built yet, and how it stands
  underway?: boolean;  // it isn't left: it's being done now, here or by another process, so there's nothing to do but wait
  blocked?: string;    // why this checkout can't be updated from here
  error?: string;      // why the last look failed (no network, no access)
};
export type UpdateResult = { status: UpdateStatus; did: string[]; appAgain?: string };

// Refused because work is going, with nothing moved. The go-ahead is apply({ anyway: true }).
export class WorkGoing extends Error {
  readonly going: Going[];
  constructor(going: Going[]) {
    super(`${goingLine(going)}. Nothing was updated.`);
    this.going = going;
  }
}

export type Ran = { ok: boolean; out: string; cut?: boolean }; // cut: it never answered (it took too long), which isn't a no
// (`began` hears the pid of what was started, for a command that isn't git.)
export type Run = (cmd: string, args: string[], timeoutMs?: number, began?: (pid: number) => void) => Promise<Ran>;

// A command in the checkout, never waiting on a password (a remote that needs one fails instead).
export const runIn = (root: string): Run => async (cmd, args, timeoutMs = 60_000, began) => {
  const mine: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes" };
  // (A checkout whose git settings couldn't be read: git isn't run, and the step failed saying so.)
  const env = cmd === "git" ? await gitSafeFor(root, args, mine, { network: true }).catch((e: Error) => e) : mine;
  if (env instanceof Error) return { ok: false, out: env.message, cut: true };
  if (cmd === "git") {
    const r = await runGit(args, { cwd: root, env, limitMs: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
    return { ok: r.ok, out: `${r.out}${r.err}`.trim(), ...(r.cut ? { cut: true } : {}) };
  }
  return new Promise<Ran>((done) => {
    const child = execFile(cmd, args, { cwd: root, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, env },
      (err, stdout, stderr) => done({ ok: !err, out: `${stdout}${stderr}`.trim() || (err ? err.message : "") }));
    if (child.pid) began?.(child.pid);
  });
};

// The checkout's commit as the chart starts (the one it and its outposts run), "" if it isn't one.
export function headNow(root: string): string {
  try { return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: gitSafe(process.env), timeout: 10_000 }).trim(); }
  catch { return ""; }
}

const electronVersion = (root: string) => {
  try { return String(JSON.parse(readFileSync(join(root, "node_modules", "electron", "package.json"), "utf8")).version ?? ""); }
  catch { return ""; }
};

// Files that change what the desktop app's main process is (scripts/desktop-build.ts), and the
// ones that change the app bundle itself (scripts/desktop-app.ts), which only app:install makes again.
const SHELL = /^(desktop\/(?!dist\/)|scripts\/desktop-)/;
const BUNDLE = /^desktop\/(loader\.ts|checkout\.ts|icon\.png)$/;
const PACKAGES = /^(package\.json|package-lock\.json)$/;

const lastLines = (s: string, n = 6) => s.split("\n").filter(Boolean).slice(-n).join("\n");

// An update's note on disk (see the top). One that can't be read is one all the same, from nobody
// knows where.
type Proc = { pid: number; start: string | null };
type Left = {
  from: string; electron: string; why: string;
  packages?: "in";              // nothing is owed to node_modules: only what comes after is left
  builds?: "left";              // nothing is left but the page's and the server's builds
  by?: Proc & { token: string }; // the updater at it now
  child?: Proc;                 // and what it started
};
const leftIn = (root: string) => join(root, campFile(".update-unfinished.json"));
function readLeft(root: string): Left | null {
  const file = leftIn(root);
  if (!existsSync(file)) return null;
  const was = readJsonOr(file, null) as Partial<Record<keyof Left, unknown>> | null;
  const text = (x: unknown) => (typeof x === "string" ? x : "");
  const proc = (x: unknown): Proc | null => {
    const p = x as Partial<Proc> | null | undefined;
    return p && Number.isSafeInteger(p.pid) && p.pid! > 0 ? { pid: p.pid!, start: typeof p.start === "string" ? p.start : null } : null;
  };
  const by = proc(was?.by), child = proc(was?.child);
  return {
    from: text(was?.from), electron: text(was?.electron), why: text(was?.why),
    ...(was?.packages === "in" ? { packages: "in" as const } : {}),
    ...(was?.builds === "left" ? { builds: "left" as const } : {}),
    ...(by ? { by: { ...by, token: text((was?.by as { token?: unknown }).token) } } : {}), ...(child ? { child } : {}),
  };
}

// The updates this process is at, by their tokens: its own pid says nothing about one that's over.
const atIt = new Set<string>();
// The process at this update now, or null: it was left.
const whoIsAt = (left: Left): number | null =>
  left.by && (left.by.pid === process.pid ? atIt.has(left.by.token) : stillGoing(left.by)) ? left.by.pid
  : left.child && stillGoing(left.child) ? left.child.pid : null;

// Whether a checkout's node_modules are in doubt: an update is at them, or stopped before they were in.
export function packagesInDoubt(root: string): "under way" | "unfinished" | null {
  const left = readLeft(root);
  return !left || left.packages === "in" ? null : whoIsAt(left) ? "under way" : "unfinished";
}

const NAMES: Record<Part, string> = { page: "page", server: "server" };
const named = (parts: Part[]) => parts.map((p) => NAMES[p]).join(" and ");

// How what's built stands against the code in the checkout: undefined when it's all of that code.
// `stale` is what's in place and isn't; `needed` is what of that no build is waiting for; `mixed`,
// the page and the server in place are of different code.
export function buildsSay(b: { stale: Part[]; needed: Part[]; at: string; head: string; failed: boolean; again: boolean; mixed?: boolean }): UpdateStatus["builds"] {
  const { stale, needed } = b, one = needed.length === 1;
  const from = b.at && b.at !== b.head ? ` (what's in place is from ${b.at.slice(0, 7)})` : "";
  const apart = b.mixed ? " Until then the page and the server aren't of the same code, so parts of the page may not work." : "";
  if (needed.length && b.failed) return { needed, says: `The ${named(needed)} couldn't be built when Outpost started, so it's running the build from before${from}. Its log says why, and a restart tries again.${apart}` };
  if (needed.length) return { needed, says: `The ${named(needed)} ${one ? "isn't" : "aren't"} built from the code here now${from}: ${one ? "it's" : "they're"} built as Outpost starts.${apart}` };
  if (stale.length) return { needed, says: `The new ${named(stale)} ${stale.length === 1 ? "is built and goes" : "are built and go"} in place as Outpost starts.${apart}` };
  return b.again ? { needed, says: "The server has been built again since what's running started." } : undefined;
}

// `builds`: what's built to be run here, the page unless told otherwise (and the server, for a chart
// on the production build). `unbuilt`: the chart's start couldn't build it, and runs the build before.
export function updater(o: { root: string; running: string; canRestart: boolean; work: () => Going[] | Promise<Going[]>; builds?: Part[]; unbuilt?: boolean; run?: Run; now?: () => number }) {
  const run = o.run ?? runIn(o.root);
  const now = o.now ?? Date.now;
  const git = (...args: string[]) => run("git", args);
  let fetchedAt = 0;
  let fetchError = "";
  let going: Promise<UpdateResult> | null = null;
  // What was left was done after the chart had started on this very commit: it runs with the old packages.
  let finishedSince = false;
  // Only what has been built here: a checkout nothing was ever started in has no page to keep up.
  const builds = o.builds ?? ["page"], had = builds.filter((p) => isBuilt(o.root, p));
  const built = () => builds.filter((p) => had.includes(p) || isBuilt(o.root, p));
  // The outposts hold the server they started with; the page they read afresh.
  const serverAtStart = had.includes("server") ? buildId(o.root, "server") : "";
  const buildsNow = (head: string) => {
    const parts = built(), stale = parts.filter((p) => !isLive(o.root, p));
    return buildsSay({
      stale, needed: stale.filter((p) => !isReady(o.root, p)), head, failed: !!o.unbuilt,
      at: stale.map((p) => builtAt(o.root, p)).find(Boolean) ?? "",
      again: had.includes("server") && buildId(o.root, "server") !== serverAtStart,
      mixed: parts.length > 1 && mixed(o.root),
    });
  };

  const leftFile = leftIn(o.root);
  const noting = <T>(fn: () => T): T => withFileLock(`${leftFile}.lock`, fn);
  const writeLeft = (left: Left) => writeAtomic(leftFile, JSON.stringify(left) + "\n");
  const UNDERWAY = { unfinished: "An update is under way.", underway: true };
  const whatsLeft = (branch: string): Pick<UpdateStatus, "unfinished" | "underway"> => {
    const left = readLeft(o.root);
    if (!left) return {};
    if (whoIsAt(left)) return UNDERWAY;
    if (branch !== BRANCH) return {}; // what's installed for another branch is its owner's business
    // Only builds were left, and they've been made since: by a start, or by hand.
    if (left.builds && built().every((p) => isReady(o.root, p))) return {};
    return { unfinished: `The last update didn't finish: ${left.why || "it was cut off partway"}. Update again to finish it, before Outpost restarts.` };
  };

  // Where the checkout is. What's left of an update is read last, so it's as it is when this answers.
  async function look(fresh: boolean): Promise<UpdateStatus> {
    const status = await lookAt(fresh);
    return { ...status, ...whatsLeft(status.branch) };
  }

  async function lookAt(fresh: boolean): Promise<UpdateStatus> {
    const on = await git("symbolic-ref", "--short", "-q", "HEAD"), at = await git("rev-parse", "--short=12", "HEAD");
    const branch = on.ok ? on.out : "", head = at.ok ? at.out : "";
    const up = await git("rev-parse", "--abbrev-ref", "--symbolic-full-name", `${BRANCH}@{upstream}`);
    const upstream = up.ok ? up.out : "";
    const builds = buildsNow(head);
    const base: UpdateStatus = { branch, upstream, head, running: o.running, behind: 0, ahead: 0, commits: [], checked: fetchedAt ? new Date(fetchedAt).toISOString() : "", restart: !!o.running && !!head && (head !== o.running || finishedSince || !!builds), canRestart: o.canRestart, ...(builds ? { builds } : {}) };
    const unsaid = [on, at, up].find((r) => r.cut);
    if (unsaid) return { ...base, error: `Git couldn't say where this checkout is: ${lastLines(unsaid.out, 3)}` };
    if (!upstream) return { ...base, blocked: `${BRANCH} here doesn't follow a branch anywhere else, so there's nowhere to update it from.` };

    if (fresh || !fetchedAt || now() - fetchedAt > FRESH_MS) {
      const slash = upstream.indexOf("/");
      const got = await run("git", ["fetch", "--quiet", "--no-tags", upstream.slice(0, slash), upstream.slice(slash + 1)], 60_000);
      fetchedAt = now();
      fetchError = got.ok ? "" : lastLines(got.out, 3) || "git fetch failed.";
    }
    const status: UpdateStatus = { ...base, checked: new Date(fetchedAt).toISOString(), ...(fetchError ? { error: fetchError } : {}) };

    // Counted from main (not HEAD), so a checkout on another branch still says how far main is behind.
    const count = await git("rev-list", "--left-right", "--count", `${BRANCH}...${upstream}`);
    if (!count.ok) return { ...status, error: `Git couldn't say how far ${BRANCH} is behind ${upstream}: ${lastLines(count.out, 3)}` };
    const counts = count.out.split(/\s+/).map(Number);
    status.ahead = counts[0] || 0;
    status.behind = counts[1] || 0;
    if (status.behind) {
      const log = await git("log", `--max-count=${SHOWN}`, "--format=%h%x1f%s%x1f%cI", `${BRANCH}..${upstream}`);
      status.commits = (log.ok ? log.out : "").split("\n").filter(Boolean).map((l) => { const [sha, subject, when] = l.split("\x1f"); return { sha, subject, when }; });
    }
    if (branch !== BRANCH) status.blocked = `This checkout is on ${branch ? `the branch ${branch}` : "no branch"}, not ${BRANCH}, and Outpost runs whatever it's on. Switch it back to ${BRANCH} to update it here.`;
    else if (status.ahead && status.behind) status.blocked = `${BRANCH} here has ${status.ahead} ${status.ahead === 1 ? "commit" : "commits"} that ${upstream} doesn't, so it can't just move forward. Sort that out in a terminal first.`;
    return status;
  }

  const elsewhere = (pid: number) => new Error(`An update of this checkout is under way already (process ${pid}). Wait for it to finish, then look again.`);

  async function apply(token: string, anyway: boolean): Promise<UpdateResult> {
    const there = readLeft(o.root), other = there && whoIsAt(there);
    if (other) throw elsewhere(other);
    const before = await look(true);
    // Left from an update before: finished here, with whatever is new, or by itself when main can't
    // move or there's no looking for anything new.
    const leftBefore = () => (before.branch === BRANCH ? readLeft(o.root) : null);
    const offline = !!before.upstream && !!before.error && before.error === fetchError;
    if (before.error && !(offline && leftBefore())) throw new Error(offline ? `Couldn't reach ${before.upstream}: ${before.error}` : before.error);
    if (before.blocked && !leftBefore()) throw new Error(before.blocked);
    const move = before.behind > 0 && !before.blocked && !offline;
    if (!move && !leftBefore()) return { status: before, did: ["Already up to date."] };
    const refuseUnderWork = async () => {
      const busy = anyway ? [] : await o.work();
      if (busy.length) throw new WorkGoing(busy);
    };
    await refuseUnderWork();

    const start = await git("rev-parse", "HEAD");
    if (!start.ok) throw new Error(`Git couldn't say which commit this checkout is on, so nothing was moved: ${lastLines(start.out, 3)}`);
    // Noted before anything moves, so however this ends the next update knows, and as ours, so that
    // nobody else starts on it meanwhile. (What stopped the last try is no longer why.)
    const by = { pid: process.pid, start: processStart(process.pid), token };
    const take = () => noting(() => {
      const there = readLeft(o.root), at = there && whoIsAt(there);
      if (at) return at;
      const was = leftBefore();
      const left: Left = { from: was ? was.from : start.out, electron: was ? was.electron : electronVersion(o.root), why: "" };
      writeLeft({ ...left, by });
      return { was: was && { ...left, why: was.why, ...(was.packages ? { packages: was.packages } : {}), ...(was.builds ? { builds: was.builds } : {}) }, left };
    });
    let took: ReturnType<typeof take>;
    try { took = take(); }
    catch (e) { throw new Error(`The update couldn't be noted (${e instanceof Error ? e.message : String(e)}), so nothing was moved.`); }
    if (typeof took === "number") throw elsewhere(took);
    const { was, left } = took;
    // The note as this update leaves it, or null: nothing is left. Only while it's still ours.
    const note = (next: Left | null) => noting(() => {
      if (readLeft(o.root)?.by?.token !== token) return;
      if (next) writeLeft(next); else rmSync(leftFile, { force: true });
    });
    const did: string[] = [];
    // A step after the move didn't work: noted with why, for the status and the next try.
    const unfinished = (why: string, says: string) => {
      try { note({ ...left, why }); } catch { /* it's noted already, without why */ }
      return new Error(`${[...did, says].join(" ")}`);
    };
    const began = (pid: number) => { try { note({ ...left, by, child: { pid, start: processStart(pid) } }); } catch { /* this process is noted */ } };

    // What this process itself (the star chart) has still to load, while its files are the ones it started from.
    await loadLater();
    // Again, for what began meanwhile: from here on it's moving. (Only what was left before is still to do.)
    await refuseUnderWork().catch((e) => { note(was); throw e; });
    if (move) {
      const moved = await git("merge", "--ff-only", "--quiet", before.upstream);
      if (moved.cut) throw unfinished(`moving ${BRANCH} forward was cut off`, `Moving ${BRANCH} forward was cut off (${lastLines(moved.out, 3)}), so some files may already be the new ones. Run git status in the checkout before you restart.`);
      if (!moved.ok) {
        // Nothing moved: only what was left before is still to do.
        note(was);
        throw new Error(`Git wouldn't move ${BRANCH} forward:\n${lastLines(moved.out)}`);
      }
      did.push(`Moved ${BRANCH} forward ${before.behind} ${before.behind === 1 ? "commit" : "commits"}, to ${before.upstream}.`);
    }
    const diff = left.from ? await git("diff", "--name-only", "-z", left.from, "HEAD") : { ok: false, out: "" };
    if (diff.cut) throw unfinished("git couldn't say which files changed", `But git couldn't say which files changed, so run npm install in the checkout, or update again, then restart:\n${lastLines(diff.out, 3)}`);
    // Where it set out from isn't known (any more): then everything may have changed.
    const changed = diff.ok ? diff.out.split("\0").filter(Boolean) : null;
    const any = (what: RegExp) => !changed || changed.some((f) => what.test(f));

    if (any(PACKAGES)) {
      const npm = await run("npm", ["install", "--no-audit", "--no-fund"], 10 * 60_000, began);
      if (!npm.ok) throw unfinished("npm install failed", `${did.length ? "But npm" : "npm"} install failed, so restart only once it has worked. Update again to try it again:\n${lastLines(npm.out)}`);
      did.push(changed ? "Installed packages: package.json changed." : "Installed packages.");
    }
    left.packages = "in";
    note({ ...left, by });
    const shellBuilt = existsSync(join(o.root, "desktop", "dist", "main.cjs"));
    if (shellBuilt && any(SHELL)) {
      const built = await run(process.execPath, ["--import", "tsx", join("scripts", "desktop-build.ts")], 2 * 60_000, began);
      if (!built.ok) throw unfinished("the desktop app's shell didn't build", `${did.length ? "But the" : "The"} desktop app's shell didn't build. Update again to try it again (npm run app builds it too):\n${lastLines(built.out)}`);
      did.push("Built the desktop app's shell again.");
    }
    left.builds = "left";
    note({ ...left, by });
    const made: Part[] = [];
    for (const part of built()) {
      if (isReady(o.root, part)) continue;
      const ran = await run(process.execPath, ["--import", "tsx", BUILD_SCRIPT[part], "--next", "--if-stale"], 10 * 60_000, began);
      const why = reasonIn(ran.out); // (each error on a line; the status has room for the first)
      if (!ran.ok) throw unfinished(`the new ${NAMES[part]} didn't build${why && ` (${why.split("\n")[0]})`}`, `${did.length ? "But the" : "The"} new ${NAMES[part]} didn't build, so restart only once it has. What's running keeps the one it has. Update again to try it again:\n${why || lastLines(ran.out)}`);
      made.push(part);
    }
    if (made.length) did.push(`Built the new ${named(made)}, for when Outpost starts again.`);
    note(null);
    if (was && !was.builds) finishedSince = true; // (new builds waiting say so themselves)
    if (!did.length) did.push("Nothing was left to do from the last update.");
    if (offline) did.push(`Couldn't reach ${before.upstream} to look for anything newer.`);
    const bundleChanged = any(BUNDLE) || (!!left.electron && electronVersion(o.root) !== left.electron);
    const appAgain = bundleChanged && existsSync(join(o.root, "desktop", "dist", "Outpost.app"))
      ? "The app's own bundle changed too. Once Outpost has started again, quit it and run npm run app:install in the checkout, then open it again."
      : undefined;
    return { status: await look(false), did, ...(appAgain ? { appAgain } : {}) };
  }

  return {
    status: async (fresh = false): Promise<UpdateStatus> => { const s = await look(fresh); return going ? { ...s, ...UNDERWAY } : s; },
    // Why a restart should wait (an update under way, or one that didn't finish), without a fetch.
    unfinished: async (): Promise<string | undefined> => {
      if (going) return UNDERWAY.unfinished; // (before it has noted anything, too: it's looking at what's new)
      if (!existsSync(leftFile)) return undefined;
      const on = await git("symbolic-ref", "--short", "-q", "HEAD");
      return going ? UNDERWAY.unfinished : whatsLeft(on.ok ? on.out : on.cut ? BRANCH : "").unfinished;
    },
    // Whether this checkout's packages can be run on now: null, or why an outpost on its code should
    // wait. (Not on another branch: there the update can't be finished from here, and what's
    // installed is its owner's business.)
    packages: async (): Promise<ReturnType<typeof packagesInDoubt>> => {
      const doubt = packagesInDoubt(o.root);
      if (doubt !== "unfinished") return doubt ?? (going && !existsSync(leftFile) ? "under way" : null);
      const on = await git("symbolic-ref", "--short", "-q", "HEAD");
      return on.cut || on.out === BRANCH ? packagesInDoubt(o.root) : null;
    },
    // One at a time: a second ask while one is going waits on that one. (One with the go-ahead, behind
    // one that's refused for want of it, then goes itself.)
    // Noted by whoever is about to put this checkout's files on main some other way (catchup.service.ts,
    // before it checks main out): where the files were, as an update that didn't finish. So however that
    // ends, updating again installs and builds for everything that changed since, with no network too.
    // One owed from further back is kept as it is. It answers with how to take the note back, for when
    // nothing moved after all, and throws when an update is under way.
    owe: (from: string, why: string): (() => void) => noting(() => {
      const there = readLeft(o.root), at = there && whoIsAt(there);
      if (at) throw elsewhere(at);
      if (there) return () => {};
      writeLeft({ from, electron: electronVersion(o.root), why });
      return () => noting(() => {
        const now = readLeft(o.root);
        if (now && !now.by && now.from === from && now.why === why) rmSync(leftFile, { force: true });
      });
    }),
    apply: ({ anyway = false }: { anyway?: boolean } = {}): Promise<UpdateResult> => {
      const start = () => {
        const token = randomUUID();
        atIt.add(token);
        return going = apply(token, anyway).finally(() => { atIt.delete(token); going = null; });
      };
      if (!going) return start();
      return anyway ? going.catch((e) => { if (e instanceof WorkGoing) return going ?? start(); throw e; }) : going;
    },
  };
}
