// The desktop app: Outpost's pages in windows of their own.  npm run app
//
// A thin shell. It shows windows and nothing else: the star chart and the outposts still run as
// they do under `npm start`, on your own Node, and the shell only starts the chart (or finds it
// already up) and opens windows on it. The same pages still work in an ordinary browser.
//
//   npm run app               the chart in a window; outposts you launch from it open in theirs
//   npm run app -- --dev      outposts start with the page reloading as you edit (npm start -- --dev)
//   npm run app -- --prod     outposts start from the production build (npm start -- --prod)
//
// If the chart is already up (npm start in a terminal), the app opens a window on it and leaves
// it alone when it quits. Otherwise the app starts it, prints what it prints, and stops it (and
// with it the outposts it started) when the app quits, asking first if that would cut a run off.
// Closing a window never stops anything.
//
// The chart the app starts is kept by it only while the app lives: the app holds the chart's
// input, and when the app goes without stopping it (force-quit, a crash) the chart reads the end
// and carries on with its outposts, no longer offering to restart (keeping.ts). So a chart found
// already up on this machine is asked whether it was an app's and that app has gone, with a proof
// of this checkout's chart key. One that says yes is taken over, and from then on is the app's
// own: quitting stops it, with the same question first, and Restart in its Updates panel starts
// the app again. Any other chart (a terminal's, a job's, one whose app is still open, another
// checkout's) says no or nothing and is left alone; another machine's is never asked.
//
// In remote mode (Outpost → Star Chart on Another Machine; remote.ts) the chart is another
// machine's, reaching this one's port through an SSH tunnel, and the app never starts one. Given
// the tunnel's alias, the app runs the tunnel itself (ssh -N, started again with a growing wait
// each time it goes, stopped when the app quits), unless something already answers on the chart's
// port as it opens (a tunnel started by hand), which it uses as it is. With the chart not answering
// it shows the waiting window, with what ssh said went wrong under its line, until it does; then
// says the chart was loaded from off world (there and in the chart window's title) and opens it.
// The chart on the port is asked which it is first: this checkout's own is never opened as another
// machine's, nor another's as this one's (with remote mode off, through a tunnel started by hand).
// The waiting window says what has the port instead, until it lets go or remote mode is switched.
// A chart that isn't the app's (remote, or already up and not taken over) is watched while its windows are open: when
// its port goes and comes back (the tunnel dropped and was made again), the windows whose page
// didn't load meanwhile are loaded again. Quitting leaves such a chart alone, as it always has;
// the only thing it stops is the app's own tunnel.
//
// Another machine's pages have a session of their own (sessions.ts): through the tunnel they have
// the same addresses as this machine's, so in one session each would find what the other stored
// (its sign-in key, its calendar, your page settings). Which one is settled when the chart is
// opened, no page's window opens before that, and a window a page opens has that page's.
//
// This same file is what Outpost.app runs, the app you open from Finder (npm run app:build): its
// loader (loader.ts) finds the checkout and loads this from it. Nothing has a terminal then, so
// two things differ: the chart is started with the PATH of your login shell (shellpath.ts), not
// the bare one Finder hands an app, and what it prints is read in the log (log.ts; View → Show
// Log), which is kept either way.
//
// The rules are in files of their own, free of Electron so they can be tested, and this file only
// does what they say: windows.ts (which window a link opens in, or whether it goes to the
// system's browser), places.ts (where a window was left), menu.ts (the menus), quitting.ts
// (what to say before a quit that would cut a run off), contextmenu.ts (what a right-click on a
// page offers: spelling fixes, cut, copy and paste), find.ts (Edit → Find's bar), recover.ts (a
// page that crashes or hangs), theme.ts (the title bar's light or dark), dockicon.ts (the Dock's
// icon for the window in front), keeping.ts (who keeps the chart running, taking over one
// whose app has gone, and how a quit stops it), node.ts (what the checkout's scripts are run with),
// starting.ts (the page to look at while the chart starts), remote.ts (remote mode: whether to start
// the chart, wait for it or open it), sessions.ts (whose storage a window has), built.ts (whether
// this file is behind the checkout it was built from, which is looked at first: see catchUp),
// catchup.ts (keeping the checkout itself caught up in remote mode: see catchUpCheckout),
// shellpath.ts and log.ts.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import net from "node:net";
import { dirname, join, resolve } from "node:path";
import { BrowserWindow, Menu, WebContentsView, app, clipboard, dialog, ipcMain, nativeTheme, screen, session, shell, type NativeImage, type Session, type WebContents } from "electron";
import { argsAgain, behindLine, behindOf, BUILD_WAIT, BUILT_FROM, REBUILT_FLAG } from "./built.ts";
import { boxOf, CATCH_UP_WAIT, catchUpArgs, filesMoved, gotAnswer, logOf, ownChartHere, lookedLine, looksNow, onlyLooksNow, readAnswer, SCRIPT, SHELL_WORDS, shellPlan, statusLine, TICK_EVERY, UNDER_WAY, type Outcome, type Status, type Why } from "./catchup.ts";
import { STARTED_BY } from "./checkout.ts";
import { contextTemplate } from "./contextmenu.ts";
import { chartIcon, ICON_SIZE, iconPage, LOOK_CHANNEL, lookFrom, outpostIcon, type Look } from "./dockicon.ts";
import { askFrom, barBounds, FIND_CHANNEL, findBarPage, FOUND_CHANNEL, type FindTell } from "./find.ts";
import { openLog, type Log } from "./log.ts";
import { dockTemplate, menuTemplate, PAGE_CHANNEL } from "./menu.ts";
import { sayingNow, startingBackground, startingPage, STARTING_SIZE } from "./starting.ts";
import { appearanceFor, THEME_CHANNEL, type Appearance } from "./theme.ts";
import { noNode, nodeRun } from "./node.ts";
import { placeFor, readPlaces, type Place, type Places, type Size } from "./places.ts";
import { afterKept, asksAgain, asksToKeep, keepChart, ownToStop, stopOwn, waitsOut, STILL_STOPPING, STOP_WAIT, type Kept } from "./keeping.ts";
import { CHART_KEY_FILE, CHART_PROOF, chartKeyIn, chartLinkIn, quitWarning, stopsIn, type Stop } from "./quitting.ts";
import { askWithKey } from "../src/utils/keyedask.ts";
import { readLines } from "../src/utils/lines.ts";
import { afterGone, goneLine, KEEPS_GOING, NOT_ANSWERING } from "./recover.ts";
import { afterCheck, afterToggle, chartPlan, forwardFailed, heldBy, LOCAL, OFF_WORLD, OFF_WORLD_CHANNEL, offWorldTitle, readRemote, remoteText, retryAfter, SSH, STAYED_UP, troubleLine, tunnelArgs, waitingLine, wantsTunnel, WAIT_EVERY, WATCH_EVERY, type ChartPlan, type Found, type Remote } from "./remote.ts";
import { chartIdOf, keeperText, ownPartition, partitionFolder, settle, sideOf, whoseChart, type KeeperFile } from "./sessions.ts";
import { loginPath } from "./shellpath.ts";
import { blankWent, chartAddressIn, navigate, permitted, popup, signInHash } from "./windows.ts";

// The chart's port when HUB_PORT doesn't say: src/services/outposts/hub.service.ts's HUB_PORT,
// written again here because importing it would bring the server's own files into this bundle.
const DEFAULT_HUB_PORT = 4700;

// This file runs as desktop/dist/main.cjs, so the checkout is two folders up.
const ROOT = resolve(__dirname, "..", "..");
// The app's icon, drawn from the brand kit by scripts/desktop-icon.mjs. The Dock takes it as the
// app starts, until a window in front puts up its own (dockicon.ts); off macOS each window carries
// it (there, a window's icon is the taskbar's) until its page says what it's wearing.
const ICON = join(ROOT, "desktop", "icon.png");
// The app bundle whose loader started this (Outpost.app, opened from Finder), or nothing under
// `npm run app`. Taken out of the environment here so the chart and its outposts don't inherit it.
const BUNDLE = process.env[STARTED_BY] || null;
delete process.env[STARTED_BY];
const FLAGS = ["--dev", "--prod"].filter((f) => process.argv.includes(f));
const HUB = Number(process.env.HUB_PORT ?? DEFAULT_HUB_PORT);
const BLANK_WAIT = 60_000;   // how long a hidden empty window may wait to be sent somewhere
// The chart's exit that asks the app to start again, after an update (scripts/launch.ts's RESTART_EXIT).
const RESTART_EXIT = 75;
// What the app adds to its own command line when it starts itself again, so the window you wait at says so.
const AGAIN_FLAG = "--restarted";
const AGAIN = process.argv.includes(AGAIN_FLAG);
// The app's arguments for starting itself again, without the flags it adds itself and with `add`.
const again = (...add: string[]) => argsAgain(process.argv.slice(1), [AGAIN_FLAG, REBUILT_FLAG], add);
const ASK_WAIT = 1_500;      // how long the chart gets to say what a quit would stop
const PLACE_WAIT = 400;      // how long a window has to sit still before its place is written down
const DRAWN_WAIT = 10_000;   // a window whose page never draws is shown anyway after this long
const ANSWER_WAIT = 3_000;   // how long the chart has to answer, when that's what's asked (remote mode)
const HANDOVER_WAIT = 1_200; // how long the waiting window says the chart was loaded from off world before it opens
const REDRAWN_WAIT = 1_000;  // a maximized window whose page doesn't say it has drawn itself again is shown anyway after this long

