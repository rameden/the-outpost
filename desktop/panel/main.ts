// The panel: an indicator in the top bar of the always-on Linux box that runs Outpost under
// systemd, and the small dashboard it opens.  npm run panel  (npm run panel:install sets it to
// start with the desktop: scripts/panel-install.ts)
//
// Outpost runs there as a systemd user job (scripts/keep/keep.sh: the star chart, which starts
// the outposts), in the background with nothing on the screen to say so. The
// indicator's dot says how it is (state.ts, lightOf); its menu and the panel say more and do the everyday things: start, stop
// and restart Outpost or one job, check out main, look at main for changes (Refresh), pull. Outposts themselves are started from the
// star chart, never from here: its Open star chart is the way to them.
//
// It's its own small Electron app, apart from the desktop app (desktop/main.ts), which shows the
// pages: the panel runs where Outpost runs and only watches and steers it. Stopping Outpost from
// here can't stop the panel, which is why the buttons live here and not in the chart's page.
//
// What it does goes through the chart while the chart answers, the way the chart's own page would:
// a restart asks the chart (POST /api/restart), which notes the outposts it started so they start
// again with it, and a pull asks the chart (POST /api/update). With the chart down, the panel does
// them itself: systemctl for the jobs, and the same updater the chart uses
// (src/services/outposts/update.service.ts) for a pull. Checking out main it always does itself.
// Whichever way, with work going in an outpost neither moves anything until you've been told what's
// going and said to go ahead anyway (goingAsk).
//
// With --kiosk (kiosk.ts) the panel is the box's own screen instead: it fills a small touch screen
// on the box, stays there, asks in the page before anything that stops something, and is opened
// again if it's closed or its page crashes. While it runs the screen stays on: it asks the session
// not to blank it, so it never goes idle and never locks. Most of the time it's a picture frame, the
// Outpost wallpapers behind a big clock, and a tap shows the dashboard. The indicator works as before alongside it.
//
// The rules are in files of their own, free of Electron so they can be tested: state.ts (what's
// read and what the dot says), actions.ts (the buttons), tray.ts (the indicator and its menu),
// page.ts (the panel's page), kiosk.ts (the panel as the box's screen); this file reads, shows and
// carries out.
//
//   npm run panel -- --demo            a made-up state, to look at it on a machine without the jobs
//   npm run panel -- --demo --kiosk    the kiosk's screen, in an 800x480 window

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statfsSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import { BrowserWindow, Menu, Tray, app, dialog, ipcMain, nativeImage, powerSaveBlocker, screen, shell, type MenuItemConstructorOptions } from "electron";
import { outpostsOf } from "../../src/config/outpost.ts";
import { workGoing } from "../../src/services/outposts/going.service.ts";
import { WorkGoing, runIn, updater, type Run, type UpdateResult, type UpdateStatus } from "../../src/services/outposts/update.service.ts";
import { CHART_KEY_FILE, CHART_PROOF, chartKeyIn, chartLinkIn } from "../quitting.ts";
import { goingFrom, goingLine, type Going } from "../../src/shared/going.ts";
import { askWithKey } from "../../src/utils/keyedask.ts";
import { runGit } from "../../src/utils/gitrun.ts";
import { gitSafe } from "../../src/utils/gitsafe.ts";
import { takesSignal } from "../../src/utils/signals.ts";
import { ACT_CHANNEL, actionFrom, appUnits, askingFor, checkoutRefusal, doingLine, goingAsk, PICTURE_CHANNEL, pullRefusal, refreshedLine, SIZE_CHANNEL, STATE_CHANNEL, systemctlArgs, type Action, type Asking, type Verb } from "./actions.ts";
import { demoState } from "./demo.ts";
import { ASK_FOR_MS, KIOSK_SIZE, modeFrom, nextPicture, pictureType, picturesIn, reopenDelay, sceneOf, screenFor, WALLPAPER_EVERY_MS, WALLPAPERS, zoomFor } from "./kiosk.ts";
import { panelPage, PANEL_WIDTH } from "./page.ts";
import { keyDirs, LABEL, lightOf, logFileIn, memoryFrom, outpostsFrom, QUEUE_FILE, queueFrom, SHOW_PROPS, temperatureFrom, unitFilesFrom, unitsFrom, type Colour, type Machine, type Outpost, type PanelState, type Said, type Unit } from "./state.ts";
import { dotPixels, tooltipOf, trayItems, type Item } from "./tray.ts";

