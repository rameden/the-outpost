// The star chart: the way into the app, one command for every outpost.  npm start
//
// Starts a small server on this machine (port 4700; HUB_PORT to choose) and opens its page: a
// star chart with a star for each outpost (Tosche Station, and those in ~/Outposts). Pick one to read about
// it, then Launch: the outpost's own server is started here, and the page goes to it, signed in.
//
//   npm start               the chart, opened in your browser
//   npm start -- --no-open  just print its address (in a terminal, as a one-time sign-in link)
//   npm start -- --dev      outposts start with the page reloading as you edit (like npm run ui)
//   npm start -- --prod     outposts start from the production build, dist/server.js under plain
//                           node (built first when the code has changed since; npm run prod
//                           typechecks, builds it, then runs this)
//   --in-app                the desktop app started it (desktop/main.ts), so it may ask the app
//                           to start again after an update, for as long as that app is there
//
// Outposts started from the chart run under this command: what they print shows here with their
// name in front, and stopping this (Ctrl-C) stops them. One that was already running by itself
// (npm run ui, npm run outpost -- start, launchd) is shown as running, and opened with a sign-in link
// asked of it.
//
// The chart keeps no outpost's key. To get you in, it passes on the one-time sign-in link the
// outpost's own server prints (src/services/outposts/hub.service.ts). For one started elsewhere it
// reads that outpost's key just long enough to ask it for a one-time link, as npm run outpost -- link
// does, and neither keeps the key nor sends it to the page.
//
// Everything asked of it takes the chart's own key (camp/.chart-key), from this machine as from any
// other: the page is served with nothing in it, so a command that can reach this machine's ports
// (as one the crew runs in the macOS sandbox can) gets nothing to ask with. A browser gets the key
// by a one-time sign-in link: this command opens the chart with one, the desktop app asks for one
// with the key it reads from the checkout, and for any other browser (one that opens the plain
// address without having signed in, or one on another machine in LAN mode, CAMP_LAN=1 as for an
// outpost) there's --link. What runs here as you (--link, --restart, --launch, scripts/keep/keep.sh,
// the desktop app, the panel) reads the key from its file and never sends it: it asks with a proof
// of it and gets its answer sealed (src/utils/keyedask.ts, askChart below), so whatever has the
// port when it asks (a process that took it while the chart was down) is sent nothing usable. An
// outpost it sends you into is at its port on the name you came in on. A request a proxy passed on
// is turned away. See hub.service.ts.
//
//   npm start -- --link     a one-time sign-in link for the running chart: for a browser here that
//                           hasn't signed in, and (in LAN mode) for another machine
//
// Updates: the page's Updates panel asks here how far this checkout is behind what's been merged,
// and moves it forward (src/services/outposts/update.service.ts). What's running keeps its code
// until it starts again. Started by the desktop app, or kept running as a job (launchd or systemd,
// scripts/keep/service.sh: OUTPOST_SUPERVISED=1), the chart can do that too, after an update or
// whenever it's asked (Restart in the Updates panel, or npm start -- --restart on its machine): it
// stops its outposts and exits with RESTART_EXIT, the app or the job starts it again on the new
// code, and it starts the outposts it had going again (camp/.chart-again.json). Each leaves that
// note once it's up, so one that didn't start is tried again the next time the chart starts. Under
// a plain npm start there's nothing to start it again, so the page says to.
//
// A chart the app started knows when that app has gone, however it went (quit, crashed, kill -9):
// the app holds the other end of the chart's input, and the system closes it (desktop/keeping.ts
// has the rules). The chart and its outposts carry on, so no run is cut off, but from then on it
// says it can't restart and refuses one with the reason, since nothing would start it again. The
// next app to open takes it over (POST /api/keep, from this machine with a proof of the key): the
// answer stays open as the pipe the first app's input was, the chart restarts when asked again,
// and that app stops it when it quits. A chart in a terminal or a job's is never taken over.
//
// Outposts are started from the chart and nothing else. Kept running as a job, the chart keeps
// that note of what it has going all the time, not only as it restarts: an outpost is noted when
// the chart starts it and dropped only when it's stopped from the page, so whatever was going
// starts again whenever the chart does (the machine started up, its job was stopped and started).
// The page says which are on that list, and takes off one that isn't up (Stop does it, too).
//
// An outpost with the nightly restart on (src/services/jobs/nightrestart.service.ts) ends itself with
// RESTART_EXIT, and the chart starts it again on this checkout's code: tried again, further and
// further apart, until it's up or is stopped from the page. It's on the list above meanwhile, so a
// chart that goes too starts it when it's back. Only an outpost the chart runs on this checkout's
// code is told it can do that; one on a branch is told to leave itself alone (comesback.service.ts).
//
// While an update's packages aren't in (it's under way, or it stopped before they were), no outpost
// is started on this checkout's code: what's installed may be half of each. The chart itself does
// start, since its page is where the update is finished; one restarted with --anyway takes the
// packages as they are.
//
//   npm start -- --restart  ask the running chart to start again, as its page's Restart does
//   npm start -- --launch <id>  have the running chart start an outpost (keep.sh start asks this)
//
// Running an outpost on a feature branch's code (scripts/branches.ts) is a test, and the chart
// treats it as one. It's asked for only from this machine (a browser here, the desktop app, a tool
// here with a proof of the key), never from across the network, since the branch's code runs here
// as you, outside the crew's sandbox. The ask says it was ticked through (confirmed: the page's box
// that says the code is untested and could break the outpost or change its data) and which commit
// the page showed (commit), and the worktree is never moved on by itself: it runs what was last
// pulled, and Pull newest (POST /api/branches/pull) is the only way it moves. It lasts until the
// outpost stops: a launch after that, a restart of the chart and a start of the machine all start
// it on this checkout's code. Nothing notes which branch it was on.

import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { createConnection } from "node:net";
import { fstatSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openDoor } from "../src/services/outposts/doors.service.ts";
import { stopsIn } from "../desktop/quitting.ts";
import { KEEP_PATH, appGone, keepRefusal, keeperOf, keepingFor, restartRefusal, restartTold, takenOver, tellsWhenGone, type Keeper } from "../desktop/keeping.ts";
import { HUB_PORT, atAddress, chartId, chartKey, hubAccess, hubHostOk, hubLanSettings, hubPage, hubRoute, outpostAddress, outpostFacts, runsGoing, signInLinkIn, type HubRoute } from "../src/services/outposts/hub.service.ts";
import { addressOf } from "../src/services/outposts/access.service.ts";
import { outpostsHome } from "../src/config/outpost.ts";
import { campFile } from "../src/config/paths.ts";
import { SIGN_IN_LINK_ENV } from "../src/services/outposts/signin-print.service.ts";
import { COMES_BACK_ENV, RESTART_EXIT } from "../src/services/outposts/comesback.service.ts";
import { readJsonOr, writeAtomic } from "../src/utils/atomic.ts";
import { sameSecret } from "../src/utils/hash.ts";
import { AskError, askWithKey, proofChecker, seal } from "../src/utils/keyedask.ts";
import { readLines } from "../src/utils/lines.ts";
import { letPrintsGo } from "../src/utils/prints.ts";
import { takesSignal } from "../src/utils/signals.ts";
import type { Releases } from "../src/services/outposts/releases.service.ts";
import { WorkGoing, headNow, updater } from "../src/services/outposts/update.service.ts";
import { workGoing } from "../src/services/outposts/going.service.ts";
import { ASSET_CACHE, UI_CSP, UI_DIST, UI_NOT_BUILT, uiAsset } from "../src/services/outposts/ui-files.service.ts";
import { ROOT, prepareBuilds, writeReleaseNotesNow, create, listening, outposts, prepareFor, signInLink, spawnOutpost, type Place, type RunMode } from "./outpost.ts";
import { checkBranch, dropBranch, listBranches, pullBranch, type BranchInfo, type Code } from "./branches.ts";

