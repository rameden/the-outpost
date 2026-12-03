// What the desktop app's starting window runs (desktop/starting.ts is the page; scripts/desktop-build.ts
// builds this into desktop/dist/starting.js, which the page carries whole). The window opens before
// there is any server to ask for a theme: it is light only when the app's theme is (the page's
// <html class="light">), otherwise dark, the loop's default.

import { CAMP_DARK, CAMP_LIGHT, playStarLoop } from "./starloop.ts";

const sky = document.getElementById("sky");
if (sky instanceof HTMLCanvasElement) {
  const pal = document.documentElement.classList.contains("light") ? CAMP_LIGHT : CAMP_DARK;
  playStarLoop(sky, () => pal);
}
