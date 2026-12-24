// The app as it starts: the real main.ts, built as the app's is, run under plain Node on a stand-in
// for Electron (electron.fixtures.ts) in a throwaway checkout and data folder, against a stand-in
// chart on a port of the test's own. What it holds main.ts to is whose storage a window is given:
// the rules are tested beside them (sessions.ts, remote.ts), and this is that they're gone by.

import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { Ask, Seen } from "./electron.fixtures.ts";
import { chartIdOf, keeperText, ownPartition } from "./sessions.ts";

const HERE_DIR = dirname(fileURLToPath(import.meta.url));
const made = mkdtempSync(join(tmpdir(), "outpost-shell-"));
const KEY = "a".repeat(48); // as a chart makes them (quitting.ts chartKeyIn)
const AFAR = ownPartition("afar:op-nuc");
const REMOTE = { remote: true, machine: "OP-NUC" };

// The checkout: main.ts where the app runs it from, the stand-in where it looks for Electron, a
// chart's key, and a chart that says it's up a moment after it's started.
const checkout = join(made, "checkout");
await build({
  absWorkingDir: resolve(HERE_DIR, ".."), bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron"], logLevel: "warning",
  entryPoints: { "desktop/dist/main": join(HERE_DIR, "main.ts"), "node_modules/electron/index": join(HERE_DIR, "electron.fixtures.ts") },
  outdir: checkout, outExtension: { ".js": ".cjs" },
});
writeFileSync(join(checkout, "node_modules", "electron", "package.json"), `{ "main": "index.cjs" }`);
mkdirSync(join(checkout, "camp"));
writeFileSync(join(checkout, "camp", ".chart-key"), `${KEY}\n`);
mkdirSync(join(checkout, "node_modules", ".bin"));
const tsx = join(checkout, "node_modules", ".bin", "tsx");
writeFileSync(tsx, `#!${process.execPath}\nsetTimeout(() => console.log("The star chart is up: http://localhost:" + process.env.HUB_PORT + "/"), 1000);\nsetInterval(() => {}, 1000);\n`);
chmodSync(tsx, 0o755);

const page = (key: string) => `<!doctype html><meta name="chart-id" content="${chartIdOf(key)}">`;
const OURS = page(KEY), THEIRS = page("b".repeat(48)), UNSAID = "The page isn't built.";
// A port nothing answers on, and that nothing can take between two looks at it.
const NOBODY = 1;

let open: (() => void)[] = [];
afterEach(() => { for (const end of open) end(); open = []; });
after(() => rmSync(made, { recursive: true, force: true }));

