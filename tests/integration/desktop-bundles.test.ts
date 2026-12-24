// The desktop's two apps, as built: the shell (desktop/dist/main.cjs) and the Linux box's panel
// (panel.cjs) each load and get as far as waiting for Electron. Their source runs under tsx as ES
// modules, so what only goes wrong in the CommonJS bundle (import.meta.url, which isn't there)
// shows nowhere else before the app is opened. Built in a temp folder, never over desktop/dist,
// and loaded by plain Node with a stand-in for Electron, so it needs no display.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = join(import.meta.dirname, "..", "..");
const top = realpathSync(mkdtempSync(join(tmpdir(), "outpost-desktop-bundles-")));
const out = join(top, "desktop", "dist");
const home = join(top, "home");

// Electron as far as an app's start: anything can be asked of it, the lock is had, and it's never
// ready, so nothing past start-up runs. Reaching whenReady is what's reported.
const STAND_IN = `
const Module = require("node:module");
const any = () => new Proxy(function () {}, {
  get: (_t, k) => k === "then" ? undefined : k === Symbol.toPrimitive ? () => "" : any(),
  apply: () => any(), construct: () => any(),
});
const app = {
  getPath: () => ${JSON.stringify(home)}, getAppPath: () => ${JSON.stringify(top)},
  requestSingleInstanceLock: () => true,
  whenReady: () => { console.log("waiting for Electron"); return new Promise(() => {}); },
};
const electron = { app: new Proxy(app, { get: (t, k) => t[k] ?? any() }) };
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === "electron" ? new Proxy(electron, { get: (t, k) => t[k] ?? any() }) : load.call(this, name, ...rest);
};
`;

let said = "";
before(() => {
  mkdirSync(out, { recursive: true });
  mkdirSync(home);
  writeFileSync(join(top, "package.json"), "{}"); // the checkout, as far as the code looks for one
  writeFileSync(join(top, "electron.cjs"), STAND_IN);
  const built = spawnSync(process.execPath, ["--import", "tsx", join("scripts", "desktop-build.ts"), "--to", out], { cwd: REPO, encoding: "utf8", timeout: 60_000 });
  assert.equal(built.status, 0, built.stderr);
  said = built.stderr;
});
after(() => rmSync(top, { recursive: true, force: true }));

test("no bundle reads an import.meta that CommonJS leaves undefined", () => assert.doesNotMatch(said, /import\.meta/));

for (const [what, file] of [["the shell", "main.cjs"], ["the Linux box's panel", "panel.cjs"]]) {
  test(`${what}, built, loads and gets as far as waiting for Electron`, () => {
    const env = { ...process.env, HOME: home, NODE_OPTIONS: "" };
    const ran = spawnSync(process.execPath, ["--require", join(top, "electron.cjs"), join(out, file)], { cwd: home, env, encoding: "utf8", timeout: 20_000 });
    assert.equal(ran.status, 0, ran.stderr || `ended by ${ran.signal}`);
    assert.match(ran.stdout, /waiting for Electron/);
  });
}
