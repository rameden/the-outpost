/// <reference lib="dom" />
// Runs in every window before its page (sandboxed: it can reach ipcRenderer and nothing else of
// Electron's). It tells the app which theme the page is wearing, as the page opens and whenever
// it changes (Settings, the header's switch, another tab), so the title bar can match it
// (desktop/theme.ts). It gives the page nothing.

import { ipcRenderer } from "electron";
import { THEME_CHANNEL } from "./theme.ts";

let said: string | undefined;
const say = () => {
  const theme = document.documentElement.dataset.theme ?? "";
  if (theme === said) return;
  said = theme;
  ipcRenderer.send(THEME_CHANNEL, theme);
};

document.addEventListener("DOMContentLoaded", () => {
  say();
  new MutationObserver(say).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}, { once: true });