const DEMO = process.argv.includes("--demo");
const MODE = modeFrom(process.argv, process.env);
const KIOSK = MODE.kiosk;
const PORT = Number(process.env.HUB_PORT ?? 4700);
const CHART = `http://localhost:${PORT}`;
const HERE = resolve(__dirname, "..", ".."); // desktop/dist/panel.cjs → the checkout
const EVERY_SHOWN = 4_000, EVERY_HIDDEN = 15_000, CODE_EVERY = 60_000;

type Ran = { ok: boolean; out: string; cut?: boolean }; // cut: a git that was ended before it answered
const run = (cmd: string, args: string[], cwd = HERE, timeoutMs = 30_000) => new Promise<Ran>((done) => {
  // (A git that hangs is ended with whatever it started: a hook, say.)
  if (cmd === "git") {
    void runGit(args, { cwd, limitMs: timeoutMs, maxBuffer: 8 * 1024 * 1024, env: gitSafe(process.env, [], { hooks: true }) })
      .then((r) => done({ ok: r.ok, out: `${r.out}${r.err}`.trim(), ...(r.cut ? { cut: true } : {}) }));
    return;
  }
  execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env: process.env },
    (err, stdout, stderr) => done({ ok: !err, out: `${stdout}${stderr}`.trim() || (err ? err.message : "") }));
});
const systemctl = (verb: Verb, ids: string[]) => run("systemctl", systemctlArgs(verb, ids), HERE, 60_000);

// --- Reading ---------------------------------------------------------------------------------

// The chart is asked with its key, read each time from the file in the checkout the chart's job runs
// (desktop/quitting.ts), which needn't be the panel's own, and failing that the panel's: the panel
// runs as you, on the chart's own machine. None until the chart has started once.
const chartKey = (units: Unit[]) => {
  for (const dir of keyDirs(units, HERE)) {
    try { const key = chartKeyIn(readFileSync(join(dir, ...CHART_KEY_FILE), "utf8")); if (key) return key; } catch { /* not in this one */ }
  }
  return null;
};

// Asked with a proof of the key, never the key (src/utils/keyedask.ts): whatever has the chart's
// port is sent nothing usable. What the chart answered, or null when nothing that holds the key did.
type Answer = { ok: boolean; status: number; body: unknown };
async function chartFetch(path: string, post: boolean | object = false, units = state.units): Promise<Answer | null> {
  try {
    const key = chartKey(units);
    if (!key) return null;
    const r = await askWithKey({ port: PORT, key, header: CHART_PROOF, path, ...(post ? { body: post === true ? {} : post } : {}), timeoutMs: path === "/api/update" && post ? 15 * 60_000 : 10_000 });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, body: r.body };
  } catch { return null; }
}

async function readUnits() {
  const ids = unitFilesFrom((await run("systemctl", ["--user", "list-unit-files", "--no-legend", "--plain", `${LABEL}.*`])).out);
  if (!ids.length) return [];
  return unitsFrom((await run("systemctl", ["--user", "show", "-p", SHOW_PROPS, ...ids])).out, os.uptime(), Date.now());
}

function readMachine(root: string): Machine {
  const mem = (() => { try { return memoryFrom(readFileSync("/proc/meminfo", "utf8")); } catch { return null; } })();
  let diskUsed = 0, diskTotal = 0;
  try { const f = statfsSync(root); diskTotal = f.blocks * f.bsize; diskUsed = (f.blocks - f.bavail) * f.bsize; } catch { /* unknown */ }
  const zones: { type: string; milli: string }[] = [];
  try {
    for (const z of readdirSync("/sys/class/thermal").filter((d) => d.startsWith("thermal_zone"))) {
      try { zones.push({ type: readFileSync(`/sys/class/thermal/${z}/type`, "utf8"), milli: readFileSync(`/sys/class/thermal/${z}/temp`, "utf8") }); } catch { /* a zone that can't be read */ }
    }
  } catch { /* none here */ }
  return {
    load: os.loadavg()[0], cores: os.cpus().length,
    memUsed: mem?.used ?? os.totalmem() - os.freemem(), memTotal: mem?.total ?? os.totalmem(),
    diskUsed, diskTotal, tempC: temperatureFrom(zones), upMs: os.uptime() * 1000,
  };
}

