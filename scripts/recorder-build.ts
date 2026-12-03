// Build Outpost Recorder, the browser extension a teammate records a bug report with:
// extension/recorder/ + the report code in src/shared → extension/recorder/dist, the folder Chrome
// loads ("Load unpacked", on chrome://extensions with Developer mode on).
//   npm run recorder:build    build it
//   npm run recorder:pack     build it, and zip it up to hand to someone (extension/recorder/outpost-recorder-<version>.zip)
//
// It isn't a copy of the in-app browser's recorder: it's built from the same files, so a change
// to how a report is made is a change to both. What this puts in extension/recorder/dist:
//   background.js  the service worker, with src/shared's report building in it (capture.ts)
//   popup.html/.css/.js  the popup
//   recorder.js    the page-side recorder: RECORDER_SCRIPT from src/services/browser/locators.service.ts,
//                  as it is, with the function it reports through pointed at the extension
//   inpage.js      what watches the page's own console and requests
//   manifest.json  and its icons, drawn here
// Barnstorm (scripts/extension-build.ts) is the other extension; this borrows its zip writer.

import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { build } from "vite";
import { RECORDER_BINDING, RECORDER_SCRIPT } from "../src/services/browser/locators.service.ts";
import { zip } from "./extension-build.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXT = join(ROOT, "extension", "recorder"), OUT = join(EXT, "dist");

// The page-side recorder as the extension runs it, in its own world of the page. The script is
// the in-app browser's, untouched: all that differs is what its binding is. There it's Chrome's
// own (Runtime.addBinding); here it's a function that hands the message to the service worker,
// and beside it a listener that hands on what inpage.js saw.
export function recorderSource(): string {
  return `// Made by scripts/recorder-build.ts from src/services/browser/locators.service.ts: don't edit.
(() => {
  if (globalThis.__outpostBridge) return;
  globalThis.__outpostBridge = true;
  const send = (m) => { try { chrome.runtime.sendMessage(m).catch(() => {}); } catch (e) { /* the extension was reloaded: this page's recorder is spent */ } };
  globalThis.${RECORDER_BINDING} = (payload) => send({ t: "step", payload });
  document.addEventListener("outpost-capture", (ev) => { const d = ev.detail; if (typeof d === "string" && d.length <= 200000) send({ t: "seen", payload: d }); });
})();
${RECORDER_SCRIPT};
`;
}

// The icon: a record dot on a pale square. A PNG is a few length-tagged chunks, each with a
// checksum: the header, the pixels (deflated, each row led by a zero), and an end.
function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]), out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
export function icon(size: number): Buffer {
  const ground = [0xf3, 0xed, 0xe0], ring = [0x1d, 0x1b, 0x16], dot = [0xc0, 0x39, 0x2b];
  const raw = Buffer.alloc(size * (size * 4 + 1)), mid = size / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x + 0.5 - mid, y + 0.5 - mid) / mid;
    const [r, g, b] = d < 0.5 ? dot : d > 0.7 && d < 0.86 ? ring : ground;
    raw.set([r, g, b, 255], y * (size * 4 + 1) + 1 + x * 4);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log("🔨 Building Outpost Recorder (extension/recorder/ → extension/recorder/dist)…");
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  // Each as one plain script with everything in it. (The redaction looks at the environment for
  // secrets it knows by value: in a browser there is none.)
  for (const name of ["background", "popup"]) {
    await build({
      configFile: false, root: EXT, logLevel: "warn",
      define: { "process.env": "({})" },
      build: { outDir: OUT, emptyOutDir: false, lib: { entry: join(EXT, "src", `${name}.ts`), formats: ["iife"], name: `OutpostRecorder_${name}`, fileName: () => `${name}.js` }, minify: false },
    });
  }
  writeFileSync(join(OUT, "recorder.js"), recorderSource());
  for (const f of ["inpage.js", "popup.html", "popup.css"]) copyFileSync(join(EXT, "src", f), join(OUT, f));
  copyFileSync(join(EXT, "manifest.json"), join(OUT, "manifest.json"));
  for (const size of [16, 32, 48, 128]) writeFileSync(join(OUT, `icon-${size}.png`), icon(size));
  console.log("   Done. In Chrome: chrome://extensions → Developer mode → Load unpacked → extension/recorder/dist");

  if (process.argv.includes("--zip")) {
    const { version } = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8")) as { version: string };
    const files = [
      { name: "outpost-recorder/HOW-TO-INSTALL.txt", data: readFileSync(join(EXT, "HOW-TO-INSTALL.txt")) },
      ...readdirSync(OUT).sort().map((name) => ({ name: `outpost-recorder/${name}`, data: readFileSync(join(OUT, name)) })),
    ];
    writeFileSync(join(EXT, `outpost-recorder-${version}.zip`), zip(files));
    console.log(`📦 Packed: extension/recorder/outpost-recorder-${version}.zip (${files.length} files). Send that; the instructions are inside it.`);
  }
}
