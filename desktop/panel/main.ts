// The panel: an indicator in the top bar of the always-on Linux box that runs Outpost under
// systemd, and the small dashboard it opens.  npm run panel  (npm run panel:install sets it to
// start with the desktop: scripts/panel-install.ts)
//
// Outpost runs there as systemd user jobs (scripts/relay/relay.sh: the star chart, which starts
// the outposts, and the tunnels), in the background with nothing on the screen to say so. The
// indicator's dot says how it is (state.ts, lightOf); its menu and the panel say more and do the everyday things: start, stop
// and restart Outpost or one job, check out main, pull. Outposts themselves are started from the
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
// (src/services/outposts/update.service.ts, which imports nothing of the camp's) for a pull.
//
// The rules are in files of their own, free of Electron so they can be tested: state.ts (what's
// read and what the dot says), actions.ts (the buttons), tray.ts (the indicator and its menu),
// page.ts (the panel's page); this file reads, shows and carries out.
//
//   npm run panel -- --demo   a made-up state, to look at it on a machine without the jobs

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statfsSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import { BrowserWindow, Menu, Tray, app, dialog, ipcMain, nativeImage, screen, shell, type MenuItemConstructorOptions } from "electron";
import { runIn, updater, type Run, type UpdateResult, type UpdateStatus } from "../../src/services/outposts/update.service.ts";
import { hubTokenIn } from "../quitting.ts";
import { ACT_CHANNEL, actionFrom, appUnits, checkoutRefusal, cutWarning, doingLine, pullRefusal, SIZE_CHANNEL, STATE_CHANNEL, systemctlArgs, type Action, type Verb } from "./actions.ts";
import { demoState } from "./demo.ts";
import { panelPage, PANEL_WIDTH } from "./page.ts";
import { LABEL, lightOf, logFileIn, memoryFrom, outpostsFrom, QUEUE_FILE, queueFrom, SHOW_PROPS, temperatureFrom, unitFilesFrom, unitsFrom, type Colour, type Machine, type Outpost, type PanelState, type Said } from "./state.ts";
import { dotPixels, tooltipOf, trayItems, type Item } from "./tray.ts";

const DEMO = process.argv.includes("--demo");
const PORT = Number(process.env.HUB_PORT ?? 4700);
const CHART = `http://localhost:${PORT}`;
const HERE = resolve(__dirname, "..", ".."); // desktop/dist/panel.cjs → the checkout
const EVERY_SHOWN = 4_000, EVERY_HIDDEN = 15_000, CODE_EVERY = 60_000;

type Ran = { ok: boolean; out: string };
const run = (cmd: string, args: string[], cwd = HERE, timeoutMs = 30_000) => new Promise<Ran>((done) => {
  execFile(cmd, args, { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
    (err, stdout, stderr) => done({ ok: !err, out: `${stdout}${stderr}`.trim() || (err ? err.message : "") }));
});
const systemctl = (verb: Verb, ids: string[]) => run("systemctl", systemctlArgs(verb, ids), HERE, 60_000);

// --- Reading ---------------------------------------------------------------------------------

let token: string | null = null;

async function chartFetch(path: string, init: RequestInit = {}): Promise<Response | null> {
  try {
    if (!token) token = hubTokenIn(await (await fetch(`${CHART}/`, { signal: AbortSignal.timeout(2_000) })).text());
    if (!token) return null;
    const ask = () => fetch(`${CHART}${path}`, { ...init, headers: { ...init.headers, "x-hub-token": token ?? "", "content-type": "application/json" }, signal: AbortSignal.timeout(path === "/api/update" && init.method === "POST" ? 15 * 60_000 : 10_000) });
    let res = await ask();
    if (res.status === 401) { // the chart started again since: its page has a new token
      token = hubTokenIn(await (await fetch(`${CHART}/`, { signal: AbortSignal.timeout(2_000) })).text());
      res = await ask();
    }
    return res;
  } catch { token = null; return null; }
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
    const runner: Run = (cmd, args, t) => base(cmd === process.execPath ? "node" : cmd, args, t);
    local = { root, up: updater({ root, running: "", canRestart: true, run: runner }) };
  }
  return local.up;
};
const isStatus = (x: unknown): x is UpdateStatus => !!x && typeof (x as UpdateStatus).head === "string" && typeof (x as UpdateStatus).behind === "number";