function withRuns(list: Outpost[]): Outpost[] {
  return list.map((o) => {
    if (!o.running) return o;
    try { return { ...o, ...queueFrom(JSON.parse(readFileSync(join(o.dir, ...QUEUE_FILE), "utf8"))) }; } catch { return o; }
  });
}

// The checkout as the chart sees it (it knows which commit it runs), or, with the chart down, as
// the panel's own updater does.
let local: { root: string; up: ReturnType<typeof updater> } | null = null;
const localUpdater = (root: string) => {
  if (local?.root !== root) {
    // In here process.execPath is Electron, not Node: what the updater runs with it (the desktop
    // build) goes to the node on PATH instead.
    const base = runIn(root);
    const runner: Run = (cmd, args, t, began) => base(cmd === process.execPath ? "node" : cmd, args, t, began);
    local = { root, up: updater({ root, running: "", canRestart: true, work: () => workGoing(outpostsOf(root)), run: runner }) };
  }
  return local.up;
};
const isStatus = (x: unknown): x is UpdateStatus => !!x && typeof (x as UpdateStatus).head === "string" && typeof (x as UpdateStatus).behind === "number";

async function readCode(root: string, answering: boolean, fresh = false): Promise<UpdateStatus | null> {
  if (answering) {
    const res = await chartFetch(`/api/update${fresh ? "?fresh=1" : ""}`);
    const body = res?.ok ? res.body : null;
    if (isStatus(body)) return body;
  }
  try { return await localUpdater(root).status(fresh); } catch { return null; }
}

// --- State -----------------------------------------------------------------------------------

let state: PanelState = DEMO ? demoState() : {
  host: os.hostname(), at: Date.now(), units: [], port: PORT, answering: false, code: null, outposts: [],
  machine: readMachine(HERE), doing: "", said: null, asking: null,
};
let codeAt = 0;
let reading: Promise<void> | null = null;

const rootOf = (s: PanelState) => s.units.find((u) => u.role === "chart")?.dir || HERE;

function refresh(o: { code?: boolean; fresh?: boolean } = {}): Promise<void> {
  if (DEMO) { state = { ...demoState(), doing: state.doing, said: state.said, asking: state.asking }; show(); return Promise.resolve(); }
  if (reading) return reading;
  reading = (async () => {
    const units = await readUnits();
    const root = units.find((u) => u.role === "chart")?.dir || HERE;
    const outRes = await chartFetch("/api/outposts", false, units);
    const answering = !!outRes?.ok;
    const outposts = answering ? withRuns(outpostsFrom(outRes!.body)) : [];
    let code = state.code;
    if (o.code || o.fresh || !code || Date.now() - codeAt > CODE_EVERY || answering !== state.answering) {
      code = await readCode(root, answering, o.fresh);
      codeAt = Date.now();
    }
    state = { ...state, host: os.hostname(), at: Date.now(), units, answering, outposts, code, machine: readMachine(root) };
    show();
  })().finally(() => { reading = null; });
  return reading;
}

// --- Showing ---------------------------------------------------------------------------------

let tray: Tray | null = null;
let panel: BrowserWindow | null = null;
let shownMenu = "", shownColour = "";

function show() {
  if (tray) {
    const items = trayItems(state);
    const key = JSON.stringify(items);
    if (key !== shownMenu) { shownMenu = key; tray.setContextMenu(Menu.buildFromTemplate(items.map(toMenu))); }
    const colour = lightColour();
    if (colour !== shownColour) { shownColour = colour; tray.setImage(dot(colour)); }
    tray.setToolTip(tooltipOf(state));
  }
  if (panel && !panel.isDestroyed()) panel.webContents.send(STATE_CHANNEL, state);
}

const lightColour = () => lightOf(state).colour;
const dot = (colour: Colour) => nativeImage.createFromBitmap(dotPixels(colour, 22), { width: 22, height: 22 });

