// What the desktop app's starting window runs (desktop/starting.ts is the page; scripts/desktop-build.ts
// builds this into desktop/dist/starting.js, which the page carries whole). The window opens before
// there is any server to ask for a theme, so it wears Outpost's own colours, light or dark with the system.

import { CAMP_DARK, CAMP_LIGHT, playStarLoop } from "./starloop.ts";

const sky = document.getElementById("sky");
if (sky instanceof HTMLCanvasElement) {
  const dark = matchMedia("(prefers-color-scheme: dark)");
  playStarLoop(sky, () => (dark.matches ? CAMP_DARK : CAMP_LIGHT));
}
