// The app's menus: what's in the menu bar, and the one thing the Dock's menu adds.
//
// A template only, so nothing here needs Electron running (the import is of a type) and
// `node --test` can read it (desktop/menu.test.ts). main.ts builds the menus from it.
//
// Every item with a key names it here, even where its role has the same key by default, so the
// test can check each against the page's own shortcuts (ui/src/config/shortcuts.ts): a key in a
// menu is the menu's wherever the page hasn't taken it first, so the two lists mustn't share one.
// Undo and Redo are the exception, and on purpose: the message box keeps its own history, and
// hears them both as keys and from this menu (ui/src/components/MessageInput.tsx, "beforeinput").

import type { MenuItemConstructorOptions } from "electron";

export type MenuDoes = {
  chart: () => void;                              // show the star chart's window, opening it if it was closed
  outposts: { name: string; show: () => void }[]; // the outposts' windows that are open (listed where the system doesn't list them itself)
  log: () => void;                                // open the app's log (desktop/log.ts)
  browser: () => void;                            // open or close the browser of the outpost window in front
  find: (how: "open" | "next" | "previous") => void; // find in the page in front (desktop/find.ts)
  remote: { on: boolean; toggle: () => void };    // the star chart is on another machine, through a tunnel (desktop/remote.ts)
  catchUp: { going: boolean; run: () => void; status: string }; // bring this machine's checkout up to date now, and where it stands (desktop/catchup.ts)
};

// View → Browser reaches the page this way: main.ts sends "browser" on PAGE_CHANNEL to the outpost
// window in front, and its preload (desktop/preload.ts) fires BROWSER_EVENT on the page's window,
// which the page takes as /browser (ui/src/services/bus.service.ts, MENU_BROWSER). A plain event
// with nothing in it: the page is given nothing it could call back with.
export const PAGE_CHANNEL = "outpost:menu";
export const BROWSER_EVENT = "outpost:menu-browser";

type Item = MenuItemConstructorOptions;
const line: Item = { type: "separator" };

// "Star Chart", in the Window menu and the Dock's.
export const CHART_KEY = "CmdOrCtrl+Shift+O";