const toMenu = (i: Item): MenuItemConstructorOptions => ("separator" in i
  ? { type: "separator" }
  : { label: i.label, enabled: i.enabled ?? true, ...(i.action ? { click: () => void act(i.action!) } : {}) });

const webPreferences = { preload: join(__dirname, "panel-preload.cjs"), sandbox: true, contextIsolation: true };

function makePanel() {
  if (KIOSK) { makeKiosk(); return; }
  panel = new BrowserWindow({
    width: PANEL_WIDTH, height: 420, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: "Outpost", backgroundColor: "#1a1714",
    webPreferences,
  });
  panel.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(panelPage())}`);
  panel.on("blur", () => { if (!DEMO) panel?.hide(); });
  panel.on("closed", () => { panel = null; });
}

function place() {
  if (!panel) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const [w] = panel.getContentSize();
  panel.setPosition(wa.x + wa.width - w - 8, wa.y + 8);
}

// --- The kiosk's screen ------------------------------------------------------------------------

let quitting = false;
const went: number[] = []; // when the kiosk's page went (closed or crashed), for reopenDelay
let reopening: ReturnType<typeof setTimeout> | null = null;

// The screen it fills: the one --screen names, else the smallest (kiosk.ts, screenFor).
function kioskBounds() {
  const primary = screen.getPrimaryDisplay().id;
  const d = screenFor(screen.getAllDisplays().map((x) => ({ id: x.id, bounds: x.bounds, primary: x.id === primary })), MODE.screen);
  return d?.bounds ?? { x: 0, y: 0, ...KIOSK_SIZE };
}

// A window that fills that screen, with nothing on it that closes it. In the demo it's an ordinary
// 800x480 window instead, so looking at it doesn't take over the screen.
function makeKiosk() {
  const b = DEMO ? { ...(MODE.screen ?? KIOSK_SIZE), x: undefined, y: undefined } : kioskBounds();
  const win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, useContentSize: true, show: false, title: "Outpost", backgroundColor: "#1a1714",
    // Resizable even in kiosk mode: GNOME won't make a fixed-size window fullscreen, and left as an
    // ordinary frameless window Chromium pads it with its shadow and the screen cuts it off.
    frame: DEMO, resizable: true, closable: DEMO, minimizable: false, maximizable: false, fullscreenable: !DEMO,
    skipTaskbar: !DEMO, alwaysOnTop: !DEMO, autoHideMenuBar: true, webPreferences,
  });
  panel = win;
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(panelPage({ kiosk: true }))}`);
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => { /* no pinch zoom: best effort */ });
  win.webContents.on("did-finish-load", () => {
    const [width, height] = win.getContentSize();
    win.webContents.setZoomFactor(zoomFor({ width, height }));
  });
  win.once("ready-to-show", () => { if (!DEMO) win.setKiosk(true); win.show(); });
  // Nothing on the screen closes it: only quitting (systemd stopping the job, or Quit panel).
  win.on("close", (e) => { if (!quitting && !DEMO) e.preventDefault(); });
  let gone = false;
  win.on("closed", () => {
    if (panel === win) panel = null;
    if (quitting) return;
    if (DEMO && !gone) { app.quit(); return; } // the demo's window closed by hand
    reopenSoon();
  });
  // A crashed or killed page, or one stuck for 10 seconds: a new window, after a wait that grows
  // if it keeps going.
  const renew = () => { gone = true; if (!win.isDestroyed()) win.destroy(); };
  win.webContents.on("render-process-gone", renew);
  let stuck: ReturnType<typeof setTimeout> | null = null;
  win.webContents.on("unresponsive", () => { stuck ??= setTimeout(renew, 10_000); });
  win.webContents.on("responsive", () => { if (stuck) { clearTimeout(stuck); stuck = null; } });
}

function reopenSoon() {
  if (reopening || quitting) return;
  went.push(Date.now());
  while (went.length > 10) went.shift();
  reopening = setTimeout(() => { reopening = null; if (!quitting && !panel) { makeKiosk(); void refresh(); } }, reopenDelay(went, Date.now()));
}

