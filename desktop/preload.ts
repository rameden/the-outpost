/// <reference lib="dom" />
// Runs in every window before its page (sandboxed: it can reach ipcRenderer and nothing else of
// Electron's). It tells the app which theme the page is wearing, as the page opens and whenever
// it changes (Settings, the header's switch, another tab), so the title bar can match it
// (desktop/theme.ts); and the outpost's name and the colours it's wearing, for the Dock's icon
// (desktop/dockicon.ts). And it passes on View → Browser as a plain event on the page's window
// (desktop/menu.ts, BROWSER_EVENT). And in remote mode it marks an outpost's page as another
// machine's (data-off-world on its root), so the header can say where it runs (remote.ts,
// OFF_WORLD_CHANNEL). And it gives an outpost's page on this machine one thing to call:
// outpostDesktop.pathForFile, where a file or folder it was handed (dropped, or picked) is on disk,
// so a big one is attached where it is and not copied (ui/src/services/desktop.service.ts). It
// gives the page nothing else.

import { contextBridge, ipcRenderer, webUtils } from "electron";
import { darkTokens, LOOK_CHANNEL } from "./dockicon.ts";
import { BROWSER_EVENT, PAGE_CHANNEL } from "./menu.ts";
import { OFF_WORLD_CHANNEL } from "./remote.ts";
import { THEME_CHANNEL } from "./theme.ts";

let said: string | undefined;
const say = () => {
  const theme = document.documentElement.dataset.theme ?? "";
  if (theme === said) return;
  said = theme;
  ipcRenderer.send(THEME_CHANNEL, theme);
};

// The name, and the stylesheet's tokens (ui/src/styles/tokens.css, palettes.css): as they stand
// when the page has picked light or dark, its dark side's when it matches the system (the icon is
// dark unless light was chosen). Sent only when something changed.
let looked: string | undefined;
const look = () => {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const dark = root.dataset.theme ? {} : darkTokens(document.styleSheets, (sel) => root.matches(sel), (cond) => matchMedia(cond).matches);
  const token = (name: string) => dark[name] ?? css.getPropertyValue(name).trim();
  const now = {
    name: document.querySelector('meta[name="outpost"]')?.getAttribute("content")?.trim() ?? "",
    bg: token("--bg"), text: token("--text"), accent: token("--accent"), line: token("--border-strong"),
  };
  const key = JSON.stringify(now);
  if (key === looked || !now.bg) return; // no stylesheet yet: nothing worth drawing
  looked = key;
  ipcRenderer.send(LOOK_CHANNEL, now);
};

// Asked once, as the page opens: only this app's pages (on localhost) are marked, never a site
// opened in a window of its own.
const local = ["localhost", "127.0.0.1"].includes(location.hostname);
const away = local && ipcRenderer.sendSync(OFF_WORLD_CHANNEL) === true;

// Not in remote mode: the outpost is on another machine, where this one's paths mean nothing.
// Only a file the page already holds has a path to give, and "" is the answer for any other.
if (local && !away) {
  contextBridge.exposeInMainWorld("outpostDesktop", {
    pathForFile: (file: File): string => { try { return webUtils.getPathForFile(file); } catch { return ""; } },
  });
}

document.addEventListener("DOMContentLoaded", () => {
  if (away) document.documentElement.setAttribute("data-off-world", "1");
  say();
  look();
  new MutationObserver(() => { say(); look(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette", "data-pack"] });
  // The outpost renamed (its meta changes), or a stylesheet arriving late (the dev server adds them as it goes).
  new MutationObserver(look).observe(document.head, { subtree: true, childList: true, attributes: true, attributeFilter: ["content"] });
  window.addEventListener("load", look);
}, { once: true });

ipcRenderer.on(PAGE_CHANNEL, (_e, what: unknown) => {
  if (what === "browser") window.dispatchEvent(new Event(BROWSER_EVENT));
});