export function menuTemplate(platform: NodeJS.Platform, does: MenuDoes): Item[] {
  const mac = platform === "darwin";
  const chart: Item = { label: "Star Chart", accelerator: CHART_KEY, click: does.chart };
  // A setting, so it sits with the app's own items: the Outpost menu on a Mac, File elsewhere.
  const remote: Item = { label: "Star Chart on Another Machine", type: "checkbox", checked: does.remote.on, click: does.remote.toggle };
  // Under it, since it's remote mode's: there no chart on this machine keeps the checkout up to date
  // (a chart here has its own Updates). No key: it's rarely wanted, and the app does it daily itself.
  const catchUp: Item = { label: does.catchUp.going ? "Catching Up This Checkout…" : "Catch Up This Checkout", enabled: does.remote.on && !does.catchUp.going, click: does.catchUp.run };

  // In remote mode, where the checkout stands as last found, above the item that moves it.
  const standing: Item[] = does.remote.on ? [{ label: does.catchUp.status, enabled: false }] : [];

  const app: Item = { label: "Outpost", submenu: [
    { role: "about" }, line,
    remote, ...standing, catchUp, line,
    { role: "services" }, line,
    { role: "hide", accelerator: "Cmd+H" }, { role: "hideOthers", accelerator: "Cmd+Alt+H" }, { role: "unhide" }, line,
    { role: "quit", accelerator: "Cmd+Q" },
  ] };
  const file: Item = { label: "File", submenu: mac ? [{ role: "close", accelerator: "Cmd+W" }] : [remote, ...standing, catchUp, line, { role: "quit", accelerator: "Ctrl+Q" }] };
  // Without an Edit menu, copy and paste have no keys in a macOS app.
  const edit: Item = { label: "Edit", submenu: [
    { role: "undo", accelerator: "CmdOrCtrl+Z" }, { role: "redo", accelerator: "Shift+CmdOrCtrl+Z" }, line,
    { role: "cut", accelerator: "CmdOrCtrl+X" }, { role: "copy", accelerator: "CmdOrCtrl+C" }, { role: "paste", accelerator: "CmdOrCtrl+V" },
    { role: "pasteAndMatchStyle", accelerator: "Shift+CmdOrCtrl+V" }, { role: "selectAll", accelerator: "CmdOrCtrl+A" }, line,
    // Electron has no find of its own: these open the app's find bar over the page (desktop/find.ts).
    { label: "Find", submenu: [
      { label: "Find…", accelerator: "CmdOrCtrl+F", click: () => does.find("open") },
      { label: "Find Next", accelerator: "CmdOrCtrl+G", click: () => does.find("next") },
      { label: "Find Previous", accelerator: "Shift+CmdOrCtrl+G", click: () => does.find("previous") },
    ] },
  ] };
  const view: Item = { label: "View", submenu: [
    { label: "Browser", click: does.browser }, line, // no key: /browser is the page's own way
    { role: "reload", accelerator: "CmdOrCtrl+R" }, { role: "forceReload", accelerator: "Shift+CmdOrCtrl+R" },
    { role: "toggleDevTools", accelerator: mac ? "Alt+Cmd+I" : "Ctrl+Shift+I" },
    { label: "Show Log", click: does.log }, line, // no key: it's rarely wanted, and the page has most of them
    { role: "resetZoom", accelerator: "CmdOrCtrl+0" }, { role: "zoomIn", accelerator: "CmdOrCtrl+Plus" }, { role: "zoomOut", accelerator: "CmdOrCtrl+-" }, line,
    { role: "togglefullscreen", accelerator: mac ? "Ctrl+Cmd+F" : "F11" },
  ] };
  // macOS lists the open windows under this menu itself (and in the Dock's); elsewhere they're listed here.
  const windows: Item = { role: "windowMenu", label: "Window", submenu: [
    { role: "minimize", accelerator: "CmdOrCtrl+M" }, { role: "zoom" }, line,
    chart,
    ...(mac ? [line, { role: "front" } as Item] : [
      ...does.outposts.map((o): Item => ({ label: o.name, click: o.show })), line,
      { role: "close", accelerator: "Ctrl+W" } as Item,
    ]),
  ] };
  return [...(mac ? [app] : []), file, edit, view, windows];
}

// What the Dock's menu adds to the windows macOS lists there.
export function dockTemplate(does: Pick<MenuDoes, "chart">): Item[] {
  return [{ label: "Star Chart", click: does.chart }];
}

// Every key in a template, each with the item it belongs to.
export function keysIn(items: Item[]): { item: string; key: string }[] {
  return items.flatMap((i) => [
    ...(typeof i.accelerator === "string" ? [{ item: String(i.label ?? i.role), key: i.accelerator }] : []),
    ...(Array.isArray(i.submenu) ? keysIn(i.submenu) : []),
  ]);
}

// A menu key as the page's shortcut sheet writes one (⌘⇧Z on a Mac, Ctrl+Shift+Z elsewhere), so
// the two can be compared.
export function asWritten(key: string, mac: boolean): string {
  const parts = key.split("+");
  const last = parts.pop() ?? "";
  const has = (...names: string[]) => parts.some((p) => names.includes(p));
  const cmd = has("Cmd", "Command") || (mac && has("CmdOrCtrl", "CommandOrControl"));
  const ctrl = has("Ctrl", "Control") || (!mac && has("CmdOrCtrl", "CommandOrControl"));
  const shift = has("Shift"), alt = has("Alt", "Option");
  const name = last === "Plus" ? "+" : last.length === 1 ? last.toUpperCase() : last;
  const plain = [ctrl ? "Ctrl" : "", alt ? "Alt" : "", shift ? "Shift" : "", name].filter(Boolean).join("+");
  return mac && cmd ? `${ctrl ? "Ctrl+" : ""}${alt ? "⌥" : ""}⌘${shift ? "⇧" : ""}${name}` : plain;
}