// A screen plugged in or taken away: fill the right one again.
let placing: ReturnType<typeof setTimeout> | null = null;
function placeKiosk() {
  if (placing) clearTimeout(placing);
  placing = setTimeout(() => {
    placing = null;
    if (!panel || panel.isDestroyed() || DEMO) return;
    const b = kioskBounds();
    const now = panel.getBounds();
    if (now.x === b.x && now.y === b.y && now.width === b.width && now.height === b.height) return;
    panel.setKiosk(false);
    panel.setBounds(b);
    panel.setKiosk(true);
    panel.webContents.setZoomFactor(zoomFor(b));
  }, 1_000);
}

// The frame's picture: the next from the folder, read whole and sent as a data: address, since the
// page loads nothing. Sent again to a page that's just opened. With one of Outpost's own goes the
// scene it was drawn from, which the page plays over it; a folder of your own is stills.
const pictureDir = MODE.wallpapers ? resolve(MODE.wallpapers) : join(HERE, ...WALLPAPERS);
const shownPictures: string[] = [];
let picture: string | null = null;
let scene: string | null = null;

function turnPicture() {
  let names: string[] = [];
  try { names = picturesIn(readdirSync(pictureDir)); } catch { /* no folder: the frame stays dark */ }
  const next = nextPicture(names, shownPictures, Math.random);
  if (!next) return;
  shownPictures.push(next);
  while (shownPictures.length > 12) shownPictures.shift();
  try { picture = `data:${pictureType(next)};base64,${readFileSync(join(pictureDir, next)).toString("base64")}`; } catch { return; }
  scene = MODE.wallpapers ? null : sceneOf(next);
  if (panel && !panel.isDestroyed()) panel.webContents.send(PICTURE_CHANNEL, picture, scene);
}

function showKiosk() {
  if (!panel || panel.isDestroyed()) { if (!reopening) makeKiosk(); return; }
  panel.show();
  panel.focus();
}

function togglePanel() {
  if (KIOSK) { showKiosk(); void refresh(); return; }
  if (!panel || panel.isDestroyed()) makePanel();
  if (panel!.isVisible()) { panel!.hide(); return; }
  place();
  panel!.show();
  panel!.focus();
  void refresh();
}

// --- Doing -----------------------------------------------------------------------------------

