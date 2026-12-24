// A stand-in for Electron, so main.test.ts can run the real main.ts under plain Node. It's built
// into the throwaway checkout as its node_modules/electron, and has only what main.ts asks for as it
// starts and opens windows. Nothing is drawn and no page is loaded: each window says which session
// it was made with and what it was sent to load, and the test, which is the parent process, asks for
// that and does what a person would (the menu, the Dock).

import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { STOP_WAIT } from "./keeping.ts";

// What the test asks (`do`), and what it's told back.
export type Ask = { do: "toggle" } | { do: "dock" } | { do: "look" } | { do: "quit" } | { do: "go"; url: string } | { do: "may"; partition: string; permission: string; url: string; mediaTypes?: string[] };
export type Page = { session: string; urls: string[]; gone: boolean };
export type Box = { message: string; detail?: string; buttons?: string[]; defaultId?: number };
// `waiting`: what each open window that isn't a chart's or an outpost's was given to show.
export type Seen = { pages: Page[]; waiting: string[]; boxes: Box[]; tunnels: number; may: boolean | null };

type Answer = (yes: boolean) => void;
class FakeSession {
  ask: ((wc: unknown, permission: string, answer: Answer, details: object) => void) | null = null;
  constructor(readonly name: string) {}
  setPermissionRequestHandler(f: FakeSession["ask"]) { this.ask = f; }
  setPermissionCheckHandler() { /* the same rule as the request's (windows.ts, permitted) */ }
  async listWordsInSpellCheckerDictionary(): Promise<string[]> { throw new Error("no dictionary here"); }
  addWordToSpellCheckerDictionary() { /* none kept */ }
}
// The default session goes by "default" and any other by its partition.
const sessions = new Map<string, FakeSession>();
const sessionOf = (name: string) => sessions.get(name) ?? sessions.set(name, new FakeSession(name)).get(name)!;
export const session = { defaultSession: sessionOf("default"), fromPartition: (partition: string) => sessionOf(partition) };

const boxes: Box[] = [];
let tunnels = 0;

class FakeContents extends EventEmitter {
  constructor(readonly id: number, readonly session: FakeSession) { super(); }
  setWindowOpenHandler() { /* no page here opens any */ }
  async executeJavaScript() { return true; }
  isDestroyed() { return false; }
  reload() { /* nothing was loaded */ }
}

const windows: BrowserWindow[] = [];
export class BrowserWindow extends EventEmitter {
  static getAllWindows() { return windows.filter((w) => !w.gone); }
  static getFocusedWindow() { return null; }
  static fromWebContents(c: unknown) { return windows.find((w) => (w.webContents as unknown) === c) ?? null; }
  readonly webContents: FakeContents;
  readonly urls: string[] = [];
  gone = false;
  constructor(options: { webPreferences?: { session?: FakeSession } }) {
    super();
    this.webContents = new FakeContents(windows.push(this), options.webPreferences?.session ?? session.defaultSession);
    app.emit("web-contents-created", {}, this.webContents);
    app.emit("browser-window-created", {}, this);
  }
  async loadURL(url: string) { this.urls.push(url); }
  isDestroyed() { return this.gone; }
  isVisible() { return !this.gone; }
  isFocused() { return false; }
  isMinimized() { return false; }
  isMaximized() { return false; }
  getNormalBounds() { return { x: 0, y: 0, width: 800, height: 600 }; }
  getTitle() { return ""; }
  setTitle() { /* not looked at */ }
  show() { /* not drawn */ }
  focus() { /* not drawn */ }
  destroy() {
    this.gone = true;
    this.emit("closed");
    if (!BrowserWindow.getAllWindows().length) app.emit("window-all-closed");
  }
}
export class WebContentsView {}

let mayQuit = false;
// The time a quit gives the chart (keeping.ts STOP_WAIT) is longer than any test sits through: here it's a second.
const reallyLater = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number, ...args: []) => reallyLater(f, ms === STOP_WAIT ? 1_000 : ms, ...args)) as typeof setTimeout;