app.setName("Outpost");

// The windows. The chart's and the outposts' share one session, kept on disk so a sign-in lasts
// from one run to the next: this machine's or another's (settleSession); null until that's settled,
// and none opens before it is. A page that isn't an outpost's (the waiting window, the find bar,
// the Dock's icon) stores nothing and has the default.
let pagesSession: Session | null = null;
let chartUrl = "";
let chartWin: BrowserWindow | null = null;
const outpostWins = new Map<number, BrowserWindow>(); // by port

// The chart, when the app started it.
let chart: ChildProcess | null = null;
// The chart, when the app found it up and took it over (keeping.ts): its app had gone.
let kept: Kept | null = null;
// The app's own chart, either way: what a quit stops, and what remote mode leaves up until then.
const ownChart = () => !!chart || !!kept?.open();
// Remote mode (remote.ts), and the window shown while waiting for a remote chart's port to answer.
let remote: Remote = LOCAL;
let waitWin: BrowserWindow | null = null;
// The chart open now came through remote mode: another machine's, until the app starts again.
let fromAfar = false;
// What was found on the port when that chart was opened there (null: none yet, or the app started
// it), and whether it's answering still (watchChart).
let openedOn: Found | null = null;
let chartAnswers = true;
// The app's own tunnel in remote mode (remote.ts): the ssh while it runs, whether it's to be kept
// up, how many times running it has gone, the start waiting to happen, and the last thing ssh said
// went wrong, said plainly for the waiting window.
let tunnel: ChildProcess | null = null;
let tunnelWanted = false;
let tunnelFailures = 0;
let tunnelRetry: NodeJS.Timeout | null = null;
let trouble = "";
// The windows whose page didn't load (the chart's port wasn't answering), by their webContents:
// loaded again when the port answers once more.
const unloaded = new Set<number>();
let quitting = false; // the chart has been told to stop, and the quit is waiting on it
let letGo = false;    // the chart couldn't be told to stop, or took too long, so the quit goes ahead without it
let asking = false;   // the quit is waiting on what the chart would stop, or on the box that asks
let sure = false;     // the quit needs no asking: it's been agreed to, or there's no one to ask (a signal)
let leaving = false;  // the quit is going ahead: its windows are closing, and the Dock's icon is left as it is

// Every window runs desktop/preload.ts (built beside this file), which tells the app the page's
// theme and look, and asks whether the page is another machine's.
const SAFE = { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, preload: join(__dirname, "preload.cjs") } as const;

// ---------- The title bar's light or dark (theme.ts) ----------

// What each page last said it's wearing, by its webContents. The window in front decides.
const appearances = new Map<number, Appearance>();

function wear(win: BrowserWindow | null | undefined) {
  const a = win && !win.isDestroyed() ? appearances.get(win.webContents.id) : undefined;
  if (a && nativeTheme.themeSource !== a) nativeTheme.themeSource = a;
}

function watchThemes() {
  ipcMain.on(THEME_CHANNEL, (e, said: unknown) => {
    const contents = e.sender;
    if (!appearances.has(contents.id)) contents.once("destroyed", () => appearances.delete(contents.id));
    appearances.set(contents.id, appearanceFor(said));
    const win = BrowserWindow.fromWebContents(contents);
    if (win?.isFocused()) wear(win);
  });
  app.on("browser-window-focus", (_e, win) => wear(win));
}

// Each page asks, as it opens, whether it's another machine's (remote.ts, OFF_WORLD_CHANNEL).
function answerOffWorld() {
  ipcMain.on(OFF_WORLD_CHANNEL, (e) => { e.returnValue = fromAfar; });
}

// ---------- The Dock's icon (dockicon.ts) ----------

// What each page last said it's wearing, by its webContents.
const looks = new Map<number, Look>();
// Icons already drawn, by their SVG, so going back and forth between windows draws nothing again.
const drawnIcons = new Map<string, NativeImage>();
const DRAWN_KEPT = 24;
let onDock = ""; // the SVG the Dock is wearing (or on its way to)

// The picture for a window: the chart's or an outpost's, in its page's colours. Anything else
// (a popup), or an outpost whose page hasn't said yet, has none.
function iconFor(win: BrowserWindow): string | null {
  if (win.isDestroyed()) return null;
  const look = looks.get(win.webContents.id);
  if (win === chartWin) return chartIcon(look);
  if ([...outpostWins.values()].includes(win)) return look ? outpostIcon(look) : null;
  return null;
}