// What src/services/outposts/releases.service.ts keeps, read as a file: importing that module would hold the terminal open (scripts/release-notes.ts).
const RELEASES_FILE = join(ROOT, campFile("releases.json"));
const readReleases = (): Releases => {
  const r = readJsonOr(RELEASES_FILE, null) as Releases | null;
  return r && Array.isArray(r.releases) ? r : { checked: "", repo: "", releases: [] };
};

// The exit that asks the desktop app to start again (desktop/main.ts has the same number), and by
// which an outpost asks the chart to start it again.
export { RESTART_EXIT };
// How long before an outpost that restarted itself and didn't come up is tried again: twice as long each time.
const BACK_FIRST_MS = 15_000, BACK_MOST_MS = 10 * 60_000;

const HERE_ID = "_here"; // this checkout's outpost; the others go by their folder's name, which never starts with _
const idOf = (o: Place) => (o.dir === ROOT ? HERE_ID : basename(o.dir));
const SIGN_IN_MINUTES = 10;
const KEY_FILE = (root: string) => join(root, campFile(".chart-key"));
// The outposts it had going when it was asked to restart, to start again once it's back.
const AGAIN_FILE = (root: string) => join(root, campFile(".chart-again.json"));

// Does something answer on this port at this address of this machine? (The one a browser on the
// network reached the chart at: an outpost started without LAN mode listens on 127.0.0.1 alone.)
const answersAt = (address: string, port: number) => new Promise<boolean>((done) => {
  const s = createConnection({ host: address.replace(/^::ffff:/, ""), port });
  s.setTimeout(400);
  s.once("connect", () => { s.destroy(); done(true); });
  s.once("error", () => done(false));
  s.once("timeout", () => { s.destroy(); done(false); });
});

// An outpost this command started.
type Kid = {
  child: ChildProcess;
  base: string;                              // where its page is, once it has said
  waiting: ((link: string | null) => void)[]; // launches waiting on its next sign-in link
  tail: string[];                            // the last things it printed, for when it fails to start
  code: Code | null;                         // the branch it runs, or null: this checkout's code
  over: Promise<void>;                       // done once it has ended (or never started at all)
  stopping: Promise<void> | null;            // asked to stop, until it has
};

// A launch on its way: what the page is sent to, and whether it was stopped before it got there
// (which also ends the branch it was getting ready).
type Start = { url: Promise<string>; want: string | null; stopped: boolean; ending: AbortController };

// What a launch asks to run: a branch, null for this checkout's code, or undefined for either
// (what's running is gone into as it is, and one that isn't starts on this checkout's code).
type Want = string | null | undefined;

// Why a launch on a branch is turned away before anything of it is fetched or run: asked across
// the network, or without the page's box ticked. null: it may go on.
export function branchLaunchRefusal(route: { via: string }, body: Record<string, unknown>): { status: number; error: string; confirm?: true } | null {
  if (route.via !== "here") return { status: 403, error: "A branch's code runs on this machine as you, so it's launched only from here: open the star chart on this machine, or in the desktop app, to try it." };
  if (body.confirmed !== true) return { status: 400, error: "Tick the box that says you understand this branch's code is untested and could break this outpost or change its data, then launch it.", confirm: true };
  return null;
}

