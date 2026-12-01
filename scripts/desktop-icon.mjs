// Draw the desktop app's icon: docs/brand/outpost-app-icon.svg → desktop/icon.png, 1024 square.
//   npx electron scripts/desktop-icon.mjs
//
// Run it again when the brand file changes. The picture is kept in the repo, since Electron takes
// a png for an icon, not an svg, and nothing else here can draw one; this borrows Electron's own
// page to do it. The brand file fills its square, and macOS draws an app's icon inside a clear
// margin (824 of 1024), so the picture leaves that margin and sits in the Dock the size of its
// neighbours.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow } from "electron";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SIZE = 1024;
const DRAWN = 824;

// Electron holds "ready" until this file has finished loading, so the work waits for it in a
// function and never with an await out here.
async function draw() {
  const svg = readFileSync(join(ROOT, "docs", "brand", "outpost-app-icon.svg")).toString("base64");
  const edge = (SIZE - DRAWN) / 2;
  const page = `<body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${svg}" style="position:absolute;left:${edge}px;top:${edge}px;width:${DRAWN}px;height:${DRAWN}px">`;
  const win = new BrowserWindow({ show: false, width: SIZE, height: SIZE, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await win.loadURL(`data:text/html;base64,${Buffer.from(page).toString("base64")}`);
  await win.webContents.executeJavaScript("document.images[0].decode()");
  await new Promise((done) => setTimeout(done, 300)); // a frame or two, so what's captured is the drawn page
  const shot = await win.webContents.capturePage();
  const { width, height } = shot.getSize();
  if (width !== SIZE || height !== SIZE) throw new Error(`the picture came out ${width}×${height}, not ${SIZE} square`);
  writeFileSync(join(ROOT, "desktop", "icon.png"), shot.toPNG());
  console.log("desktop/icon.png written");
}

app.dock?.hide();
void app.whenReady().then(draw).catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => app.quit());