// Draw an SVG into an image, in a page nobody sees, one at a time. Null if it couldn't be drawn.
let drawing: Promise<unknown> = Promise.resolve();
function drawIcon(svg: string): Promise<NativeImage | null> {
  const had = drawnIcons.get(svg);
  if (had) return Promise.resolve(had);
  const next = drawing.then(async () => {
    const page = new BrowserWindow({ show: false, width: ICON_SIZE, height: ICON_SIZE, frame: false, transparent: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    try {
      page.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      page.webContents.on("will-navigate", (e) => e.preventDefault());
      await page.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(iconPage(svg))}`);
      await new Promise((done) => setTimeout(done, 150)); // a frame or two, so what's captured is the drawn page
      const shot = await page.webContents.capturePage();
      if (shot.isEmpty()) return null;
      drawnIcons.set(svg, shot);
      if (drawnIcons.size > DRAWN_KEPT) drawnIcons.delete(drawnIcons.keys().next().value!);
      return shot;
    } finally { page.destroy(); }
  }).catch((e) => { if (!leaving) note(`Couldn't draw the Dock's icon: ${e instanceof Error ? e.message : String(e)}`); return null; });
  drawing = next;
  return next;
}

// Put an SVG on the Dock, unless it's already there (or on its way), or the app is quitting.
function dockWears(svg: string | null) {
  if (!svg || svg === onDock || !app.dock || leaving) return;
  onDock = svg;
  void drawIcon(svg).then((img) => { if (img && onDock === svg) app.dock?.setIcon(img); });
}

// The Dock follows the window in front. Off macOS, each window wears its own.
function showIcon(win: BrowserWindow) {
  if (process.platform === "darwin") { if (win.isFocused()) dockWears(iconFor(win)); return; }
  const svg = leaving ? null : iconFor(win);
  if (svg) void drawIcon(svg).then((img) => { if (img && !win.isDestroyed()) win.setIcon(img); });
}

// An outpost's window closed with none in front after it: the Dock goes back to the chart's icon.
function dockAfterClose() {
  if (process.platform !== "darwin") return;
  setImmediate(() => {
    if (BrowserWindow.getFocusedWindow()) return;
    dockWears(chartIcon(chartWin && !chartWin.isDestroyed() ? looks.get(chartWin.webContents.id) : undefined));
  });
}

function watchLooks() {
  ipcMain.on(LOOK_CHANNEL, (e, said: unknown) => {
    const look = lookFrom(said);
    const contents = e.sender;
    if (!look) return;
    if (!looks.has(contents.id)) contents.once("destroyed", () => looks.delete(contents.id));
    looks.set(contents.id, look);
    const win = BrowserWindow.fromWebContents(contents);
    if (win && win.webContents === contents) showIcon(win);
  });
  app.on("browser-window-focus", (_e, win) => { if (process.platform === "darwin") dockWears(iconFor(win)); });
}

// ---------- The log ----------

// Opened once the app is ready (desktop/log.ts): what the chart prints, and the app's own lines.
let log: Log | null = null;

// Something worth a line that isn't worth a box: to the terminal, if there is one, and the log.
function note(text: string) {
  console.error(text);
  log?.say(text);
}

// View → Show Log: the log in whatever the system reads logs with (Console, on macOS, which
// follows it as it grows), or failing that the file picked out in its folder.
function showLog() {
  const file = log?.file;
  if (!file) return;
  void shell.openPath(file).then((failed) => { if (failed) shell.showItemInFolder(file); });
}

// ---------- Where the windows were left ----------

// Kept with the app's own data (beside its sign-ins), not in the checkout or an outpost's folder.
const placesFile = () => join(app.getPath("userData"), "windows.json");
let places: Places = { outposts: {} };

function loadPlaces() {
  try { places = readPlaces(readFileSync(placesFile(), "utf8")); } catch { /* none kept yet */ }
}

function savePlaces() {
  keep(placesFile(), `${JSON.stringify(places, null, 2)}\n`, "where the windows are");
}

// A file of the app's own written whole or not at all, so one cut short is never left to be read.
// True when it was written.
function keep(file: string, text: string, what: string): boolean {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, text);
    renameSync(`${file}.tmp`, file);
    return true;
  } catch (e) { note(`Couldn't keep ${what} (${file}): ${e instanceof Error ? e.message : String(e)}`); return false; }
}

// ---------- Remote mode (remote.ts) ----------

// Beside windows.json, for the same reason: it's this app's, on this machine.
const remoteFile = () => join(app.getPath("userData"), "remote.json");

function loadRemote() {
  try { remote = readRemote(readFileSync(remoteFile(), "utf8")); } catch { /* none kept: off */ }
}

// Outpost → Star Chart on Another Machine. While waiting, the wait goes on by the new setting
// (findChart). Turned on with this machine's chart open, or off with the windows on another
// machine's chart, it changes nothing until the app starts again, so the box says so and offers to
// restart now (remote.ts afterToggle). Turned on again with another machine's chart still open and
// its tunnel gone meanwhile, the tunnel is started again.
function toggleRemote() {
  remote = { ...remote, on: !remote.on };
  keep(remoteFile(), remoteText(remote), "remote mode");
  log?.say(`Remote mode turned ${remote.on ? "on" : "off"}.`);
  setMenus();
  if (fromAfar && wantsTunnel(remote, chartAnswers)) keepTunnel();
  const box = afterToggle(remote, { waiting: !!waitWin && !waitWin.isDestroyed(), ownChart: ownChart(), fromAfar, open: openedOn, ownTunnel: tunnelWanted });
  if (box && dialog.showMessageBoxSync({ type: "info", title: "Outpost", message: box.message, detail: box.detail, buttons: ["Restart Now", "Later"], defaultId: box.restart ? 0 : 1, cancelId: 1 }) === 0) return void restart();
  void catchUpCheckout("turned-on"); // nothing on this machine keeps its checkout up to date now (catchup.ts)
}

// ---------- Whose storage the windows have (sessions.ts) ----------

const sessionsFile = () => join(app.getPath("userData"), "sessions.json");

// Called as soon as the chart is up and it's known whose it is, before any page's window opens. The
// first time, the side that's open keeps the default session and what's in it, and that's written down.
function settleSession() {
  const side = sideOf(fromAfar, remote);
  const own = ownPartition(side);
  let file: KeeperFile;
  try { file = { text: readFileSync(sessionsFile(), "utf8") }; }
  catch (e) { file = (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable"; }
  const { partition: settled, keep: write, unsaid } = settle(side, file, existsSync(join(app.getPath("userData"), ...partitionFolder(own))));
  const partition = write && !keep(sessionsFile(), keeperText(side), "which side has the default session") ? own : settled;
  if (unsaid) note(`${sessionsFile()} doesn't say whose the default session is, so these pages have one of their own. If the default was theirs, write ${JSON.stringify({ default: side })} in it and start Outpost again.`);
  pagesSession = partition ? session.fromPartition(partition) : session.defaultSession;
  log?.say(`Pages are kept in ${partition ? `a session of their own (${partition})` : "the default session"}.`);
  if (partition) {
    asks(pagesSession);
    shareWords(pagesSession).catch((e) => note(`Couldn't share the spell-checker's words: ${e instanceof Error ? e.message : String(e)}`));
  }
}

// What a page may ask for (windows.ts, permitted), the microphone among them. Set on each session.
function asks(of: Session) {
  of.setPermissionRequestHandler((_wc, permission, answer, details) =>
    answer(permitted(permission, details.requestingUrl, "mediaTypes" in details ? details.mediaTypes ?? [] : [])));
  of.setPermissionCheckHandler((_wc, permission, origin, details) =>
    permitted(permission, origin, details.mediaType ? [details.mediaType] : []));
}

// The words you've taught the spell-checker are yours, not a machine's: one learnt anywhere goes
// into the default session too (rightClicks), and from there into the others as they open. macOS
// keeps them itself, for every session.
async function shareWords(to: Session) {
  if (process.platform === "darwin") return;
  const [all, has] = await Promise.all([session.defaultSession.listWordsInSpellCheckerDictionary(), to.listWordsInSpellCheckerDictionary()]);
  for (const word of all) if (!has.includes(word)) to.addWordToSpellCheckerDictionary(word);
}

// ---------- Finding the chart, and waiting for it ----------

// The chart to open, or that there's none and one is to be started here (remote.ts chartPlan), and
// whether it's another machine's. Until there's an answer, the waiting window: in remote mode while
// nothing answers (the tunnel started, given its alias), and in either while something else has the
// port. It goes by the setting as it was when the port was looked at: switched during the look, or
// while the window says goodbye, it looks again. `stopping`: the chart here was found closing
// (takeOver), so as long as it says it still is, that's waited out too.
async function findChart(stopping = false): Promise<{ plan: Exclude<ChartPlan, "wait">; found: Found; afar: boolean }> {
  let before: string | null = null; // what was being waited for at the last look
  try {
    for (;;) {
      if (!remote.on) await stopTunnel(); // turned off while waiting: it lets go of the ports first
      const r = remote;
      const found = await lookAtPort();
      if (remote.on !== r.on) continue;
      let plan = chartPlan(r, found);
      const closing = stopping && !r.on && plan === "open" && await takeOver(found, stopping) === "closing";
      if (remote.on !== r.on) continue;
      if (closing) plan = "wait";
      if (plan === "wait") {
        const held = closing ? STILL_STOPPING : heldBy(r, found, HUB);
        const line = held?.line ?? waitingLine(r);
        if (held) { trouble = held.detail; void stopTunnel(); } // (a tunnel could only fail while the port is held)
        else if (before !== line) trouble = ""; // (not at each look: ssh's own complaint stays)
        if (!waitWin) waitWin = startingWindow(line);
        if (before !== line + (held?.detail ?? "")) {
          log?.say(held ? `${held.line} ${held.detail}` : `Remote mode: nothing answers on port ${HUB} yet, so ${r.tunnel ? `starting the tunnel (ssh ${r.tunnel}) and ` : ""}waiting for the star chart${r.machine ? ` on ${r.machine}` : ""}.`);
          say(line);
        }
        before = line + (held?.detail ?? "");
        if (!held && wantsTunnel(r, false)) keepTunnel();
        await new Promise((done) => setTimeout(done, WAIT_EVERY));
        continue;
      }
      if (r.on && waitWin) {
        trouble = "";
        say(OFF_WORLD);
        before = null;
        await new Promise((done) => setTimeout(done, HANDOVER_WAIT));
        if (remote.on !== r.on) continue; // so that chart isn't opened as this machine's
      }
      return { plan, found, afar: r.on };
    }
  } finally {
    // Its window goes once the next one is there: off macOS the app quits when it has none.
    const last = waitWin;
    waitWin = null;
    if (last && !last.isDestroyed()) app.once("browser-window-created", () => setImmediate(() => { if (!last.isDestroyed()) last.destroy(); }));
  }
}

// The waiting window's words: its line, and what went wrong under it.
function say(line = waitingLine(remote)) {
  if (waitWin && !waitWin.isDestroyed()) waitWin.webContents.executeJavaScript(sayingNow(line, trouble)).catch(() => { /* not loaded yet, or gone */ });
}

// The tunnel kept up: started now if it isn't running or about to be.
function keepTunnel() {
  if (!remote.tunnel) return;
  tunnelWanted = true;
  if (!tunnel && !tunnelRetry) runTunnel();
}

// ssh -N on the alias, its complaints in the log and (plainly) on the waiting window, and when it
// goes, started again after a wait that grows each time it goes (remote.ts retryAfter), for as long
// as remote mode is on and the app wants it. Opened from Finder, the app has the system's agent
// (launchd gives every app SSH_AUTH_SOCK), so a key loaded with ssh-add works with no prompt.
function runTunnel() {
  tunnelRetry = null;
  const alias = remote.tunnel;
  if (!tunnelWanted || !remote.on || !alias) return;
  if (!process.env.SSH_AUTH_SOCK) log?.say("SSH_AUTH_SOCK isn't set, so ssh can't reach the agent: only a key with no passphrase will do.");
  log?.say(`Starting the tunnel: ${SSH} ${tunnelArgs(alias).join(" ")}`);
  const started = Date.now();
  const child = spawn(SSH, tunnelArgs(alias), { stdio: ["ignore", "ignore", "pipe"] });
  tunnel = child;
  let last = "";
  const heard = (line: string) => {
    if (!line.trim()) return;
    const like = line.trim().replace(/\d+/g, "#"); // "channel 3: open failed…" and "channel 4: …" are the same line
    if (like !== last) log?.say(`ssh ${alias}: ${line.trim()}`); // logged once, not at each look at a chart not running there
    last = like;
    const plain = troubleLine(line, remote);
    if (plain) { trouble = plain; say(); }
    if (forwardFailed(line) && child.exitCode === null) child.kill("SIGTERM"); // half a tunnel: stopped, and started again later (remote.ts)
  };
  if (child.stderr) readLines(child.stderr, heard);
  child.once("error", (e) => heard(`ssh didn't start: ${e.message}`));
  child.once("close", (code, signal) => {
    tunnel = null;
    log?.say(`The tunnel (ssh ${alias}) ${signal ? `was stopped (${signal})` : `exited with code ${code}`}.`);
    if (!tunnelWanted || !remote.on) return;
    tunnelFailures = Date.now() - started >= STAYED_UP ? 1 : tunnelFailures + 1;
    const wait = retryAfter(tunnelFailures);
    log?.say(`Starting the tunnel again in ${wait / 1000}s.`);
    tunnelRetry = setTimeout(runTunnel, wait);
  });
}

// The tunnel stopped, and not started again; resolved once its ssh has gone (and with it its hold
// on the ports).
function stopTunnel(): Promise<void> {
  tunnelWanted = false;
  if (tunnelRetry) { clearTimeout(tunnelRetry); tunnelRetry = null; }
  const kid = tunnel;
  if (!kid) return Promise.resolve();
  return new Promise((done) => { kid.once("close", () => done()); kid.kill("SIGTERM"); });
}

// A chart that isn't the app's, watched while the app is open. (The app's own chart is a child of
// it, or one it took over and holds an open answer from: when that goes, the app closes.) Nothing
// is ever started here when it goes.
// Whose chart it is counts here too: one that isn't the kind these windows were opened on (the
// tunnel gone and this machine's own chart on the port, or the other way round) is no more theirs
// than none, and nothing is loaded from it. While this checkout's own is up and these windows are
// on it, it's asked again whether the app may keep it (takeOver).
function watchChart() {
  let looking = false;
  setInterval(() => {
    if (ownChart() || looking) return;
    looking = true;
    void lookAtPort().then((found) => {
      looking = false;
      const now = chartPlan({ on: fromAfar }, found) === "open";
      const change = afterCheck(chartAnswers, now);
      chartAnswers = now;
      if (change === "lost") {
        const other = found === "ours" ? "This machine's own star chart" : found === "theirs" ? "A star chart that isn't this checkout's" : null;
        log?.say(`${other ? `${other} has port ${HUB} now, not the one these windows are on` : `The star chart on port ${HUB} stopped answering${remote.on ? " (remote mode: the tunnel is down?)" : ""}`}. Nothing is started here; its windows are loaded again when it's back.`);
        // A tunnel started by hand that has gone: the app keeps its own up from here. Not when remote
        // mode was turned on since: these windows are this machine's until the app starts again.
        if (fromAfar && wantsTunnel(remote, false)) keepTunnel();
      }
      if (change === "back") {
        const again = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && unloaded.has(w.webContents.id));
        log?.say(`The star chart on port ${HUB} is back${again.length ? `: loading ${again.length} window${again.length === 1 ? "" : "s"} again` : ""}.`);
        for (const w of again) w.webContents.reload();
        keepAsk.again = true; keepAsk.missed = 0; // it may be another chart now: asked afresh
      }
      // One that wasn't taken over as the app opened may be an app's that has lost its app since,
      // or one that was busy then: asked again (takeOver knows when there's no use).
      if (now && !quitting) void takeOver(found);
    });
  }, WATCH_EVERY);
}

// Which pages didn't load. Electron says "did-finish-load" even for a page that failed (its error
// page), so a page counts as loaded again only once it has been navigated to.
function tracksLoads(contents: WebContents) {
  const id = contents.id;
  contents.on("did-fail-load", (_e, code, _what, _url, mainFrame) => { if (mainFrame && code !== -3) unloaded.add(id); }); // -3: aborted, not failed
  contents.on("did-navigate", () => unloaded.delete(id));
  contents.once("destroyed", () => unloaded.delete(id));
}

// A window where it was left (places.ts says whether that's still somewhere on a screen), or at
// `fresh` the first time. `keep` is handed its place whenever it's moved or resized and has sat
// still a moment, and once more as it closes. A window filling the screen keeps the place it had
// before it did, and that it was filling it; one in full screen comes back as an ordinary window.
// It's shown once its page has drawn its first frame, not before: an empty window is a white flash
// (and an outpost opened by a launch from the star chart draws the chart's mark in that frame,
// ui/src/starloop/arrive.ts). `shown` is called then.
// One kept maximized is maximized while it can't be seen (fully transparent: maximizing a hidden
// window shows it), and made visible once its page has drawn itself at its new size. Shown first and
// maximized after, macOS zooms it out with its page stretched until the page catches up, and a
// launch's mark slides and swells before it bursts. Its ordinary size is kept for when it's restored.
// `pages` is whose storage its page has (settleSession): asked for each time, so none is opened without.
function placedWindow(pages: Session, kept: Place | undefined, fresh: Size, keep: (p: Place) => void, shown?: () => void): BrowserWindow {
  const { maximized, ...bounds } = placeFor(kept, screen.getAllDisplays().map((d) => d.workArea), fresh);
  const win = new BrowserWindow({ ...bounds, show: false, icon: ICON, webPreferences: { ...SAFE, session: pages } });
  let drawn = false;
  const reveal = () => {
    if (drawn || win.isDestroyed()) return;
    drawn = true; clearTimeout(latest);
    if (!maximized) { win.show(); shown?.(); return; }
    win.setOpacity(0); win.maximize(); win.show();
    const { width } = win.getContentBounds();
    const redrawn = win.webContents.executeJavaScript(redrawnAt(width)).catch(() => { /* the page is gone or stuck: shown as it is */ });
    void Promise.race([redrawn, new Promise((done) => setTimeout(done, REDRAWN_WAIT))]).then(() => {
      if (win.isDestroyed()) return;
      win.setOpacity(1);
      shown?.();
    });
  };
  const latest = setTimeout(reveal, DRAWN_WAIT);
  win.once("ready-to-show", reveal);
  win.webContents.once("did-fail-load", reveal);
  win.once("closed", () => clearTimeout(latest));
  let timer: NodeJS.Timeout | null = null;
  const note = () => {
    timer = null;
    if (win.isDestroyed()) return;
    keep({ ...win.getNormalBounds(), ...(win.isMaximized() ? { maximized: true } : {}) });
    savePlaces();
  };
  const soon = () => { if (timer) clearTimeout(timer); timer = setTimeout(note, PLACE_WAIT); };
  win.on("move", soon);
  win.on("resize", soon);
  win.on("maximize", soon);
  win.on("unmaximize", soon);
  win.on("close", () => { if (timer) clearTimeout(timer); note(); });
  return win;
}

// What a page runs to say when it has drawn itself at `width` (its new size, once its window is
// maximized): a frame after it sees that width, or after half a second's frames if it never does.
const redrawnAt = (width: number) =>
  `new Promise((done) => { let n = 0; const look = () => (innerWidth === ${width} || ++n > 30 ? requestAnimationFrame(() => done(true)) : requestAnimationFrame(look)); requestAnimationFrame(look); })`;

// ---------- The windows ----------

// (Nothing to open until the chart is up and its session settled: until then there's a window that says so.)
function openChart() {
  if (!chartUrl || !pagesSession) return;
  if (chartWin && !chartWin.isDestroyed()) { show(chartWin); return; }
  chartWin = placedWindow(pagesSession, places.chart, { width: 1100, height: 800 }, (p) => { places.chart = p; });
  guard(chartWin.webContents, HUB);
  // Another machine's chart says so in its title bar: the chart's own title, then "Star Chart loaded from off world".
  chartWin.on("page-title-updated", (e, title) => {
    if (!fromAfar) return;
    e.preventDefault();
    chartWin?.setTitle(offWorldTitle(title));
  });
  chartWin.on("closed", () => { chartWin = null; });
  // Signed in as it opens, with a one-time link asked of the chart (chartSignIn).
  const win = chartWin;
  void chartSignIn().then((link) => { if (!win.isDestroyed()) void win.loadURL(link ?? chartUrl); });
}

// `shown`: called once the window is on screen (at once, for one already open).
function openOutpost(port: number, url: string, shown?: () => void) {
  const open = outpostWins.get(port);
  if (open && !open.isDestroyed()) {
    // As it is, not loaded again. The link's sign-in code still goes to it, as what follows the #
    // (windows.ts, signInHash): the page takes it there without reloading.
    const hash = signInHash(url);
    if (hash) void open.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`).catch(() => { /* the page is mid-load or gone: it's shown as it is */ });
    show(open);
    shown?.();
    return;
  }
  if (!pagesSession) return; // (only a page asks, and none is open before it's settled)
  const win = placedWindow(pagesSession, places.outposts[port], { width: 1400, height: 900 }, (p) => { places.outposts[port] = p; }, shown);
  outpostWins.set(port, win);
  guard(win.webContents, port);
  win.on("closed", () => { if (outpostWins.get(port) === win) outpostWins.delete(port); relist(); dockAfterClose(); });
  win.on("page-title-updated", () => setImmediate(relist)); // once the window has taken the new title
  void win.loadURL(url);
  relist();
}

// ---------- Every page: right-clicks, crashes and hangs ----------

// A right-click: Electron opens no menu of its own (contextmenu.ts).
function rightClicks(contents: WebContents) {
  contents.on("context-menu", (_ev, at) => {
    const items = contextTemplate(at, {
      replace: (word) => contents.replaceMisspelling(word),
      learn: (word) => { for (const s of new Set([contents.session, session.defaultSession])) s.addWordToSpellCheckerDictionary(word); },
      copyLink: (url) => clipboard.writeText(url),
    });
    const win = BrowserWindow.fromWebContents(contents);
    if (items.length && win) Menu.buildFromTemplate(items).popup({ window: win });
  });
}

// A page that crashes is reloaded, unless it keeps crashing; one that hangs gets a box offering to
// reload it, which goes away by itself if the page comes back (recover.ts). Only a window's own
// page: not the find bar over it.
function recovers(contents: WebContents) {
  const id = contents.id;
  let gone: number[] = [];
  let waiting: AbortController | null = null;
  const pageOf = () => {
    const win = BrowserWindow.fromWebContents(contents);
    return win && !win.isDestroyed() && win.webContents === contents ? win : null;
  };

  contents.on("render-process-gone", (_e, d) => {
    const win = pageOf();
    if (!win) return;
    waiting?.abort();
    const { does, remember } = afterGone(d.reason, gone, Date.now());
    gone = remember;
    note(goneLine(win.getTitle(), d.reason, d.exitCode, does));
    if (does.act === "reload") contents.reload();
    else if (does.act === "ask") {
      void dialog.showMessageBox(win, { type: "warning", message: KEEPS_GOING.message, detail: KEEPS_GOING.detail(d.reason), buttons: KEEPS_GOING.buttons, defaultId: 0, cancelId: 1 })
        .then(({ response }) => {
          if (win.isDestroyed()) return;
          if (response === 0) { gone = []; contents.reload(); } else win.close();
        });
    }
  });

  contents.on("unresponsive", () => {
    const win = pageOf();
    if (!win || waiting) return;
    const stop = new AbortController();
    waiting = stop;
    note(`The page in "${win.getTitle()}" stopped responding.`);
    void dialog.showMessageBox(win, { type: "warning", message: NOT_ANSWERING.message, detail: NOT_ANSWERING.detail, buttons: NOT_ANSWERING.buttons, defaultId: 0, cancelId: 0, signal: stop.signal })
      .then(({ response }) => {
        if (waiting === stop) waiting = null;
        if (stop.signal.aborted || win.isDestroyed() || response !== 1) return;
        // Stopped, and render-process-gone reloads it (as "killed"): a hung page can't be reloaded as it is.
        contents.forcefullyCrashRenderer();
      });
  });
  contents.on("responsive", () => {
    if (!waiting) return;
    waiting.abort();
    waiting = null;
    const win = pageOf();
    note(`The page in "${win?.getTitle() ?? id}" is responding again.`);
  });
}

// ---------- Find in the page (find.ts) ----------

// The find bar over each window that has one open, and what was last looked for in each (so ⌘G
// finds it again after the bar is closed).
type Bar = { view: WebContentsView; close: () => void };
const bars = new Map<BrowserWindow, Bar>();
const lookedFor = new WeakMap<BrowserWindow, string>();

function tellBar(bar: Bar, tell: FindTell) {
  if (!bar.view.webContents.isDestroyed()) bar.view.webContents.send(FOUND_CHANNEL, tell);
}

// Edit → Find…, Find Next, Find Previous, for the window in front. Next and Previous with no bar
// open open it, on what was looked for last.
function findInFront(how: "open" | "next" | "previous") {
  const win = BrowserWindow.getFocusedWindow();
  if (!win || win.isDestroyed()) return;
  const bar = bars.get(win);
  const text = lookedFor.get(win) ?? "";
  if (how === "open" || !bar) { openBar(win); return; }
  if (text) win.webContents.findInPage(text, { forward: how === "next", findNext: false });
}

function openBar(win: BrowserWindow) {
  const open = bars.get(win);
  if (open) { open.view.webContents.focus(); tellBar(open, { do: "focus", text: "" }); return; }

  const contents = win.webContents;
  const view = new WebContentsView({ webPreferences: { ...SAFE, preload: join(__dirname, "findbar.cjs") } });
  view.setBackgroundColor("#00000000");
  view.webContents.on("will-navigate", (e) => e.preventDefault());
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  const place = () => {
    if (win.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    view.setBounds(barBounds({ width, height }));
  };
  const found = (_e: unknown, r: Electron.Result) => {
    if (typeof r.matches === "number") tellBar(bar, { do: "found", active: r.activeMatchOrdinal, total: r.matches });
  };
  // The page going somewhere else (or reloading) takes the bar with it.
  const left = (e: { isMainFrame: boolean; isSameDocument: boolean }) => { if (e.isMainFrame && !e.isSameDocument) close(); };
  const close = () => {
    if (bars.get(win) !== bar) return;
    bars.delete(win);
    win.off("resize", place);
    win.off("closed", close);
    if (!contents.isDestroyed()) {
      contents.off("found-in-page", found);
      contents.off("did-start-navigation", left);
      contents.stopFindInPage("keepSelection");
    }
    if (!win.isDestroyed()) { win.contentView.removeChildView(view); contents.focus(); }
    if (!view.webContents.isDestroyed()) view.webContents.close();
  };
  const bar: Bar = { view, close };
  bars.set(win, bar);

  win.contentView.addChildView(view);
  place();
  win.on("resize", place);
  win.once("closed", close);
  contents.on("found-in-page", found);
  contents.on("did-start-navigation", left);
  view.webContents.once("did-finish-load", () => {
    view.webContents.focus();
    tellBar(bar, { do: "focus", text: lookedFor.get(win) ?? "" });
  });
  void view.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(findBarPage(win === chartWin))}`);
}

// What a bar asks (findbar.ts). Only a bar this file opened is heard.
function watchFind() {
  ipcMain.on(FIND_CHANNEL, (e, said: unknown) => {
    const mine = [...bars].find(([, b]) => b.view.webContents === e.sender);
    const ask = askFrom(said);
    if (!mine || !ask) return;
    const [win, bar] = mine;
    if (ask.do === "close") { bar.close(); return; }
    lookedFor.set(win, ask.text);
    if (win.isDestroyed()) return;
    if (!ask.text) { win.webContents.stopFindInPage("clearSelection"); tellBar(bar, { do: "found", active: 0, total: 0 }); return; }
    win.webContents.findInPage(ask.text, { forward: ask.forward, findNext: ask.fresh });
  });
}

// ---------- The menus ----------

// The menu bar, from desktop/menu.ts. macOS lists the open windows under Window itself; elsewhere
// the template lists the outposts' windows, so it's built again as they open, close and are named.
function setMenus() {
  const outposts = [...outpostWins.values()].filter((w) => !w.isDestroyed()).map((w) => ({ name: w.getTitle() || "Outpost", show: () => show(w) }));
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(process.platform, { chart: openChart, outposts, log: showLog, browser: browserInFront, find: findInFront, remote: { on: remote.on, toggle: toggleRemote }, catchUp: { going: catchingUp, run: () => void catchUpCheckout("hand"), status: statusLine(standing, Date.now()) } })));
}
// View → Browser: the outpost window in front opens or closes its browser (as /browser
// does there). With the star chart in front, or no window, there's none to do it in.
function browserInFront() {
  const win = BrowserWindow.getFocusedWindow();
  if (win && !win.isDestroyed() && [...outpostWins.values()].includes(win)) win.webContents.send(PAGE_CHANNEL, "browser");
}
function relist() {
  if (process.platform !== "darwin" && app.isReady()) setMenus();
}

// About Outpost says Outpost and the checkout's version, not Electron's.
function setAbout() {
  let version = "";
  try { version = String(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version ?? ""); } catch { /* it says no version */ }
  app.setAboutPanelOptions({ applicationName: "Outpost", applicationVersion: version, version: "" });
}

function show(win: BrowserWindow) {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Something gone wrong, said in a box that waits for OK. (Not dialog.showErrorBox: started from a
// terminal on macOS, that one returned at once without showing anything.)
function tell(message: string, detail: string) {
  dialog.showMessageBoxSync({ type: "error", title: "Outpost", message, detail, buttons: ["OK"] });
}

function external(url: string) {
  shell.openExternal(url).catch((e) => note(`Couldn't open ${url}: ${e instanceof Error ? e.message : String(e)}`));
}

// The chart's page expects to leave for the outpost it launched, and waits ("Entering…", every
// button off) until it does. Here it stays where it is, so it's told what a browser tells it when
// you come back to it from the outpost: pageshow, which puts its buttons back (ui/src/hub/Hub.tsx).
function chartStayed() {
  if (!chartWin || chartWin.isDestroyed()) return;
  void chartWin.webContents.executeJavaScript(`window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))`).catch(() => { /* the chart's page is mid-load or gone */ });
}

// Whatever a window on `port` tries to go to, it goes by the rules (desktop/windows.ts).
function follow(port: number, to: string): boolean {
  const v = navigate(port, to, HUB);
  if (v.act === "allow") return true;
  // The chart holds its mark until the outpost's window is up with the same mark on it, then is put back.
  if (v.act === "outpost") openOutpost(v.port, v.url, chartStayed);
  else if (v.act === "chart") { openChart(); }
  else if (v.act === "browser") external(v.url);
  return false;
}

function guard(contents: WebContents, port: number) {
  contents.on("will-navigate", (e) => { if (!follow(port, e.url)) e.preventDefault(); });
  contents.on("will-redirect", (e) => { if (!follow(port, e.url)) e.preventDefault(); });
  contents.setWindowOpenHandler(({ url }) => {
    const v = popup(port, url);
    if (v.act === "child") return { action: "allow", overrideBrowserWindowOptions: { width: 1100, height: 800, webPreferences: SAFE } };
    if (v.act === "hidden") return { action: "allow", overrideBrowserWindowOptions: { show: false, webPreferences: SAFE } };
    if (v.act === "browser") external(v.url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child, { url }) => {
    if (popup(port, url).act === "hidden") watchBlank(child, port);
    else guard(child.webContents, port);
  });
}

// A hidden empty window (popup → hidden): the first place its page sends it decides where that
// opens, and the window itself is closed. The opener setting the window's location (Calendar.tsx)
// comes through as will-navigate on the window (tried on Electron 45: did-start-navigation fires
// first, then will-navigate), which is stopped there, before anything is fetched. In case some
// navigation ever skips will-navigate, did-start-navigation is a fallback a moment later: it
// can't stop the navigation (webContents.stop() inside it crashed Electron), but closing the
// window ends it.
function watchBlank(win: BrowserWindow, openerPort: number) {
  let done = false;
  const go = (to: string, prevent?: () => void) => {
    if (done) return;
    const v = blankWent(openerPort, to);
    if (!v) return;
    done = true;
    prevent?.();
    if (v.act === "child") {
      const shown = new BrowserWindow({ width: 1100, height: 800, icon: ICON, webPreferences: { ...SAFE, session: win.webContents.session } });
      guard(shown.webContents, openerPort);
      void shown.loadURL(to);
    } else if (v.act === "browser") external(v.url);
    setImmediate(() => { if (!win.isDestroyed()) win.destroy(); });
  };
  win.webContents.on("will-navigate", (e) => go(e.url, () => e.preventDefault()));
  win.webContents.on("did-start-navigation", (e) => { if (e.isMainFrame) { const to = e.url; setTimeout(() => go(to), 250); } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const timer = setTimeout(() => { done = true; if (!win.isDestroyed()) win.destroy(); }, BLANK_WAIT);
  win.on("closed", () => clearTimeout(timer));
}

// A window to look at while the chart starts (it may build the page first), or while it's waited
// for in remote mode: the stars running together into the mark, over and over (starting.ts), and
// a line saying which start this is (or what it waits for).
function startingWindow(says = AGAIN ? "Restarting Outpost…" : "Starting the star chart…"): BrowserWindow {
  const win = new BrowserWindow({ ...STARTING_SIZE, resizable: false, title: "Outpost", backgroundColor: startingBackground(nativeTheme.themeSource === "light"), icon: ICON, webPreferences: SAFE });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  let script = "";
  try { script = readFileSync(join(__dirname, "starting.js"), "utf8"); } catch { /* not built: the words alone */ }
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(startingPage(says, script, nativeTheme.themeSource === "light"))}`);
  return win;
}

// ---------- The chart ----------

// Whether something is already listening on the chart's port (the chart started some other way).
const listening = (port: number) => new Promise<boolean>((done) => {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return done(false); // a HUB_PORT that isn't one: the chart says so as it starts
  const sock = net.connect({ port, host: "127.0.0.1" });
  sock.setTimeout(1000);
  sock.once("connect", () => { sock.destroy(); done(true); });
  sock.once("timeout", () => { sock.destroy(); done(false); });
  sock.once("error", () => done(false));
});

// What the chart's port answers with, of any kind, or null when nothing does. A port that takes a
// connection isn't enough: a tunnel holds this machine's end of it even when nothing answers at
// the other (that machine's chart not running, or the machine gone quiet and the tunnel not yet
// given up on it).
const pageAt = async (port: number): Promise<string | null> => {
  try { return await (await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(ANSWER_WAIT) })).text(); }
  catch { return null; }
};
// What's on the chart's port now, and whose (remote.ts Found; sessions.ts whoseChart). This
// checkout's key is read after the answer: a chart writes its key down before it's up.
async function lookAtPort(): Promise<Found> {
  const page = await pageAt(HUB);
  if (page === null) return await listening(HUB) ? "mute" : "nothing";
  return whoseChart(page, chartIdHere());
}

// Opened from Finder, the app takes your login shell's PATH before it runs anything of the
// checkout's (the build, the chart): once, and what it took is noted.
let pathTaken = false;
async function takeLoginPath() {
  if (!BUNDLE || pathTaken) return;
  pathTaken = true;
  const got = await loginPath(process.env);
  process.env.PATH = got.path;
  note(got.note);
}

// ---------- The shell, against its checkout ----------

// A file of the checkout's as it is now, by its path from the root.
const readHere = (path: string) => { try { return readFileSync(join(ROOT, path)); } catch { return null; } };

// The record of what the shell in desktop/dist was built from (built.ts), and the one this app
// started on: the two differ once the shell has been built again under the app.
const shellRecord = () => readHere(join("desktop", "dist", BUILT_FROM))?.toString("utf8") ?? null;
let startedOn: string | null = null;

// Build the shell again, as `npm run app` does before it starts (scripts/desktop-build.ts).
function buildShell(): Promise<{ ok: boolean; said: string }> {
  let run: ReturnType<typeof nodeRun>;
  try { run = nodeRun(ROOT, join("scripts", "desktop-build.ts")); } catch (e) { return Promise.resolve({ ok: false, said: (e as Error).message }); }
  return new Promise((done) => {
    const child = spawn(run.command, run.args, { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    const keep = (chunk: Buffer) => { said = (said + chunk.toString("utf8")).slice(-4000); };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    const late = setTimeout(() => { said += "\nIt took too long, and was stopped."; child.kill("SIGKILL"); }, BUILD_WAIT);
    child.once("error", (e) => { clearTimeout(late); done({ ok: false, said: noNode(e, process.env.PATH).message }); });
    child.once("exit", (code) => { clearTimeout(late); done({ ok: code === 0, said: said.trim() }); });
  });
}

// This file is built, and the page and the server it shows aren't: they come from the checkout as
// it is. So when the checkout has moved on since this was built (a git pull in a terminal; the
// chart's own Updates builds as it goes), the shell is built again here and the app starts again on
// it, before anything else is started. True when it's doing that. A build that fails is said in the
// log and the app carries on as it is: an old shell still opens the chart. A start that follows a
// build doesn't look again (built.ts, REBUILT_FLAG).
async function catchUp(): Promise<boolean> {
  if (process.argv.includes(REBUILT_FLAG)) return false;
  const found = behindOf(shellRecord(), readHere);
  if (!found.behind) return false;
  log?.say(behindLine(found.changed));
  const wait = startingWindow("Catching up with the checkout…");
  await takeLoginPath();
  const built = await buildShell();
  if (!built.ok) {
    // The first lines of what the build said: its error comes first, and a stack after it.
    log?.say(`The shell didn't build, so the app is carrying on with the one it has (npm run app builds it again):\n${built.said.split("\n").slice(0, 12).join("\n")}`);
    // Its window goes once the next one is there, so the app is never left with none (off macOS that quits it).
    app.once("browser-window-created", () => setImmediate(() => { if (!wait.isDestroyed()) wait.destroy(); }));
    return false;
  }
  log?.say("Built. Starting again on the new shell.");
  app.relaunch({ args: again(REBUILT_FLAG) });
  app.exit(0);
  return true;
}

// ---------- The checkout, caught up in remote mode (catchup.ts) ----------

let catchingUp = false;
let looking = false;                // a look that moves nothing is going (--dry-run)
let lastLook: number | null = null; // when the last catch-up or look began
let settling = false;               // the chart's port is being asked, before one starts
let misses = 0;                     // how many in a row got no answer from the remote: the next is sooner (catchup.ts waitAfter)
let standing: Status = null;        // the last answer, for the menu's line
// Kept with what came of it.
function keepStanding(outcome: Outcome) {
  standing = { outcome, at: Date.now() };
  misses = gotAnswer(outcome) ? 0 : misses + 1;
}

// Run the checkout's catch-up (scripts/catch-up.ts, what `npm run catch-up` runs) and read its
// answer. On your own Node, as the checkout's other scripts are; it's given minutes, since on main
// it installs packages and builds. Stopped past that with a plain SIGTERM, which an update takes
// as a stop it can finish from next time.
function runCatchUp(onlyLook = false): Promise<Outcome> {
  let run: ReturnType<typeof nodeRun>;
  try { run = nodeRun(ROOT, SCRIPT, catchUpArgs(onlyLook)); } catch (e) { return Promise.resolve(readAnswer({ out: "", code: null, err: (e as Error).message })); }
  return new Promise((done) => {
    const child = spawn(run.command, run.args, { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", late = false;
    child.stdout?.on("data", (chunk: Buffer) => { out = (out + chunk.toString("utf8")).slice(-200_000); });
    child.stderr?.on("data", (chunk: Buffer) => { err = (err + chunk.toString("utf8")).slice(-4000); });
    const timer = setTimeout(() => { late = true; child.kill("SIGTERM"); }, CATCH_UP_WAIT);
    child.once("error", (e) => { clearTimeout(timer); done(readAnswer({ out, code: null, err: noNode(e, process.env.PATH).message })); });
    child.once("close", (code) => { clearTimeout(timer); done(readAnswer({ out, code, err, late })); });
  });
}

// The checkout's files changed under the app: look at the shell again, as a start does (built.ts),
// and build it when it's behind. An update on main builds it itself, so the record is also held
// against the one this app started on. What to say, and whether there's a new shell to start on.
async function shellAfterCatchUp(byHand: boolean): Promise<{ say: string; fresh: boolean } | null> {
  const found = behindOf(shellRecord(), readHere);
  if (found.behind) {
    log?.say(behindLine(found.changed));
    const built = await buildShell();
    if (!built.ok) {
      log?.say(`${SHELL_WORDS.notBuilt}\n${built.said.split("\n").slice(0, 12).join("\n")}`);
      return { say: SHELL_WORDS.askNotBuilt, fresh: false };
    }
  }
  if (shellRecord() === startedOn) return null; // the shell that's running is the one that's built
  if (byHand) return { say: SHELL_WORDS.ask, fresh: true };
  const own = !!ownToStop(chart, kept);
  const { plan, why } = shellPlan({ byHand, ownChart: own, stops: own ? await stopsIfTold() : null, inFront: !!BrowserWindow.getFocusedWindow() });
  if (plan === "restart") {
    log?.say(SHELL_WORDS.restarting);
    void restart();
  } else log?.say(SHELL_WORDS.nextStart(why));
  return null;
}

// Only look (--dry-run), where the app doesn't catch up unasked, so the menu's line says where the
// checkout stands. Nothing moves.
async function lookAtCheckout(why: Why) {
  looking = true;
  lastLook = Date.now();
  try {
    await takeLoginPath();
    keepStanding(await runCatchUp(true));
    log?.say(lookedLine(standing, why, Date.now()));
  } catch (e) {
    misses++;
    log?.say(`Looking at the checkout failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    looking = false;
    setMenus();
  }
}

// Catch the checkout up (catchup.ts looksNow says whether), say what came of it in the log, and by
// hand in a box as well. Nothing waits on it: the windows open and work meanwhile.
async function catchUpCheckout(why: Why) {
  const byHand = why === "hand";
  const box = (b: { message: string; detail: string }, type: "info" | "warning", buttons = ["OK"]) => {
    const opts = { type, title: "Outpost", message: b.message, detail: b.detail, buttons, defaultId: 0, cancelId: buttons.length - 1 };
    const over = BrowserWindow.getFocusedWindow();
    return over ? dialog.showMessageBox(over, opts) : dialog.showMessageBox(opts);
  };
  // Before anything else, so no second one starts while the port is asked.
  if (!remote.on || catchingUp || looking || settling) {
    if (byHand && (catchingUp || looking)) void box(UNDER_WAY, "info");
    return;
  }
  // This checkout's own chart may be up without being the app's: in remote mode it's waited out,
  // never taken over, so the port is asked each time (catchup.ts ownChartHere).
  const held = ownChart();
  settling = true;
  let onPort: Found = "nothing";
  try { if (!held && !byHand) onPort = await lookAtPort(); } finally { settling = false; }
  const own = ownChartHere({ held, onPort });
  const now = { why, remote: remote.on, ownChart: own, running: catchingUp || looking, last: lastLook, misses, now: Date.now() };
  if (onlyLooksNow(now)) return void lookAtCheckout(why);
  if (!looksNow(now)) {
    if (byHand && (catchingUp || looking)) void box(UNDER_WAY, "info");
    return;
  }
  catchingUp = true;
  lastLook = Date.now();
  setMenus();
  let outcome: Outcome, shellSays: Awaited<ReturnType<typeof shellAfterCatchUp>> = null;
  try {
    await takeLoginPath();
    outcome = await runCatchUp();
    keepStanding(outcome);
    log?.say(logOf(outcome, why));
    if (filesMoved(outcome)) shellSays = await shellAfterCatchUp(byHand);
  } catch (e) {
    outcome = readAnswer({ out: "", code: null, err: e instanceof Error ? e.message : String(e) });
    keepStanding(outcome);
    log?.say(logOf(outcome, why));
  } finally {
    catchingUp = false;
    setMenus();
  }
  if (!byHand) return;
  const said = boxOf(outcome);
  const fine = outcome.kind === "answered" && outcome.r.ok;
  const { response } = await box({ message: said.message, detail: shellSays ? `${said.detail}\n\n${shellSays.say}` : said.detail }, fine ? "info" : "warning", shellSays?.fresh ? ["Restart Now", "Later"] : ["OK"]);
  if (shellSays?.fresh && response === 0) void restart();
}

// Start the chart as `npm start` does, on your own Node, and resolve with its address once it has
// said it. The app's child is the chart itself, not a launcher that runs it (desktop/node.ts), so
// what the app tells it reaches it. Opened from Finder the app's PATH is the system's bare one, with
// neither your node nor claude on it, so there the chart (and through it the outposts) gets your
// login shell's instead (desktop/shellpath.ts).
// The app holds the chart's input and never writes to it or closes it: its closing, when the app
// goes however it goes, is how the chart knows nothing would start it again (keeping.ts).
async function startChart(): Promise<string> {
  const run = nodeRun(ROOT, "scripts/launch.ts", ["--no-open", "--in-app", ...FLAGS]);
  await takeLoginPath();
  const child = spawn(run.command, run.args, { cwd: ROOT, env: process.env, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin?.on("error", () => {}); // the chart went first: nothing was ever written
  chart = child;
  const tail: string[] = [];
  return new Promise((done, fail) => {
    let said = false;
    const read = (from: NodeJS.ReadableStream | null, to: NodeJS.WriteStream) => {
      if (!from) return;
      from.on("data", (chunk: Buffer) => {
        to.write(chunk); // as it is: what the chart and its outposts print shows here, as under npm start
        log?.write(chunk); // and is kept, for when there's no terminal to show it
      });
      readLines(from, (line) => {
        tail.push(line); if (tail.length > 15) tail.shift();
        const url = said ? null : chartAddressIn(line);
        if (url) { said = true; done(url); }
      });
    };
    read(child.stdout, process.stdout);
    read(child.stderr, process.stderr);
    // (A chart that never started has no exit to wait for: it's nobody's from here.)
    child.once("error", (e) => { if (child.pid === undefined) chart = null; if (!said) fail(noNode(e, process.env.PATH)); });
    child.once("exit", (code, signal) => {
      chart = null;
      const how = signal ? `was stopped (${signal})` : `exited${code ? ` with code ${code}` : ""}`;
      log?.say(`The star chart ${how}.`);
      if (quitting) return app.quit(); // the quit that was waiting on it (before-quit)
      // The chart's Updates panel moved the checkout forward and stopped its outposts: start again,
      // from the loader (or npm run app's Electron), so the new main.cjs and chart are what run.
      if (said && code === RESTART_EXIT) {
        log?.say("Starting again after an update.");
        app.relaunch({ args: again(AGAIN_FLAG) });
        app.exit(0);
        return;
      }
      if (!said) return fail(new Error(`The star chart ${how} before it was up.\n\n${tail.join("\n").trim()}`));
      tell("The star chart stopped", `The star chart ${how}, so Outpost will close.\n\n${tail.slice(-8).join("\n").trim()}`);
      app.quit();
    });
  });
}

// The key of the chart this checkout runs, read from its file (desktop/quitting.ts): what the app
// asks its chart with. None when that chart has never started.
function chartKeyHere(): string | null {
  try { return chartKeyIn(readFileSync(join(ROOT, ...CHART_KEY_FILE), "utf8")); } catch { return null; }
}

// A chart found already up on this machine: ask to keep it (keeping.ts). It says yes only if it's
// this checkout's own (it answers a proof of the key in this checkout's file), was started for
// the app, and that app has gone; then it's the app's from here on, as one it started is. Says
// whether it did, or that the chart is closing (keeping.ts waitsOut; `stopping`, it had said so). A
// miss isn't the end of it: while the app's windows are on a chart that isn't its own it asks again
// each time it looks at the chart (watchChart), unless the chart said it never would, or nothing
// that holds the key has answered a few times running (asksAgain). What it's told is logged when it
// changes. Never asked of a chart that came through remote mode (it's another machine's), or of one
// whose page says it isn't this checkout's (`found`, from the look just taken).
const keepAsk = { again: true, missed: 0, going: false, said: "" };
async function takeOver(found: Found, stopping = false): Promise<"kept" | "closing" | null> {
  const key = chartKeyHere();
  if (keepAsk.going || !keepAsk.again || ownChart() || !asksToKeep({ remote: remote.on || fromAfar, key: !!key, found }) || !key) return null;
  keepAsk.going = true;
  const a = await keepChart({ port: HUB, key, header: CHART_PROOF, timeoutMs: ANSWER_WAIT, ended: (how) => void keptEnded(how) });
  keepAsk.going = false;
  keepAsk.missed = "down" in a ? keepAsk.missed + 1 : 0;
  keepAsk.again = asksAgain(a, keepAsk.missed, stopping && found === "ours");
  if ("kept" in a && a.kept.open()) {
    kept = a.kept;
    keepAsk.said = "";
    log?.say(`The star chart on port ${HUB} was started for the app by one that has gone: this app keeps it now, stops it when it quits and starts again when it restarts. What it prints has nowhere to go, so it isn't here.`);
    return "kept";
  }
  const no = "refused" in a ? a.refused : "";
  if (no && no !== keepAsk.said) log?.say(`The star chart on port ${HUB} isn't taken over: ${no}`);
  keepAsk.said = no;
  return waitsOut(a, stopping) ? "closing" : null;
}

// The chart the app took over has closed its answer: it has gone, or (never seen) only the answer
// has. What the app does is what it does when a chart it started exits (keeping.ts afterKept).
async function keptEnded(how: { restarting: boolean }) {
  kept = null;
  keepAsk.again = true; keepAsk.missed = 0;
  const then = afterKept({ quitting, restarting: how.restarting, answers: !quitting && !how.restarting && chartPlan({ on: false }, await lookAtPort()) === "open" });
  log?.say(`The star chart ${how.restarting ? "is starting again" : then === "leave" ? "let go of the app, and is still up" : "stopped"}.`);
  if (then === "quit") return app.quit(); // the quit that was waiting on it (before-quit)
  if (then === "relaunch") {
    log?.say("Starting again after an update.");
    app.relaunch({ args: again(AGAIN_FLAG) });
    app.exit(0);
    return;
  }
  if (then === "leave") return; // watched from here on, as a chart that isn't the app's
  tell("The star chart stopped", "The star chart stopped, so Outpost will close.");
  app.quit();
}

// The id of this checkout's own chart (sessions.ts whoseChart): null when it has never had one,
// undefined when its key is there and can't be read.
function chartIdHere(): string | null | undefined {
  const key = chartKeyHere();
  if (key) return chartIdOf(key);
  return existsSync(join(ROOT, ...CHART_KEY_FILE)) ? undefined : null;
}

// A one-time sign-in link for the chart's window, asked of the chart with a proof of its key (never
// the key: whatever has the port may not be the chart; src/utils/keyedask.ts): its page comes
// with nothing to ask with, and a window has no other way to be handed a link. Never asked of
// another machine's chart (remote mode): this checkout's key isn't that chart's, and isn't sent to
// it. That window signs in with a link pasted into the page, once. Null when there's none to be
// had (no key yet, a chart from another checkout, no answer): the plain address then, which a
// window that has signed in before opens by itself.
async function chartSignIn(): Promise<string | null> {
  if (fromAfar) return null;
  const key = chartKeyHere();
  if (!key) return null;
  try {
    const r = await askWithKey({ port: HUB, key, header: CHART_PROOF, path: "/api/login/link", body: {}, timeoutMs: ASK_WAIT });
    return r.status === 200 ? chartLinkIn(r.body, HUB) : null;
  } catch { return null; }
}

// What quitting would stop, as the chart tells it, asked the way its own page asks but with a proof
// of the chart's key rather than the key (scripts/launch.ts). A chart that doesn't answer, or takes long, or is an older one
// without the route, is no reason to hold a quit up: nothing to warn of. (Only ever asked of the
// app's own chart: the one it started, or took over.)
async function stops(): Promise<Stop[]> {
  return await stopsIfTold() ?? [];
}
// The same, with null where the chart didn't say: for where not knowing is a reason to hold off
// (starting again unasked on a new shell, catchup.ts).
async function stopsIfTold(): Promise<Stop[] | null> {
  try {
    const key = chartKeyHere();
    if (!key) return null;
    const r = await askWithKey({ port: HUB, key, header: CHART_PROOF, path: "/api/quitting", timeoutMs: ASK_WAIT });
    return r.status === 200 ? stopsIn(r.body) : null;
  } catch { return null; }
}

// Quit, asking first when a run is going in an outpost the quit would stop (desktop/quitting.ts).
async function askToQuit() {
  asking = true;
  const warning = quitWarning(await stops());
  const go = !warning || dialog.showMessageBoxSync({ type: "warning", title: "Outpost", ...warning, buttons: ["Quit", "Cancel"], defaultId: 1, cancelId: 1 }) === 0;
  asking = false;
  if (!go) return;
  sure = true;
  app.quit();
}

// Start again: quit (asking first, as a quit does, when that would cut a run off in an outpost the
// app's own chart started) and open once it has gone, saying "Restarting Outpost…" while it starts.
async function restart() {
  if (asking || quitting) return;
  if (ownToStop(chart, kept)) {
    asking = true;
    const warning = quitWarning(await stops(), "Restarting");
    const go = !warning || dialog.showMessageBoxSync({ type: "warning", title: "Outpost", ...warning, buttons: ["Restart", "Cancel"], defaultId: 1, cancelId: 1 }) === 0;
    asking = false;
    if (!go) return;
  }
  log?.say("Restarting.");
  app.relaunch({ args: again(AGAIN_FLAG) });
  sure = true;
  app.quit();
}

// ---------- The app ----------

if (!app.requestSingleInstanceLock()) {
  app.quit(); // the app is already open: it's told (second-instance) and brings its chart forward
} else {
  app.on("second-instance", () => { if (waitWin && !waitWin.isDestroyed()) show(waitWin); else openChart(); });

  // Quitting with the chart ours (started here, or taken over): ask first if it would cut a run
  // off, then hold the quit until the chart has stopped its outposts and gone. (A chart that was
  // already up and stays someone else's, or another machine's in remote mode, is left as it is, so
  // there's nothing to ask and nothing to wait for.)
  app.on("before-quit", (e) => {
    const ours = ownToStop(chart, kept);
    if (!ours || letGo) { leaving = true; return; }
    e.preventDefault();
    if (quitting || asking) return;
    if (!sure) { void askToQuit(); return; }
    quitting = true;
    // Stopped in time, its exit (or its answer closing) quits the app. Otherwise the app goes without
    // it, and never kills it: told, it finishes stopping by itself (keeping.ts).
    stopOwn(ours, STOP_WAIT, (why) => {
      log?.say(why === "slow" ? "The star chart is still stopping its outposts, so it's left to finish by itself." : "The star chart couldn't be told to stop, so it's left as it is.");
      letGo = true;
      app.quit();
    });
  });
  // The app's own tunnel goes with it. (Nothing on the other machine is touched.)
  app.on("will-quit", () => { void stopTunnel(); });
  // Told to stop from outside (Ctrl+C in the terminal it was started from): no box to answer.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => { sure = true; app.quit(); });

  // macOS keeps an app open with no windows (the Dock brings the chart back); elsewhere it closes.
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().some((w) => w.isVisible())) { if (waitWin && !waitWin.isDestroyed()) show(waitWin); else openChart(); } });
  // Every page, in any window (popups too): its right-click menu, and what's done when it crashes or hangs.
  app.on("web-contents-created", (_e, contents) => { rightClicks(contents); recovers(contents); tracksLoads(contents); });

  void app.whenReady().then(async () => {
    asks(session.defaultSession);
    log = openLog(app.getPath("userData"));
    log.say(`Outpost started from ${BUNDLE ?? "a terminal (npm run app)"}, on the checkout at ${ROOT}.`);
    if (await catchUp()) return;
    startedOn = shellRecord();
    loadPlaces();
    loadRemote();
    watchThemes();
    answerOffWorld();
    watchLooks();
    watchFind();
    // The bundle carries the icon itself; started any other way, the Dock is handed it here.
    try { app.dock?.setIcon(ICON); } catch (e) { note(`The Dock keeps the icon it has: ${e instanceof Error ? e.message : String(e)}`); }
    setAbout();
    setMenus();
    app.dock?.setMenu(Menu.buildFromTemplate(dockTemplate({ chart: openChart })));
    // In remote mode nothing on this machine keeps its checkout up to date, so the app does: now,
    // and once a day while it's open (catchup.ts). Not waited for: the chart is found meanwhile.
    // Each look asks the chart's port first, so this machine's own chart still up is seen.
    void catchUpCheckout("start");
    setInterval(() => void catchUpCheckout("tick"), TICK_EVERY);

    // Up already: opened, once it has answered whether it's this app's to keep (takeOver). Not up:
    // started here, or in remote mode waited for (findChart). Up but closing: waited out, and then
    // it's as if it had never been up. No window opens on a chart before that's settled, however
    // it's asked for: openChart has no address until then.
    for (let stopping = false; ; stopping = true) {
      const { plan, found, afar } = await findChart(stopping);
      if (plan === "open") {
        fromAfar = afar;
        openedOn = found;
        // One on this machine that was an app's, and whose app has gone, becomes this app's (takeOver says).
        if (await takeOver(found, stopping) === "closing") { openedOn = null; continue; }
        chartUrl = `http://localhost:${HUB}/`;
        settleSession();
        log.say(afar
          ? `Remote mode: the star chart${remote.machine ? ` on ${remote.machine}` : ""} answers on port ${HUB}.`
          : `The star chart was already up on port ${HUB}, so what it prints is wherever it was started, not here.`);
        break;
      }
      const wait = startingWindow();
      try { chartUrl = await startChart(); }
      catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        log.say(`The star chart didn't start: ${why}`);
        tell("The star chart didn't start", `${why}\n\nThe log is at ${log.file}`);
        wait.destroy();
        app.quit();
        return;
      }
      settleSession();
      wait.destroy();
      break;
    }
    openChart();
    watchChart();
  });
}