// A chart on a port of its own, whose page can be changed for another's, or be away (null).
async function chartWith(first: string | null) {
  const chart = { page: first, port: 0 };
  const server = http.createServer((_req, res) => { if (chart.page === null) res.destroy(); else res.end(chart.page); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  chart.port = (server.address() as AddressInfo).port;
  open.push(() => { server.close(); server.closeAllConnections(); });
  return chart;
}

// The app, started on a data folder with these files in it.
function start(port: number, files: { remote?: object; sessions?: string } = {}) {
  const data = mkdtempSync(join(made, "data-"));
  if (files.remote) writeFileSync(join(data, "remote.json"), JSON.stringify(files.remote));
  if (files.sessions !== undefined) writeFileSync(join(data, "sessions.json"), files.sessions);
  const child: ChildProcess = fork(join(checkout, "desktop", "dist", "main.cjs"), ["--rebuilt"], {
    env: { ...process.env, HUB_PORT: String(port), FAKE_USER_DATA: data, NODE_OPTIONS: "" }, execArgv: [], stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let errors = "";
  child.stderr?.on("data", (d) => { errors += d; });
  open.push(() => { child.kill("SIGKILL"); });
  const ask = (what: Ask) => new Promise<Seen>((ok, no) => {
    const died = () => no(new Error(`The app ended.\n${errors}`));
    if (child.exitCode !== null) return died();
    child.once("exit", died);
    child.once("message", (said) => { child.off("exit", died); ok(said as Seen); });
    child.send(what);
  });
  // Looked at until it's so: what it waits for is the app's own start, its looks at the port and its short waits.
  const until = async (what: string, so: (seen: Seen) => boolean): Promise<Seen> => {
    for (let n = 0; n < 200; n++) {
      const seen = await ask({ do: "look" });
      if (so(seen)) return seen;
      await new Promise((done) => setTimeout(done, 50));
    }
    throw new Error(`Never came: ${what}\n${errors}`);
  };
  return { ask, until, data, kept: () => (existsSync(join(data, "sessions.json")) ? readFileSync(join(data, "sessions.json"), "utf8") : null) };
}
const opened = (seen: Seen) => seen.pages.length > 0;
const waits = (line: RegExp) => (seen: Seen) => seen.waiting.some((w) => line.test(w));

test("another machine's chart, and an outpost's window from it, open in a session of that machine's own, with the pages' permission rules on it", async () => {
  const chart = await chartWith(THEIRS);
  const app = start(chart.port, { remote: REMOTE, sessions: keeperText("here") });
  const { pages } = await app.until("the chart's window", opened);
  assert.deepEqual(pages.map((p) => p.session), [AFAR]);
  // And an outpost's window, opened from it (to an address nothing goes to: no page is loaded here).
  await app.ask({ do: "go", url: "http://localhost:4999/" });
  const both = await app.until("the outpost's window", (seen) => seen.pages.length === 2);
  assert.deepEqual(both.pages.map((p) => p.session), [AFAR, AFAR]);
  const may = async (url: string, mediaTypes: string[]) => (await app.ask({ do: "may", partition: AFAR, permission: "media", url, mediaTypes })).may;
  assert.equal(await may("http://localhost:4747/", ["audio"]), true);
  assert.equal(await may("http://localhost:4747/", ["video"]), false);
  assert.equal(await may("https://example.com/", ["audio"]), false);
});

test("the side that's open the first time keeps the default session, and that's written down", async () => {
  const chart = await chartWith(OURS);
  const app = start(chart.port);
  assert.deepEqual((await app.until("the chart's window", opened)).pages.map((p) => p.session), ["default"]);
  assert.equal(app.kept(), keeperText("here"));
  // This machine's, once another machine's was open first.
  const other = start(chart.port, { sessions: keeperText("afar:op-nuc") });
  assert.deepEqual((await other.until("the chart's window", opened)).pages.map((p) => p.session), ["persist:here"]);
});

test("a sessions.json that says nothing is left as it is, and nobody is given the default session on its word", async () => {
  const chart = await chartWith(OURS);
  const app = start(chart.port, { sessions: "{" });
  assert.deepEqual((await app.until("the chart's window", opened)).pages.map((p) => p.session), ["persist:here"]);
  assert.equal(app.kept(), "{");
});

test("while the app's own chart starts, opening the app again opens no window; its session is settled by the time one does", async () => {
  const app = start(NOBODY, { sessions: keeperText("afar:op-nuc") });
  await app.until("the window that says it's starting", (seen) => seen.waiting.length > 0);
  assert.deepEqual((await app.ask({ do: "dock" })).pages, []);
  assert.deepEqual((await app.until("the chart's window", opened)).pages.map((p) => p.session), ["persist:here"]);
});

test("in remote mode this checkout's own chart is never opened: the app waits for it to go", async () => {
  const chart = await chartWith(OURS);
  const app = start(chart.port, { remote: { ...REMOTE, tunnel: "op-nuc-pages" }, sessions: keeperText("here") });
  const seen = await app.until("the waiting window", waits(/own star chart to stop/));
  assert.deepEqual(seen.pages, []);
  assert.equal(seen.tunnels, 0); // it could only fail while the port is held
  assert.deepEqual((await app.ask({ do: "dock" })).pages, []);
  chart.page = THEIRS;
  assert.deepEqual((await app.until("the other machine's chart", opened)).pages.map((p) => p.session), [AFAR]);
});

test("with remote mode off another machine's chart is never opened as this one's; turning it on opens it as theirs", async () => {
  const chart = await chartWith(THEIRS);
  const app = start(chart.port, { remote: { ...REMOTE, remote: false }, sessions: keeperText("here") });
  assert.deepEqual((await app.until("the waiting window", waits(/Waiting for port/))).pages, []);
  assert.deepEqual((await app.ask({ do: "toggle" })).boxes, []);
  assert.deepEqual((await app.until("the other machine's chart", opened)).pages.map((p) => p.session), [AFAR]);
});

test("a chart that doesn't say whose it is goes by the setting", async () => {
  const chart = await chartWith(UNSAID);
  const here = start(chart.port, { sessions: keeperText("here") });
  const afar = start(chart.port, { remote: REMOTE, sessions: keeperText("here") });
  assert.deepEqual((await here.until("the chart's window", opened)).pages.map((p) => p.session), ["default"]);
  assert.deepEqual((await afar.until("the chart's window", opened)).pages.map((p) => p.session), [AFAR]);
});

test("remote mode turned on over this machine's own chart, not the app's: the box has Later ready, and the windows stay", async () => {
  const chart = await chartWith(OURS);
  const app = start(chart.port, { remote: { ...REMOTE, remote: false }, sessions: keeperText("here") });
  await app.until("the chart's window", opened);
  const { boxes, pages } = await app.ask({ do: "toggle" });
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].buttons?.[boxes[0].defaultId!], "Later");
  assert.deepEqual(pages.map((p) => p.session), ["default"]);
});

test("remote mode off and on again after the tunnel went meanwhile: the tunnel is started again", async () => {
  const chart = await chartWith(THEIRS);
  const app = start(chart.port, { remote: { ...REMOTE, tunnel: "op-nuc-pages" }, sessions: keeperText("here") });
  await app.until("the chart's window", opened); // through a tunnel started by hand, so with none of the app's
  await app.ask({ do: "toggle" });
  chart.page = null;
  await new Promise((done) => setTimeout(done, 4_000)); // past a look at the port (WATCH_EVERY)
  assert.equal((await app.ask({ do: "look" })).tunnels, 0);
  assert.equal((await app.ask({ do: "toggle" })).tunnels, 1);
});