// From the indicator a question is the desktop's own dialog; on the kiosk's screen it's in the page.
async function ask(w: Asking): Promise<boolean> {
  const opts = { type: "warning" as const, message: w.message, detail: w.detail, buttons: [w.go, "Cancel"], defaultId: 1, cancelId: 1 };
  const r = panel?.isVisible() ? await dialog.showMessageBox(panel, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

async function restartOutpost(): Promise<Said> {
  const units = appUnits(state.units);
  if (state.answering) {
    // The chart notes the outposts it started, so they start again with it; systemd starts it again.
    const res = await chartFetch("/api/restart", true);
    // An update that isn't finished: asked of systemd instead, it would start new code without its packages.
    const no = res && !res.ok ? res.body as { error?: string; unfinished?: boolean } | null : null;
    if (no?.unfinished) return { ok: false, text: no.error ?? "The last update didn't finish: pull again first." };
    if (res?.ok) {
      const others = units.filter((u) => u.role !== "chart" && u.active === "active").map((u) => u.id);
      if (others.length) { const r = await systemctl("restart", others); if (!r.ok) return { ok: false, text: r.out }; }
      return { ok: true, text: "Restarting: the star chart is back in about 15 seconds, with the outposts it had started." };
    }
  }
  const r = await systemctl("restart", units.map((u) => u.id));
  return r.ok ? { ok: true, text: "Restarted." } : { ok: false, text: r.out };
}

// going: it was refused because of that, with nothing moved.
async function pull(anyway: boolean): Promise<Said & { going?: Going[] }> {
  const why = pullRefusal(state.code);
  if (why) return { ok: false, text: why };
  let result: UpdateResult;
  if (state.answering) {
    const res = await chartFetch("/api/update", { anyway });
    const body = res ? res.body as { error?: string; did?: string[]; appAgain?: string } | null : null;
    if (!res) return { ok: false, text: "The star chart stopped answering." };
    if (!res.ok || !body?.did) {
      const going = goingFrom(body);
      return { ok: false, text: body?.error ?? `The star chart said ${res.status}.`, ...(going ? { going } : {}) };
    }
    result = body as UpdateResult;
  } else {
    try { result = await localUpdater(rootOf(state)).apply({ anyway }); }
    catch (e) { return { ok: false, text: e instanceof Error ? e.message : String(e), ...(e instanceof WorkGoing ? { going: e.going } : {}) }; }
  }
  return { ok: true, text: [...result.did, ...(result.appAgain ? [result.appAgain] : [])].join(" ") };
}

// What's going in the outposts just now, before what would move the code under it or cut it off
// (askingFor). Nothing when it would be refused anyway.
async function goingUnder(a: Action): Promise<Going[]> {
  if (a === "checkout" ? checkoutRefusal(state.code) : a !== "pull-restart" || pullRefusal(state.code)) return [];
  if (DEMO) return state.outposts.flatMap((o) => (o.runs.length || o.queued ? [{ name: o.name, running: o.runs.length, queued: o.queued }] : []));
  return workGoing(outpostsOf(rootOf(state)));
}

// ask: it can't go before that's answered.
async function carryOut(a: Action, anyway: boolean): Promise<Said & { ask?: Asking } | null> {
  const units = state.units;
  // Looked at again here: a yes to the kiosk's plain question isn't a yes to what has begun since.
  if (!anyway && (a === "checkout" || a === "pull-restart")) {
    const going = await goingUnder(a);
    if (going.length) return { ok: false, text: `${goingLine(going)}. Nothing was moved.`, ask: goingAsk(a, going) };
  }
  if (a.startsWith("unit:")) {
    const [, verb, id] = a.split(":") as [string, Verb, string];
    const r = await systemctl(verb, [id]);
    return r.ok ? null : { ok: false, text: r.out };
  }
  switch (a) {
    case "start": { const r = await systemctl("start", appUnits(units).map((u) => u.id)); return r.ok ? null : { ok: false, text: r.out }; }
    case "stop": {
      const r = await systemctl("stop", appUnits(units).filter((u) => u.active !== "inactive").map((u) => u.id));
      return r.ok ? { ok: true, text: "Stopped." } : { ok: false, text: r.out };
    }
    case "restart": return restartOutpost();
    case "checkout": {
      const why = checkoutRefusal(state.code);
      if (why) return { ok: false, text: why };
      const r = await run("git", ["switch", "main"], rootOf(state));
      if (r.cut) return { ok: false, text: `Switching to main was cut off (${r.out}). Run git status in the checkout before you restart.` };
      return r.ok ? { ok: true, text: "On main. Restart Outpost to run it." } : { ok: false, text: r.out };
    }
    case "refresh": {
      // Fetched now, not on the half-hourly round: what's new on main shows (and Pull with it) at once.
      const code = await readCode(rootOf(state), state.answering, true);
      codeAt = Date.now();
      state = { ...state, code };
      return refreshedLine(code);
    }
    case "pull":
    case "pull-restart": {
      const { going, ...p } = await pull(anyway);
      if (going) return { ...p, ask: goingAsk(a, going) };
      if (!p.ok || a === "pull") return p;
      const r = await restartOutpost();
      return { ok: r.ok, text: `${p.text} ${r.text}` };
    }
    default: return null;
  }
}

let askedAt = 0;
let askTimer: ReturnType<typeof setTimeout> | null = null;
const stopAsking = () => { if (askTimer) clearTimeout(askTimer); askTimer = null; state = { ...state, asking: null }; };

// On the kiosk's screen the question stays up until it's answered or its time is out; from the
// indicator it's a dialog, and a yes carries on.
async function question(q: Asking) {
  if (!KIOSK) { if (await ask(q)) await act(q.action, true, q.anyway); return; }
  if (askTimer) clearTimeout(askTimer);
  state = { ...state, asking: q };
  askedAt = Date.now();
  askTimer = setTimeout(() => { stopAsking(); show(); }, ASK_FOR_MS);
  show();
}

let looking = false; // at what's going, before anything is asked
async function act(a: Action, asked = false, anyway = false) {
  switch (a) {
    case "panel": togglePanel(); return;
    case "quit": app.quit(); return;
    case "cancel": if (state.asking) { stopAsking(); show(); } return;
    case "confirm": {
      // A second tap of the button that asked isn't a yes.
      const q = state.asking;
      if (!q || Date.now() - askedAt < 600) return;
      stopAsking();
      await act(q.action, true, q.anyway);
      return;
    }
    // Signed in, with a one-time link asked of the chart: the browser it opens in may never have been handed one.
    case "open-chart": void chartFetch("/api/login/link", true).then((r) => shell.openExternal(chartLinkIn(r?.ok ? r.body : null, PORT) ?? `${CHART}/`)); return;
    case "show-log": {
      const chart = state.units.find((u) => u.role === "chart");
      const file = chart ? logFileIn((await run("systemctl", ["--user", "cat", chart.id])).out) : null;
      if (file && existsSync(file)) void shell.openPath(file);
      else { state = { ...state, said: { ok: false, text: "The star chart's job keeps no log file." } }; show(); }
      return;
    }
  }
  if (state.doing || looking || (state.asking && !asked)) return; // one thing at a time
  looking = true;
  const going = asked ? [] : await goingUnder(a).catch(() => []); // (carryOut looks again)
  looking = false;
  const q = asked ? null : askingFor(a, state, KIOSK, going);
  if (q) return question(q);
  state = { ...state, doing: doingLine(a), said: null };
  show();
  let said: Said | null, next: Asking | undefined;
  if (DEMO) { await new Promise((r) => setTimeout(r, 1200)); said = { ok: true, text: `${doingLine(a).replace("…", "")}: done (demo).` }; }
  else { try { const r = await carryOut(a, anyway); next = r?.ask; said = r && { ok: r.ok, text: r.text }; } catch (e) { said = { ok: false, text: e instanceof Error ? e.message : String(e) }; } }
  state = { ...state, doing: "", said };
  await refresh({ code: true });
  if (next && !state.doing && !state.asking) await question(next);
}

// --- Starting --------------------------------------------------------------------------------

// Its own folder for what Electron keeps (~/.config/outpost-panel), not the one every unnamed
// Electron app shares.
app.setName("outpost-panel");
app.setPath("userData", join(app.getPath("appData"), "outpost-panel"));
// systemd stops it with SIGTERM: quit as the app would, not with Electron's own handling, which
// leaves a core dump behind.
for (const sig of ["SIGTERM", "SIGINT"] as const) { takesSignal(sig); process.on(sig, () => app.quit()); }
app.on("before-quit", () => { quitting = true; });

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => togglePanel());
  app.on("window-all-closed", () => { /* the indicator stays */ });
  app.whenReady().then(() => {
    app.dock?.hide();
    tray = new Tray(dot(lightColour()));
    tray.setToolTip("Outpost");
    tray.on("click", () => togglePanel());
    ipcMain.on(STATE_CHANNEL, (e) => {
      if (e.sender !== panel?.webContents) return;
      e.sender.send(STATE_CHANNEL, state);
      if (KIOSK && picture) e.sender.send(PICTURE_CHANNEL, picture, scene);
    });
    ipcMain.on(ACT_CHANNEL, (e, raw) => {
      if (e.sender !== panel?.webContents) return;
      const a = actionFrom(raw, state.units);
      if (a) void act(a);
    });
    ipcMain.on(SIZE_CHANNEL, (e, h) => {
      if (KIOSK || e.sender !== panel?.webContents || typeof h !== "number" || !Number.isFinite(h)) return;
      const max = screen.getPrimaryDisplay().workArea.height - 16;
      panel.setContentSize(PANEL_WIDTH, Math.max(120, Math.min(max, Math.ceil(h))));
    });
    show();
    void refresh({ code: true });
    const tick = () => { void refresh().finally(() => setTimeout(tick, panel?.isVisible() ? EVERY_SHOWN : EVERY_HIDDEN)); };
    setTimeout(tick, EVERY_HIDDEN);
    if (KIOSK) {
      makeKiosk();
      if (!DEMO) powerSaveBlocker.start("prevent-display-sleep"); // let go of when the panel stops
      turnPicture();
      setInterval(turnPicture, WALLPAPER_EVERY_MS);
      screen.on("display-added", placeKiosk);
      screen.on("display-removed", placeKiosk);
      screen.on("display-metrics-changed", placeKiosk);
    } else if (DEMO) togglePanel();
  });
}