export function startHub({
  port = HUB_PORT, mode = "src" as RunMode, log = (s: string) => console.log(s), root = ROOT, restart = null as (() => void) | null,
  keyFile = KEY_FILE(root), againFile = AGAIN_FILE(root),
  lan = hubLanSettings(root), reachable = answersAt, remember = false,
  // Who keeps it (desktop/keeping.ts): with a way to restart and nothing said, something that always starts it again.
  keeper = (restart ? "job" : "terminal") as Keeper, pid = process.pid,
  unbuilt = false, // the production build couldn't be made as it started, so it runs the one from before
  probe = listening, spawnIt = spawnOutpost, prepare = prepareFor, writeNotes = writeReleaseNotesNow, backMs = BACK_FIRST_MS, // the tests' own
} = {}) {
  const access = hubAccess(lan);
  // This start's own mark, on every answer: a page waiting through a restart knows it's back when it changes.
  const boot = randomBytes(6).toString("hex");
  // The chart's key, which everything asked of it takes: read (or made) as it starts to listen.
  let kept: string | null = null;
  const key = () => (kept ??= chartKey(keyFile)!);
  // What asks from this machine without sending the key (desktop app, panel, --link, --restart,
  // keep.sh): a proof of it, each once and none from before this start, answered sealed under it
  // (src/utils/keyedask.ts), so whatever had taken the port would have been sent nothing usable.
  const checkProof = proofChecker(key);
  const sealing = new WeakMap<http.ServerResponse, Buffer>(); // the answers to seal, and under what
  const codes = new Map<string, number>(); // one-time sign-in codes → when each lapses
  const newCode = () => {
    const code = randomBytes(16).toString("hex");
    codes.set(code, Date.now() + SIGN_IN_MINUTES * 60_000);
    if (codes.size > 20) codes.delete(codes.keys().next().value!); // the oldest unused ones lapse
    return code;
  };
  const takeCode = (code: string) => { const until = codes.get(code); codes.delete(code); return until !== undefined && Date.now() < until; };
  // In LAN mode the outposts it starts are on the network too, under the same names.
  const lanFor = access.lan ? { CAMP_LAN: "1", ...(lan.CAMP_NAMES ? { CAMP_NAMES: lan.CAMP_NAMES } : {}) } : {};
  const updates = updater({ root, running: headNow(root), canRestart: !!restart, work: () => workGoing(outposts(), (o) => kids.has(idOf(o))),
    // What an update builds for the next start. (With --dev the outposts' page comes from Vite, and is built from every edit.)
    builds: mode === "prod" ? ["page", "server"] : mode === "dev" ? [] : ["page"], unbuilt });
  // Whether whoever keeps the chart is still there to start it again (desktop/keeping.ts), which
  // is what a restart goes by. An app's chart learns its app has gone (appWent: the pipe from it
  // closed) and carries on; `holder` is the open answer to an app that took it over since.
  let keeping = keepingFor(restart ? keeper : "terminal");
  let holder: http.ServerResponse | null = null;
  const appWent = () => { const now = appGone(keeping); keeping = now.keeping; if (now.say) log(now.say); };
  const kids = new Map<string, Kid>();
  const starting = new Map<string, Start>();
  const wanted = new Map<string, string>(); // the branch each one starting was asked for
  const stops = new Map<string, number>();  // how often each has been stopped from the page
  // Set as the chart closes, or is about to for a restart: nothing more is started, and the note
  // stays as it is for the next one. `ending` ends a branch being got ready.
  let closing = false;
  const ending = new AbortController();
  const refuseIfClosing = () => { if (closing) throw new Error("The star chart is closing: launch it once the chart is up again."); };

  // The outposts to start again (againFile), by id. Not which branch any ran: a run on a branch is a
  // test, and one started again is on this checkout's code. The file is the list, read each time
  // it's changed. A job (remember) lists all it has going, the whole time; otherwise the list is
  // made by a restart, and is of those not back yet.
  const readNote = () => readJsonOr(againFile, null) as { ids?: unknown; branches?: unknown; anyway?: unknown } | null;
  const listed = (): string[] => { const ids = readNote()?.ids; return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []; };
  let asIs = false; // told to run on the packages as they are (--restart --anyway), until an update is asked for
  const list = (ids: Iterable<string>) => {
    const all = [...new Set(ids)];
    try { if (all.length || remember || closing) writeAtomic(againFile, JSON.stringify({ ids: all, ...(closing && asIs ? { anyway: true } : {}) }) + "\n"); else rmSync(againFile, { force: true }); }
    catch (e) { log(`Couldn't note the outposts to start again: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const unlist = (id: string) => { const was = listed(); if (was.includes(id)) list(was.filter((x) => x !== id)); };
  // One is up, started here or (here: false) found running already.
  const cameUp = (id: string, here = true) => {
    if (closing) return;
    if (!remember) unlist(id);
    else if (here) list([...listed(), ...[...kids].filter(([, k]) => k.base && !k.stopping).map(([x]) => x), id]);
  };

  // The branches to pick from (scripts/branches.ts), asked of GitHub afresh at most every few minutes.
  let fetchedAt = 0;
  const branchList = async (fresh: boolean): Promise<BranchInfo[]> => {
    const fetch = fresh || Date.now() - fetchedAt > 5 * 60_000;
    if (fetch) fetchedAt = Date.now();
    return listBranches(ROOT, { fetch });
  };

  const nextLink = (kid: Kid, ms: number) => new Promise<string | null>((done) => {
    const got = (link: string | null) => { clearTimeout(timer); done(link); };
    const timer = setTimeout(() => { kid.waiting = kid.waiting.filter((w) => w !== got); done(null); }, ms);
    kid.waiting.push(got);
  });

  function run(o: Place, code: Code | null): Kid {
    const id = idOf(o);
    const child = spawnIt(o, mode, ["pipe", "pipe", "pipe"], { CAMP_CHART: `http://localhost:${port}/`, [SIGN_IN_LINK_ENV]: "1", [COMES_BACK_ENV]: code ? "branch" : "yes", ...lanFor }, code?.dir ?? ROOT); // so it prints its sign-in link to us (signin-print.ts)
    let ended = () => {};
    const kid: Kid = { child, base: "", waiting: [], tail: [], code, over: new Promise<void>((done) => { ended = done; }), stopping: null };
    kids.set(id, kid);
    const read = (stream: NodeJS.ReadableStream | null) => {
      if (stream) readLines(stream, (line) => {
        const link = signInLinkIn(line);
        if (link) {
          kid.base = link.replace(/#.*$/, "");
          // A link someone here is waiting for goes to them alone: it works once.
          const first = kid.waiting.shift();
          if (first) return first(link);
        }
        kid.tail.push(line); if (kid.tail.length > 12) kid.tail.shift();
        log(`[${o.name}] ${line}`);
      });
    };
    read(child.stdout); read(child.stderr);
    // Writing to an outpost that has just gone fails on its pipe a moment later, as an event:
    // with nobody listening for it, that would take the chart and every other outpost down.
    child.stdin?.on("error", () => {});
    const gone = (said: string) => {
      if (kids.get(id) === kid) kids.delete(id);
      for (const w of kid.waiting.splice(0)) w(null);
      log(`[${o.name}] ${said}`);
      ended();
    };
    child.on("exit", (status) => {
      const restarts = status === RESTART_EXIT && !code && !kid.stopping && !closing;
      gone(restarts ? "restarting itself." : `stopped${status ? ` (exit ${status})` : ""}.`);
      if (restarts) void comeBack(o);
    });
    // One that couldn't be started at all (its folder has gone) says so here, and never exits.
    child.on("error", (e) => { if (child.pid === undefined) { kid.tail.push(e.message); gone(`couldn't be started: ${e.message}`); } });
    return kid;
  }

  // Start an outpost that restarted itself again (see the top). Whoever launches it meanwhile, on
  // whatever code, or stops it from the page, has the last word.
  async function comeBack(o: Place) {
    const id = idOf(o), stopped = stops.get(id);
    const over = () => closing || kids.has(id) || stops.get(id) !== stopped;
    list([...listed(), id]);
    for (let wait = backMs; ; wait = Math.min(wait * 2, BACK_MOST_MS)) {
      try { return void await launch(o); }
      catch (e) {
        if (over()) return;
        log(`Couldn't start Outpost ${o.name} again: ${e instanceof Error ? e.message : String(e)}\nIt's tried again in ${Math.round(wait / 1000)} seconds.`);
      }
      await new Promise<void>((done) => { setTimeout(done, wait).unref(); });
      if (over()) return;
    }
  }

  // Where to send the page so it lands in this outpost: a fresh sign-in link, from what it prints
  // when it's one we started, else asked of it with its key (a window with no address bar and no
  // past visits, like the desktop app's, has no other way in). If that asking fails, its plain
  // address: a browser that has been there before opens it by itself.
  // want: the code to run it on (Want). One the chart started on other code is stopped and started
  // again on it; one started elsewhere can't be, so it's said.
  // expect: on a branch, the commit the page showed (scripts/branches.ts: when the worktree is at
  // another, nothing of it is run).
  // One launch of an outpost at a time: `starting` is set before anything is waited on, so a second
  // ask, however close, waits on the first and goes into what it started. (One started elsewhere at
  // the same moment is turned away, or turns ours away, by the server's own claim on the outpost:
  // src/services/outposts/claim.service.ts.)
  async function launch(o: Place, want: Want = undefined, expect?: string): Promise<string> {
    const id = idOf(o);
    refuseIfClosing();
    if (want) want = checkBranch(ROOT, want);
    const before = starting.get(id);
    if (before) {
      // The same thing asked for twice fails for both; one asked for on other code, or after the
      // first was stopped, has its own go. Stopping it stops every launch asked for until then.
      const doomed = before.stopped, stopped = stops.get(id);
      try { await before.url; } catch (e) { if (!doomed && (want === undefined || want === before.want)) throw e; }
      if (stops.get(id) !== stopped) throw stoppedEarly(o);
      return launch(o, want, expect);
    }
    const ours = kids.get(id);
    if (ours?.base && !ours.stopping && (want === undefined || (ours.code?.branch ?? null) === want)) {
      // Enter in an outpost's terminal prints a new link: press it for them.
      const wait = nextLink(ours, 4000);
      // (One that's on its way out has no pipe to write to: the wait below then gives its plain address.)
      try { if (ours.child.stdin?.writable) ours.child.stdin.write("\n"); } catch { /* it has gone */ }
      return (await wait) ?? ours.base;
    }
    const start: Start = { url: Promise.resolve(""), want: want ?? null, stopped: false, ending: new AbortController() };
    start.url = begin(o, start, expect).finally(() => { starting.delete(id); wanted.delete(id); });
    starting.set(id, start);
    if (want) wanted.set(id, want);
    return start.url;
  }

  // Into one that's running but isn't ours: a link asked of it with its key. Never longer than a
  // few seconds: an outpost that's stuck still gets its plain address.
  async function into(o: Place): Promise<string> {
    const plain = `http://localhost:${o.port}/`;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<string>((done) => { timer = setTimeout(() => done(plain), 4000); });
    try { return await Promise.race([signInLink(o).catch(() => plain), late]); } finally { clearTimeout(timer); }
  }

  const stoppedEarly = (o: Place) => new Error(`Outpost ${o.name} was stopped before it was up.`);
  // This checkout's code waits for its packages (see the top).
  const packagesIn = async (o: Place) => {
    const doubt = await updates.packages();
    if (doubt === "under way") throw new Error(`An update of Outpost is under way: launch ${o.name} once it's done.`);
    if (doubt && !asIs) throw new Error(`The last update of Outpost stopped before its packages were in, so ${o.name} wasn't started on them. Finish it first: Updates, then Update again.`);
  };

  async function begin(o: Place, start: Start, expect?: string): Promise<string> {
    const id = idOf(o);
    const { want } = start;
    const goOn = () => { refuseIfClosing(); if (start.stopped) throw stoppedEarly(o); };
    const elsewhere = async () => {
      if (want) throw new Error(`Outpost ${o.name} is running, started outside the chart: stop it where it was started, then launch it here on ${want}.`);
      const link = await into(o);
      cameUp(id, false);
      return link;
    };
    const ours = kids.get(id);
    if (ours) { // on other code, or on its way out
      if (!want) await packagesIn(o); // before what's up is stopped for it
      if (!ours.stopping) log(`[${o.name}] stopping, to start again on ${want ?? "this checkout's code"}.`);
      await stop(id);
    }
    if (await probe(o.port)) return elsewhere();
    // A branch's worktree, brought up to date and built first (scripts/branches.ts): that can take a while.
    let code: Code | null = null;
    if (want) {
      goOn();
      log(`[${o.name}] getting ${want} ready…`);
      // What its install and its build print comes through here too, a line at a time (show): the
      // chart's own output may be a pipe to an app that has gone, which they couldn't print to.
      const say = (s: string) => log(`[${o.name}] ${s}`);
      try { code = await prepare(want, mode, say, { expect, signal: AbortSignal.any([ending.signal, start.ending.signal]), show: say }); }
      catch (e) { goOn(); throw e; }
      log(`[${o.name}] on ${code.branch} (${code.commit}: ${code.subject}), against its own data.`);
    } else await packagesIn(o);
    goOn(); // nothing is waited on between here and the start
    const kid = run(o, code);
    const link = await nextLink(kid, 120_000);
    if (link && !start.stopped && !closing) { cameUp(id); return link; }
    // Not up: whatever is left of it goes before another launch may try.
    if (kids.get(id) === kid) await stop(id);
    goOn();
    // It may have lost to one started elsewhere at the same moment, which is up by now.
    if (await probe(o.port)) return elsewhere();
    const said = kid.tail.slice(-6).join("\n");
    throw new Error(`Outpost ${o.name} didn't start${code ? ` on ${code.branch}` : ""}.${said ? `\n${said}` : ""}`);
  }

  const stop = (id: string): Promise<void> => {
    const kid = kids.get(id);
    if (!kid) return Promise.resolve();
    return (kid.stopping ??= (async () => {
      const hard = setTimeout(() => kid.child.kill("SIGKILL"), 8000);
      kid.child.kill("SIGTERM");
      await kid.over;
      clearTimeout(hard);
    })());
  };

  // route: the way the page asking came, so each outpost says where it is for that page.
  async function chart(route: Exclude<HubRoute, { via: "proxy" }> = { via: "here" }) {
    const all = outposts();
    const up = await Promise.all(all.map((o) => listening(o.port)));
    const again = new Set(listed());
    return {
      home: outpostsHome(),
      outposts: all.map((o, i) => {
        const id = idOf(o);
        const code = kids.get(id)?.code;
        const coming = starting.has(id) && !starting.get(id)!.stopped;
        return {
          id, name: o.name, description: o.description ?? "", port: o.port, dir: o.dir, here: o.dir === ROOT, running: up[i], starting: coming, ours: kids.has(id),
          listed: again.has(id), // started again when the chart next starts
          // The branch it runs, when the chart started it on one (or is starting it on one); null: this checkout's code.
          branch: code ? { name: code.branch, commit: code.commit, subject: code.subject } : coming && wanted.has(id) ? { name: wanted.get(id)!, commit: "", subject: "" } : null,
          ...outpostFacts(o.dir), ...(route.via === "lan" ? { address: outpostAddress(route, o) } : {}),
        };
      }),
    };
  }

  const send = (res: http.ServerResponse, status: number, body: unknown, type = "application/json") => {
    const sealKey = sealing.get(res);
    if (sealKey && type === "application/json") body = seal(sealKey, status, body);
    res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-chart-boot": boot });
    res.end(type === "application/json" ? JSON.stringify(body) : String(body));
  };
  // A line on the open answer to the app that keeps the chart (KEEP_PATH), sealed as its answer is.
  const said = (line: unknown) => {
    const sealKey = holder && sealing.get(holder);
    if (holder && sealKey && !holder.writableEnded) holder.write(JSON.stringify(seal(sealKey, 200, line)) + "\n");
  };
  // A POST's body as sent (a proof is made over it), and read as JSON.
  const readRaw = async (req: http.IncomingMessage) => {
    const chunks: Buffer[] = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 10_000) throw new Error("Request too large"); chunks.push(c); }
    return Buffer.concat(chunks).toString("utf8");
  };
  const parsed = (raw: string): Record<string, unknown> => { try { return raw ? JSON.parse(raw) ?? {} : {}; } catch { return {}; } };

  const answer = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    try {
      if (!hubHostOk(req.headers.host, port, access.names)) return send(res, 403, { error: "Bad host" });
      const route = hubRoute(req, port);
      if (route.via === "proxy") return send(res, 403, { error: "The star chart isn't served through a proxy: open it on its machine, in the desktop app, or in LAN mode." });
      const linkHow = "npm start -- --link";
      const path = new URL(req.url ?? "/", "http://x").pathname;
      if (req.method === "GET" && path === "/") {
        // The same page for everyone, with nothing to ask the chart with in it: only which chart this is.
        const page = hubPage(UI_DIST, chartId(key()));
        if (!page) return send(res, 503, UI_NOT_BUILT, "text/plain; charset=utf-8");
        res.setHeader("content-security-policy", UI_CSP);
        return send(res, 200, page, "text/html; charset=utf-8");
      }
      if (req.method === "GET" && path.startsWith("/assets/")) {
        const asset = uiAsset(path, undefined, String(req.headers["accept-encoding"] ?? ""));
        if (!asset) return send(res, 404, { error: "Not found" });
        res.writeHead(200, { "content-type": asset.type, "cache-control": ASSET_CACHE, vary: "accept-encoding", ...(asset.encoding ? { "content-encoding": asset.encoding } : {}), "x-content-type-options": "nosniff" });
        return res.end(asset.body);
      }
      const raw = req.method === "POST" ? await readRaw(req) : "";
      const body = parsed(raw);
      // A sign-in code for the chart's key: once. { code } → { key }.
      if (req.method === "POST" && path === "/api/login") {
        const code = String(body.code ?? "");
        if (!takeCode(code)) return send(res, 401, { error: `That sign-in link has been used or has lapsed. Make a new one on the chart's machine: ${linkHow}` });
        return send(res, 200, { key: key() });
      }
      // Everything else takes the key, from this machine too: being here is no reason to answer
      // (hub.service.ts). signIn: the page then asks for a sign-in link. Or a proof of the key, from
      // a tool here, whose answer is sealed: one that doesn't hold is told no more than a wrong key.
      const proof = req.headers["x-hub-proof"];
      const sealKey = proof === undefined ? null : checkProof(proof, { method: req.method ?? "", path: req.url ?? "", host: String(req.headers.host ?? ""), body: raw });
      if (sealKey) sealing.set(res, sealKey);
      else if (!sameSecret(req.headers["x-hub-token"], key())) return send(res, 401, { error: `Sign in to the star chart with a link made on its machine: ${linkHow}`, signIn: true });
      if (req.method === "GET" && path === "/api/outposts") return send(res, 200, await chart(route));
      // The branches an outpost can be launched on (scripts/branches.ts), newest first; ?fresh=1 asks GitHub now.
      if (req.method === "GET" && path === "/api/branches") return send(res, 200, { branches: await branchList(new URL(req.url ?? "/", "http://x").searchParams.has("fresh")) });
      // { branch } → { pulled, branches }: a branch's worktree brought to its newest commit, for the
      // next launch on it. From this machine only, and not while an outpost runs on it.
      if (req.method === "POST" && path === "/api/branches/pull") {
        if (route.via !== "here") return send(res, 403, { error: "A branch is pulled only from this machine: open the star chart there, or in the desktop app." });
        let branch: string;
        try { branch = checkBranch(ROOT, String(body.branch ?? "")); }
        catch (e) { return send(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
        const on = outposts().find((o) => kids.get(idOf(o))?.code?.branch === branch || wanted.get(idOf(o)) === branch);
        if (on) return send(res, 409, { error: `Outpost ${on.name} is running ${branch}'s code: stop it first, then pull.` });
        try {
          const pulled = await pullBranch(ROOT, branch);
          log(`Pulled ${branch}: ${pulled.commit.slice(0, 12)} (${pulled.subject}).`);
          return send(res, 200, { pulled, branches: await branchList(false) });
        } catch (e) { return send(res, 500, { error: e instanceof Error ? e.message : String(e) }); }
      }
      // { branch } → { dropped, branches }: a branch's worktree taken away, with the packages and the
      // build in it, as `npm run outpost -- drop` does it (dropBranch). The branch is left alone. From
      // this machine only, and not while an outpost runs on it or is starting on it.
      if (req.method === "POST" && path === "/api/branches/drop") {
        if (route.via !== "here") return send(res, 403, { error: "A branch's worktree is removed only from this machine: open the star chart there, or in the desktop app." });
        let branch: string;
        try { branch = checkBranch(ROOT, String(body.branch ?? "")); }
        catch (e) { return send(res, 400, { error: e instanceof Error ? e.message : String(e) }); }
        const on = outposts().find((o) => kids.get(idOf(o))?.code?.branch === branch || wanted.get(idOf(o)) === branch);
        if (on) return send(res, 409, { error: `Outpost ${on.name} is running ${branch}'s code: stop it first, then remove its worktree.` });
        try {
          const dropped = dropBranch(ROOT, branch);
          log(`Removed ${branch}'s worktree (${dropped}).`);
          return send(res, 200, { dropped, branches: await branchList(false) });
        } catch (e) { return send(res, 500, { error: e instanceof Error ? e.message : String(e) }); }
      }
      // Release notes (src/services/outposts/releases.service.ts): what changed in Outpost itself, kept in this checkout's camp/. The page's
      // drawer reads them; Check now writes the next ones from the pull requests merged since.
      if (req.method === "GET" && path === "/api/releases") return send(res, 200, readReleases());
      // What stopping the chart now would stop: the outposts it started, each with the runs going
      // in it. The desktop app asks before it quits (desktop/main.ts), to warn before cutting one off.
      // Updates: how far behind this checkout is (fetched afresh with ?fresh=1, else at most every half hour).
      if (req.method === "GET" && path === "/api/update") return send(res, 200, restartTold(await updates.status(new URL(req.url ?? "/", "http://x").searchParams.has("fresh")), keeping));
      if (req.method === "GET" && path === "/api/quitting") return send(res, 200, { stops: outposts().filter((o) => kids.has(idOf(o))).map((o) => ({ name: o.name, runs: runsGoing(o.dir) })) });
      if (req.method !== "POST") return send(res, 404, { error: "Not found" });
      const pick = () => outposts().find((o) => idOf(o) === String(body.id ?? ""));
      // { } → { link, minutes }: a one-time sign-in link for another browser, at the address it was
      // asked through (a name on the network), else this machine's (npm start -- --link puts the
      // address for elsewhere in front of it).
      if (path === "/api/login/link") {
        const origin = route.via === "lan" ? addressOf(route.name, port) : `http://localhost:${port}/`;
        return send(res, 200, { link: `${origin}#k=${newCode()}`, minutes: SIGN_IN_MINUTES });
      }
      if (path === "/api/releases/refresh") { await writeNotes((line) => log(`[release notes] ${line}`)); return send(res, 200, readReleases()); }
      if (path === "/api/update") {
        if (closing) return send(res, 409, { error: "The star chart is closing: update once it's up again." });
        asIs = false;
        // anyway: the go-ahead, once whoever asked has been told what's going (sent back as `going`).
        try { const did = await updates.apply({ anyway: body.anyway === true }); return send(res, 200, { ...did, status: restartTold(did.status, keeping) }); }
        catch (e) { return send(res, 409, { error: e instanceof Error ? e.message : String(e), ...(e instanceof WorkGoing ? { going: e.going } : {}), status: restartTold(await updates.status(), keeping) }); }
      }
      if (path === "/api/restart") {
        // Only when something will start it again: not in a terminal, and not an app's whose app has gone.
        const nobody = restartRefusal(keeping);
        if (nobody || !restart) return send(res, 409, { error: nobody });
        // New code without its packages may not start at all: the update is finished first.
        const wait = body.anyway === true ? undefined : await updates.unfinished();
        if (wait) return send(res, 409, { error: wait, unfinished: true });
        // Those it has, those it's starting, and any from the last time that aren't back yet. Not
        // one that was stopped and hasn't ended yet.
        const coming = [...starting].filter(([, s]) => !s.stopped).map(([id]) => id);
        const again = [...new Set([...listed(), ...[...kids].filter(([, k]) => !k.stopping).map(([id]) => id), ...coming])];
        closing = true;
        if (body.anyway === true) asIs = true;
        list(again);
        log(`Starting again: stopping the outposts started here${again.length ? ", to start them again once it's back" : ""}.`);
        send(res, 200, { restarting: true, boot });
        said({ restarting: true }); // an app that took the chart over starts again when it has gone
        setImmediate(restart);
        return;
      }
      // An app on this machine that found the chart up asks to keep it (desktop/keeping.ts): yes
      // only to a chart started for an app whose app has gone. The answer then stays open, a line
      // at a time and each sealed: while it is, that app is there to start the chart again, and
      // when it closes (the app went, however it went) the chart is on its own once more.
      if (path === KEEP_PATH) {
        const no = keepRefusal(keeping, { here: route.via === "here", proven: !!sealKey, closing });
        if (no) return send(res, no.status, { error: no.error, never: no.never });
        keeping = takenOver(keeping);
        holder = res;
        res.on("close", () => { if (holder === res) { holder = null; if (!closing) appWent(); } });
        res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-content-type-options": "nosniff", "x-chart-boot": boot });
        said({ kept: true, pid });
        log("The desktop app has taken the star chart over: it's kept running by that app now, which stops it when it quits and starts it again after a restart.");
        return;
      }
      if (path === "/api/launch") {
        const o = pick();
        if (!o) return send(res, 404, { error: "That outpost isn't on the chart any more." });
        // The way in is the outpost's address for that browser: from elsewhere, not this machine's;
        // from here, localhost, whatever name the outpost's own link gives it.
        const at = outpostAddress(route, o);
        // branch: a name to run it on that branch, null for this checkout's code; left out, as it is.
        const want: Want = !("branch" in body) ? undefined : body.branch === null || body.branch === "" ? null : String(body.branch);
        // A branch: from this machine, ticked through, at the commit the page showed (commit).
        if (want) {
          const no = branchLaunchRefusal(route, body);
          if (no) return send(res, no.status, { error: no.error, ...(no.confirm ? { confirm: true } : {}) });
        }
        const expect = want && typeof body.commit === "string" && body.commit ? String(body.commit) : undefined;
        let url: string;
        try { url = await launch(o, want, expect); }
        catch (e) { return send(res, 500, { error: e instanceof Error ? e.message : String(e) }); }
        // Across the network, the outpost has to be listening there too: one the chart started is
        // (it's given LAN mode), one started elsewhere without it isn't.
        if (route.via === "lan" && !(await reachable(req.socket.localAddress ?? "", o.port))) {
          return send(res, 409, { error: `Outpost ${o.name} isn't reachable from the network: it was started without LAN mode. Stop it where it was started and launch it from here, or start it with CAMP_LAN=1.` });
        }
        return send(res, 200, { url: atAddress(url, at) });
      }
      if (path === "/api/stop") {
        const o = pick();
        const id = o ? idOf(o) : String(body.id ?? "");
        const start = starting.get(id);
        // (One that's only listed to start again is taken off the list, even with its folder gone or
        // something that isn't the chart's on its port, which is left alone.)
        if (!(kids.has(id) || start || listed().includes(id))) return send(res, 409, { error: "That outpost wasn't started from the chart, so it's stopped where it was started." });
        if (start) { start.stopped = true; start.ending.abort(); }
        stops.set(id, (stops.get(id) ?? 0) + 1);
        unlist(id); // first, so a restart asked for while it ends doesn't bring it back
        await stop(id);
        return send(res, 200, await chart(route));
      }
      if (path === "/api/new") {
        try { const o = create(String(body.name ?? ""), undefined, String(body.description ?? "")); return send(res, 200, { id: idOf(o), ...(await chart(route)) }); }
        catch (e) { return send(res, 400, { error: (e instanceof Error ? e.message : String(e)).replace(/: npm run outpost.*$/, ".") }); }
      }
      return send(res, 404, { error: "Not found" });
    } catch (e) {
      send(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  };
  // In LAN mode on one address (CAMP_HOST), a second listener keeps it on 127.0.0.1 for this machine.
  const servers = [http.createServer(answer), ...(access.lan && access.listen !== "0.0.0.0" && access.listen !== "127.0.0.1" ? [http.createServer(answer)] : [])];

  // Every outpost it started is stopped, and every one it was starting: those not begun yet are
  // refused (begin's goOn), those begun are stopped with the rest. A branch being got ready is ended,
  // and waited on for a few seconds (git finishes what it's putting in place), never for longer: a job
  // kills a chart that takes too long, and the desktop app waits only so long before it quits without it
  // (STOP_WAIT in desktop/keeping.ts).
  const close = async () => {
    closing = true;
    ending.abort();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((done) => { timer = setTimeout(done, 10_000); });
    const settled = Promise.allSettled([...starting.values()].map((s) => s.url)).then(() => {});
    await Promise.all([...[...kids.keys()].map(stop), Promise.race([settled, late])]);
    clearTimeout(timer);
    // The answer held open for an app that took the chart over ends last, once the outposts have
    // stopped and nothing more is listened for: that app waits on it, as on a chart of its own.
    const closed = servers.map((s) => new Promise<void>((done) => { if (!s.listening) return done(); s.close(() => done()); }));
    holder?.end();
    await Promise.all(closed);
  };
  const listenOn = (s: http.Server, at: string, on: number) => new Promise<number>((done, fail) => {
    s.once("error", fail);
    s.listen(on, at, () => { s.off("error", fail); done((s.address() as { port: number }).port); });
  });
  const listen = async () => {
    // The key is there from the start: for whatever asks from here by reading its file (the desktop
    // app, npm start -- --link and --restart, keep.sh, the panel).
    key();
    // Port 0 takes a free one from the system (the tests do, so two never land on the same port):
    // what it got is the port from then on, for the host check and the outposts it starts.
    port = await listenOn(servers[0], access.listen, port);
    if (servers[1]) await listenOn(servers[1], "127.0.0.1", port);
    return `http://localhost:${port}/`;
  };
  // After a restart (or, kept as a job, whenever it starts): start the outposts it had going again,
  // each on its own, so one that fails doesn't hold up the rest. What it started, by name. One that
  // fails, or that the chart ends in the middle of, stays listed for the next time, and so does one
  // whose folder isn't there just now (its disk may not be mounted yet). Each on this checkout's
  // code: a run on a branch was a test, and ends with the outpost (a note from before that says
  // which branch one was on is read only to say so).
  const bringBack = async () => {
    const was = readNote();
    if (!was || closing) return [];
    asIs = was.anyway === true;
    const all = outposts();
    const ids = listed();
    list(ids);
    const back = ids.map((id) => all.find((o) => idOf(o) === id)).filter((o): o is Place => !!o);
    for (const id of ids.filter((x) => !back.some((o) => idOf(o) === x))) log(`Couldn't start ${id} again: its outpost isn't there just now. It stays on the list for the next time the star chart starts (${againFile}).`);
    const branches = was.branches && typeof was.branches === "object" ? was.branches as Record<string, unknown> : {};
    for (const o of back) {
      const on = branches[idOf(o)];
      if (typeof on === "string" && on) log(`[${o.name}] was running ${on}'s code: it starts again on this checkout's code (a branch is a test, and ends when the outpost stops).`);
    }
    const done = await Promise.all(back.map((o) => launch(o, null).then(() => o.name, (e) => {
      if (!closing) log(`Couldn't start Outpost ${o.name} again: ${e instanceof Error ? e.message : String(e)}\nIt's tried again the next time the star chart starts.`);
      return null;
    })));
    const names = done.filter((n): n is string => !!n);
    if (names.length) log(`Started again: ${names.join(", ")}.`);
    return names;
  };
  // A one-time sign-in link for a browser on this machine, handed by whoever started the chart to
  // the browser it opens: nothing that only reaches the port can ask for one.
  const linkHere = () => `http://localhost:${port}/#k=${newCode()}`;
  return { listen, close, launch, bringBack, key, signInLink: linkHere, access, appWent, keeping: () => keeping };
}

// The chart's input, when the desktop app started it: the app holds the other end and never
// writes, so its end (or an error on it) is the app having gone, however it went. Read only when
// it can tell (desktop/keeping.ts tellsWhenGone); what the chart then does is appWent's to say.
// What the chart prints went to that app too, and from then on has nowhere to go: it's lost, the
// lines that say the app went and that another took over included, and a later app's taking over
// doesn't bring it back. A line that can't be written is let go: left as an error, main's own
// handler would print it, which fails the same way, and so on for good. (What the chart runs never
// inherits that output, so that it goes on working: outposts print to the chart, and a branch's
// install and build and the release notes are read a line at a time into its log.)
export function watchApp(hub: { appWent: () => void }, input: NodeJS.ReadStream = process.stdin, kind: () => { isFIFO(): boolean; isSocket(): boolean } = () => fstatSync(0), prints: NodeJS.WritableStream[] = [process.stdout, process.stderr]): boolean {
  let tells = false;
  try { tells = tellsWhenGone(kind()); } catch { /* no input at all */ }
  if (!tells) return false;
  for (const out of prints) out.on("error", () => {});
  let told = false;
  const gone = () => { if (!told) { told = true; hub.appWent(); } };
  input.on("end", gone).on("close", gone).on("error", gone);
  input.resume();
  return true;
}

// The chart as whoever started it keeps it (main's wiring, in one place so the tests run the same):
// who that is from what it was started with; a restart, for anyone but a terminal, as stopping the
// outposts and exiting with the code that asks to be started again (a job starts it again whatever
// the code); for an app's chart, its input read for the app going (watchApp); and however it's told
// to end (Ctrl-C, `kill`, a closed terminal window), the outposts it started ending with it.
type HubOptions = NonNullable<Parameters<typeof startHub>[0]>;
export function keptHub(args: string[], env: Record<string, string | undefined>, more: HubOptions = {}, exit: (code: number) => void = (code) => process.exit(code)) {
  let closing = false;
  const end = (code: number) => { if (closing) return; closing = true; void hub.close().then(() => exit(code)); };
  const keeper = keeperOf(args, env);
  const hub = startHub({ ...more, restart: keeper === "terminal" ? null : () => end(RESTART_EXIT), remember: keeper === "job", keeper });
  const watched = keeper === "app" && watchApp(hub);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) { takesSignal(sig); process.on(sig, () => end(0)); }
  return { hub, keeper, watched };
}

// AppleScript's text, quoted.
const quoted = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;

// Open the chart in the browser, signed in: the link has a one-time code in it. On macOS it's
// handed over as a script osascript reads from its input, not as an argument: what a command is
// run with can be read by other commands on this machine, a sandboxed one included, and the code
// would let the first to use it in. If that fails, `open` with the plain address, which signs in
// by itself in a browser that has before and says how in one that hasn't. On Linux xdg-open takes
// it as an argument: a sandboxed command there has a network of its own and can't reach the chart.
export function openInBrowser(link: string, platform = process.platform, run: typeof spawn = spawn) {
  const plainly = (cmd: string, url: string) => {
    try { run(cmd, [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* the address is printed too */ }
  };
  if (platform !== "darwin") return plainly("xdg-open", link);
  const plain = link.replace(/#.*$/, "");
  try {
    const child = run("osascript", ["-"], { stdio: ["pipe", "ignore", "ignore"] });
    let fellBack = false;
    const fallBack = () => { if (!fellBack) { fellBack = true; plainly("open", plain); } };
    child.on("error", fallBack);
    child.on("exit", (code) => { if (code) fallBack(); });
    child.stdin?.on("error", () => {});
    child.stdin?.end(`open location ${quoted(link)}\n`);
    child.unref();
  } catch { plainly("open", plain); }
}

// The key of the chart running from this checkout, read from its file (yours to read; nothing the
// crew runs can). The chart makes it as it starts, so none means it hasn't been started since it
// began to ask for one.
const NO_KEY = "The star chart has no key yet: it makes one as it starts. Stop it and start it again (npm start, or its job: scripts/keep/keep.sh restart with ANYWAY=1).";
function keyHere(): string {
  const key = chartKey(KEY_FILE(ROOT), false);
  if (!key) throw new Error(NO_KEY);
  return key;
}

// Ask the chart on this machine's port, the way its page asks but with a proof of its key rather
// than the key (src/utils/keyedask.ts): whatever answers there may not be the chart (something
// that took the port while it was down, or got in front of it), and is then sent nothing usable.
// What the chart answered (status and body), or an error that says why there's none.
export async function askChart(port: number, key: string, path: string, body?: unknown, timeoutMs = 10_000): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const a = await askWithKey({ port, key, header: "x-hub-proof", path, body, timeoutMs });
    return { status: a.status, body: (a.body ?? {}) as Record<string, unknown> };
  } catch (e) {
    if (e instanceof AskError && e.why === "unproven") throw new Error(`What answered on port ${port} didn't show it holds this checkout's star chart key, so it was asked nothing more. A chart started before it took asks like this, or from another checkout, doesn't: stop it where it runs and start it again.`);
    throw new Error(`The star chart isn't running on port ${port}: start it with npm start.`);
  }
}

// npm start -- --link: a one-time sign-in link, asked of the chart that's running here with its
// key: for a browser on this machine, and in LAN mode at each address it's reached by from
// elsewhere. Good once, for ten minutes.
async function printLink(port: number) {
  const r = await askChart(port, keyHere(), "/api/login/link", {});
  const access = hubAccess(hubLanSettings(ROOT));
  const link = typeof r.body.link === "string" ? r.body.link : null;
  if (r.status !== 200 || !link) throw new Error(typeof r.body.error === "string" ? r.body.error : `The star chart answered ${r.status}.`);
  const at = access.lan ? access.names.map((n) => addressOf(n, port)) : [];
  console.log("Sign in to the star chart (one browser, once, within ten minutes). On this machine, or pasted into the desktop app's window on a machine that reaches this one through a tunnel:");
  console.log(`   ${link}`);
  if (at.length) console.log("From another machine on the network, at whichever address it reaches:");
  for (const a of at) console.log(`   ${atAddress(link, a)}`);
}

// npm start -- --restart: asked on the chart's machine (over SSH, say), the way its page asks,
// with the chart's key read from its file. A run going in one of its outposts would be cut off, so
// that waits for --anyway, as does an update that isn't finished.
async function askRestart(port: number, anyway: boolean) {
  const key = keyHere();
  const asked = await askChart(port, key, "/api/quitting");
  const stops = stopsIn(asked.body);
  const runs = stops.reduce((n, x) => n + x.runs, 0);
  if (runs && !anyway) throw new Error(`${runs} run${runs === 1 ? " is" : "s are"} going (${stops.filter((x) => x.runs).map((x) => x.name).join(", ")}), and restarting now would cut ${runs === 1 ? "it" : "them"} off. Wait, or: npm start -- --restart --anyway`);
  const r = await askChart(port, key, "/api/restart", { anyway });
  if (r.status !== 200) throw new Error(typeof r.body.error === "string" ? r.body.error : `The star chart answered ${r.status}.`);
  console.log(`The star chart is starting again${stops.length ? `, and with it ${stops.map((x) => x.name).join(", ")}` : ""}.`);
}

// npm start -- --launch <id>: have the chart running here start an outpost (by its id on the
// chart: _here for this checkout's, else its folder's name), as Enter on its page does. What
// scripts/keep/keep.sh start asks with.
async function askLaunch(port: number, id: string) {
  if (!id) throw new Error("--launch takes the outpost's id on the chart: _here for this checkout's, else its folder's name.");
  const r = await askChart(port, keyHere(), "/api/launch", { id }, 150_000);
  if (r.status !== 200) throw new Error(typeof r.body.error === "string" ? r.body.error : `The star chart answered ${r.status}.`);
}

async function main(args: string[]) {
  const port = Number(process.env.HUB_PORT ?? HUB_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("HUB_PORT takes a number from 1024 to 65535.");
  if (args.includes("--link")) return printLink(port);
  if (args.includes("--restart")) return askRestart(port, args.includes("--anyway"));
  if (args.includes("--launch")) return askLaunch(port, args[args.indexOf("--launch") + 1] ?? "");
  const taken = outposts().find((o) => o.port === port);
  if (taken) throw new Error(`Port ${port} is Outpost ${taken.name}'s. Set HUB_PORT to another.`);
  const mode: RunMode = args.includes("--dev") ? "dev" : args.includes("--prod") ? "prod" : "src";
  const inUse = `Port ${port} is taken: the star chart may already be up at http://localhost:${port}/. Or set HUB_PORT to another.`;
  if (await listening(port)) throw new Error(inUse); // before the builds: a chart that's up is on the ones in place
  const unbuilt = prepareBuilds(mode) === "before"; // the page, and for --prod the server: built when they aren't from the code here now
  // Kept by whoever started it: a terminal, a job, or the desktop app while that app lives (keptHub).
  const { hub } = keptHub(args, process.env, { port, mode, unbuilt });
  let url: string;
  try { url = await hub.listen(); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EADDRINUSE") throw new Error(inUse);
    throw e;
  }
  // Where it is, for the outposts it didn't start (HUB_PORT may be anything): their crews' browsers are kept out of it.
  openDoor({ port, what: "chart", root: ROOT }); // (and which checkout's, for a start of one outpost beside it: prepareBuilds)
  // Not opened for you, in a terminal: the address printed is a sign-in link, for you to open.
  // Anywhere else what's printed is a log (a job's, the desktop app's), and a code would sit in it.
  const opens = !args.includes("--no-open");
  const said = !opens && process.stdout.isTTY ? hub.signInLink() : url;
  console.log(`🔭 The star chart is up: ${said}${mode === "prod" ? " (outposts run the production build)" : ""}`);
  if (said !== url) console.log("   That link signs one browser in, once. After that, the plain address opens by itself there.");
  console.log("   Pick an outpost there to launch it. Ctrl-C here stops the chart and the outposts it started.");
  if (said === url) console.log("   A browser that hasn't signed in to it is told how: npm start -- --link");
  if (hub.access.lan) {
    const names = hub.access.names.map((n) => addressOf(n, port));
    console.log(`   ⚠️  LAN mode: other machines on this network can reach it${names.length ? ` (${names.join(", ")})` : ", but this machine has no network address just now"}. Sign in there with a link from: npm start -- --link`);
  }
  if (opens) openInBrowser(hub.signInLink());
  // The chart holds the outposts it started, so one stray error (a socket that reset) is said and
  // it carries on, as an outpost's own server does (src/server.ts), instead of taking them all down.
  process.on("uncaughtException", (err) => console.error("💥 Unexpected error (the star chart keeps running):", err));
  process.on("unhandledRejection", (err) => console.error("💥 Unhandled rejection (the star chart keeps running):", err));
  // What the chart prints can be going into a pipe as well, and not only the desktop app's (watchApp): a line that can't be
  // written once its reader has gone is let go, not left for the two above to print as an error, which fails the same way.
  letPrintsGo();
  // Back from a restart, or (a job) started at all: the outposts it had going start again.
  void hub.bringBack();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); });
}