// Where the app keeps its own files: the test's folder, never the real app's.
export const app = Object.assign(new EventEmitter(), {
  dock: undefined,
  setName() { /* nothing shows it */ },
  getPath: () => process.env.FAKE_USER_DATA!,
  isReady: () => true,
  whenReady: async () => { /* at once */ },
  requestSingleInstanceLock: () => true,
  setAboutPanelOptions() { /* nothing shows it */ },
  relaunch() { /* no box here is answered Restart Now */ },
  exit: (code = 0) => process.exit(code),
  // Only once the test has asked for a quit (else it ends the app itself): then as Electron does it,
  // where whoever hears of it first may hold it.
  quit() {
    if (!mayQuit) return;
    let held = false;
    app.emit("before-quit", { preventDefault() { held = true; } });
    if (held) return;
    app.emit("will-quit", {});
    process.exit(0);
  },
});

type Item = { label?: string; click?: () => void; submenu?: Item[] };
let menu: Item[] = [];
export const Menu = { buildFromTemplate: (template: Item[]) => template, setApplicationMenu: (template: Item[]) => { menu = template; } };
const itemCalled = (label: string, items = menu): Item | undefined =>
  items.flatMap((i) => [i, ...(i.submenu ? [itemCalled(label, i.submenu)] : [])]).find((i) => i?.label === label);

// Every box is answered with its last button (Later, Cancel, OK).
export const dialog = { showMessageBoxSync: (box: Box) => { boxes.push(box); return (box.buttons?.length ?? 1) - 1; } };
export const ipcMain = new EventEmitter();
export const nativeTheme = { themeSource: "system" };
export const screen = { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1600, height: 1000 } }] };
export const shell = { openExternal: async () => { /* nothing leaves */ }, openPath: async () => "", showItemInFolder() { /* nothing opens */ } };
export const clipboard = { writeText() { /* left alone */ } };

// The app's tunnel is counted, and never an ssh: something that runs until it's stopped.
const really = childProcess.spawn;
childProcess.spawn = ((command: string, args: string[], options: object) => {
  if (!command.endsWith("/ssh")) return really(command, args, options);
  tunnels++;
  return really(process.execPath, ["-e", "setInterval(() => {}, 1000)"], options);
}) as typeof childProcess.spawn;

process.on("message", (ask: Ask) => {
  let may: boolean | null = null;
  if (ask.do === "toggle") itemCalled("Star Chart on Another Machine")!.click!();
  if (ask.do === "dock") app.emit("second-instance"); // the app opened again, as a click on the Dock does with no window up
  if (ask.do === "quit") { mayQuit = true; return app.quit(); } // (what's heard back is the app ending)
  if (ask.do === "go") { // the page of the first window goes to an address, as the chart's does to open an outpost
    const page = windows.find((w) => !w.gone && w.urls.some((u) => u.startsWith("http")))!;
    page.webContents.emit("will-navigate", { url: ask.url, preventDefault() { /* nothing was going there */ } }, ask.url);
  }
  if (ask.do === "may") sessions.get(ask.partition)?.ask?.(null, ask.permission, (yes) => { may = yes; }, { requestingUrl: ask.url, mediaTypes: ask.mediaTypes });
  // The windows with a page of an outpost's or the chart's (the waiting window's is a data: address).
  const pages = windows.filter((w) => w.urls.some((u) => u.startsWith("http"))).map((w) => ({ session: w.webContents.session.name, urls: w.urls, gone: w.gone }));
  const waiting = windows.filter((w) => !w.gone).flatMap((w) => w.urls.filter((u) => u.startsWith("data:")).map(decodeURIComponent));
  process.send!({ pages, waiting, boxes, tunnels, may } satisfies Seen);
});
process.on("disconnect", () => process.exit(0));