async function readCode(root: string, answering: boolean, fresh = false): Promise<UpdateStatus | null> {
  if (answering) {
    const res = await chartFetch(`/api/update${fresh ? "?fresh=1" : ""}`);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    if (isStatus(body)) return body;
  }
  try { return await localUpdater(root).status(fresh); } catch { return null; }
}

// --- State -----------------------------------------------------------------------------------

let state: PanelState = DEMO ? demoState() : {
  host: os.hostname(), at: Date.now(), units: [], port: PORT, answering: false, code: null, outposts: [],
  machine: readMachine(HERE), doing: "", said: null,
};
let codeAt = 0;
let reading: Promise<void> | null = null;

const rootOf = (s: PanelState) => s.units.find((u) => u.role === "chart")?.dir || HERE;

function refresh(o: { code?: boolean; fresh?: boolean } = {}): Promise<void> {
  if (DEMO) { state = { ...demoState(), doing: state.doing, said: state.said }; show(); return Promise.resolve(); }
  if (reading) return reading;
  reading = (async () => {
    const units = await readUnits();
    const root = units.find((u) => u.role === "chart")?.dir || HERE;
    const outRes = await chartFetch("/api/outposts");
    const answering = !!outRes?.ok;
    const outposts = answering ? withRuns(outpostsFrom(await outRes!.json().catch(() => null))) : [];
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

function makePanel() {
  panel = new BrowserWindow({
    width: PANEL_WIDTH, height: 420, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: "Outpost", backgroundColor: "#1a1714",
    webPreferences: { preload: join(__dirname, "panel-preload.cjs"), sandbox: true, contextIsolation: true },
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

function togglePanel() {
  if (!panel || panel.isDestroyed()) makePanel();
  if (panel!.isVisible()) { panel!.hide(); return; }
  place();
  panel!.show();
  panel!.focus();
  void refresh();
}

// --- Doing -----------------------------------------------------------------------------------

async function ask(w: { message: string; detail: string }, go: string): Promise<boolean> {
  const opts = { type: "warning" as const, message: w.message, detail: w.detail, buttons: [go, "Cancel"], defaultId: 1, cancelId: 1 };
  const r = panel?.isVisible() ? await dialog.showMessageBox(panel, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

async function restartOutpost(): Promise<Said> {
  const units = appUnits(state.units);
  if (state.answering) {
    // The chart notes the outposts it started, so they start again with it; systemd starts it again.
    const res = await chartFetch("/api/restart", { method: "POST", body: "{}" });
    if (res?.ok) {
      const others = units.filter((u) => u.role !== "chart" && u.active === "active").map((u) => u.id);
      if (others.length) { const r = await systemctl("restart", others); if (!r.ok) return { ok: false, text: r.out }; }
      return { ok: true, text: "Restarting: the star chart is back in about 15 seconds, with the outposts it had started." };
    }
  }
  const r = await systemctl("restart", units.map((u) => u.id));
  return r.ok ? { ok: true, text: "Restarted." } : { ok: false, text: r.out };
}

async function pull(): Promise<Said> {
  const why = pullRefusal(state.code);
  if (why) return { ok: false, text: why };
  let result: UpdateResult;
  if (state.answering) {
    const res = await chartFetch("/api/update", { method: "POST", body: "{}" });
    const body = res ? await res.json().catch(() => null) as { error?: string; did?: string[]; appAgain?: string } | null : null;
    if (!res) return { ok: false, text: "The star chart stopped answering." };
    if (!res.ok || !body?.did) return { ok: false, text: body?.error ?? `The star chart said ${res.status}.` };
    result = body as UpdateResult;
  } else {
    try { result = await localUpdater(rootOf(state)).apply(); }
    catch (e) { return { ok: false, text: e instanceof Error ? e.message : String(e) }; }
  }
  return { ok: true, text: [...result.did, ...(result.appAgain ? [result.appAgain] : [])].join(" ") };
}

async function carryOut(a: Action): Promise<Said | null> {
  const units = state.units;
  if (a.startsWith("unit:")) {
    const [, verb, id] = a.split(":") as [string, Verb, string];
    const r = await systemctl(verb, [id]);
    return r.ok ? null : { ok: false, text: r.out };
  }
  switch (a) {
    case "start": { const r = await systemctl("start", appUnits(units).map((u) => u.id)); return r.ok ? null : { ok: false, text: r.out }; }
    case "stop": {
      const w = cutWarning("stop", state.outposts);
      if (w && !(await ask(w, "Stop Outpost"))) return null;
      const r = await systemctl("stop", appUnits(units).filter((u) => u.active !== "inactive").map((u) => u.id));
      return r.ok ? { ok: true, text: "Stopped. The tunnel stays up, so it can be started again from elsewhere." } : { ok: false, text: r.out };
    }
    case "restart": {
      const w = cutWarning("restart", state.outposts);
      if (w && !(await ask(w, "Restart Outpost"))) return null;
      return restartOutpost();
    }
    case "checkout": {
      const why = checkoutRefusal(state.code);
      if (why) return { ok: false, text: why };
      const r = await run("git", ["switch", "main"], rootOf(state));
      return r.ok ? { ok: true, text: "On main. Restart Outpost to run it." } : { ok: false, text: r.out };
    }
    case "pull": return pull();
    case "pull-restart": {
      const w = cutWarning("restart", state.outposts);
      if (w && !(await ask(w, "Pull and restart"))) return null;
      const p = await pull();
      if (!p.ok) return p;
      const r = await restartOutpost();
      return { ok: r.ok, text: `${p.text} ${r.text}` };
    }
    default: return null;
  }
}

async function act(a: Action) {
  switch (a) {
    case "panel": togglePanel(); return;
    case "quit": app.quit(); return;
    case "open-chart": void shell.openExternal(`${CHART}/`); return;
    case "show-log": {
      const chart = state.units.find((u) => u.role === "chart");
      const file = chart ? logFileIn((await run("systemctl", ["--user", "cat", chart.id])).out) : null;
      if (file && existsSync(file)) void shell.openPath(file);
      else { state = { ...state, said: { ok: false, text: "The star chart's job keeps no log file." } }; show(); }
      return;
    }
  }
  if (state.doing) return; // one thing at a time
  state = { ...state, doing: doingLine(a), said: null };
  show();
  let said: Said | null;
  if (DEMO) { await new Promise((r) => setTimeout(r, 1200)); said = { ok: true, text: `${doingLine(a).replace("…", "")}: done (demo).` }; }
  else { try { said = await carryOut(a); } catch (e) { said = { ok: false, text: e instanceof Error ? e.message : String(e) }; } }
  state = { ...state, doing: "", said };
  await refresh({ code: true });
}

// --- Starting --------------------------------------------------------------------------------

// Its own folder for what Electron keeps (~/.config/outpost-panel), not the one every unnamed
// Electron app shares.
app.setName("outpost-panel");
app.setPath("userData", join(app.getPath("appData"), "outpost-panel"));
// systemd stops it with SIGTERM: quit as the app would, not with Electron's own handling, which
// leaves a core dump behind.
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => app.quit());

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => togglePanel());
  app.on("window-all-closed", () => { /* the indicator stays */ });
  app.whenReady().then(() => {
    app.dock?.hide();
    tray = new Tray(dot(lightColour()));
    tray.setToolTip("Outpost");
    tray.on("click", () => togglePanel());
    ipcMain.on(STATE_CHANNEL, (e) => { if (e.sender === panel?.webContents) e.sender.send(STATE_CHANNEL, state); });
    ipcMain.on(ACT_CHANNEL, (e, raw) => {
      if (e.sender !== panel?.webContents) return;
      const a = actionFrom(raw, state.units);
      if (a) void act(a);
    });
    ipcMain.on(SIZE_CHANNEL, (e, h) => {
      if (e.sender !== panel?.webContents || typeof h !== "number" || !Number.isFinite(h)) return;
      const max = screen.getPrimaryDisplay().workArea.height - 16;
      panel.setContentSize(PANEL_WIDTH, Math.max(120, Math.min(max, Math.ceil(h))));
    });
    show();
    void refresh({ code: true });
    const tick = () => { void refresh().finally(() => setTimeout(tick, panel?.isVisible() ? EVERY_SHOWN : EVERY_HIDDEN)); };
    setTimeout(tick, EVERY_HIDDEN);
    if (DEMO) togglePanel();
  });
}
