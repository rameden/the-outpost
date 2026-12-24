// The app as it starts: the real main.ts, built as the app's is, run under plain Node on a stand-in
// for Electron (electron.fixtures.ts) in a throwaway checkout and data folder, against a stand-in
// chart on a port of the test's own. What it holds main.ts to is whose storage a window is given,
// which chart it asks to be its own (keeping.ts), and how it starts and stops one: the rules are tested beside them
// (sessions.ts, remote.ts, keeping.ts, node.ts), and this is that they're gone by.

import assert from "node:assert/strict";
import { fork, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { startHub } from "../scripts/launch.ts";
import type { Ask, Seen } from "./electron.fixtures.ts";
import { proofChecker, seal } from "../src/utils/keyedask.ts";
import { ASK_TRIES, KEEP_PATH, keepChart, keepingFor, keepRefusal } from "./keeping.ts";
import { CHART_PROOF } from "./quitting.ts";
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
// The chart is run by your own Node with tsx's loader in it (node.ts), never by tsx's launcher: the
// loader here only says it was there, and the launcher only that it was used. The chart notes in the
// app's data folder what it was started with, that it was told to stop and that it finished, which
// takes it as long as the test says. (It goes when the app that started it does, as it reads the end
// of its input, unless it's stopping already: the test ends each app outright.)
writeFileSync(join(checkout, "package.json"), `{ "type": "module" }`);
mkdirSync(join(checkout, "node_modules", "tsx"));
writeFileSync(join(checkout, "node_modules", "tsx", "package.json"), `{ "name": "tsx", "exports": "./loader.mjs" }`);
writeFileSync(join(checkout, "node_modules", "tsx", "loader.mjs"), "globalThis.loaded = true;\n");
mkdirSync(join(checkout, "node_modules", ".bin"));
writeFileSync(join(checkout, "node_modules", ".bin", "tsx"), `#!/bin/sh\necho "The chart was started through tsx's launcher." >&2\nexit 1\n`);
chmodSync(join(checkout, "node_modules", ".bin", "tsx"), 0o755);
mkdirSync(join(checkout, "scripts"));
writeFileSync(join(checkout, "scripts", "launch.ts"), `
import { appendFileSync } from "node:fs";
const note = (what) => appendFileSync(process.env.FAKE_USER_DATA + "/chart.jsonl", JSON.stringify(what) + "\\n");
let stopping = false;
process.on("SIGTERM", () => {
  note("told");
  if (stopping) return;
  stopping = true;
  setTimeout(() => { note("finished"); process.exit(0); }, Number(process.env.FAKE_CHART_STOPS_IN ?? 0));
});
process.stdout.on("error", () => {});
note({ pid: process.pid, parent: process.ppid, loaded: globalThis.loaded === true, args: process.argv.slice(2), cwd: process.cwd() });
setTimeout(() => console.log("The star chart is up: http://localhost:" + process.env.HUB_PORT + "/"), 1000);
setInterval(() => {}, 1000);
const gone = () => { if (!stopping) process.exit(0); };
process.stdin.on("end", gone).on("error", gone).resume();
`);

const page = (key: string) => `<!doctype html><meta name="chart-id" content="${chartIdOf(key)}">`;
const OURS = page(KEY), THEIRS = page("b".repeat(48)), UNSAID = "The page isn't built.";
// A port nothing answers on, and that nothing can take between two looks at it.
const NOBODY = 1;

let open: (() => void)[] = [];
afterEach(() => { for (const end of open) end(); open = []; });
after(() => rmSync(made, { recursive: true, force: true }));

// A chart on a port of its own, whose page can be changed for another's, or be away (null). It
// answers everything with its page, so never as a chart does to an ask made with its key. `keeps`
// is how often it was asked to be an app's own (keeping.ts), and `sits` how many of those asks it's
// sitting on, when it's one that doesn't answer them (`slow`).
async function chartWith(first: string | null, slow = false) {
  const chart = { page: first, port: 0, keeps: 0, sits: 0 };
  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === KEEP_PATH) {
      chart.keeps++;
      if (slow) { chart.sits++; res.once("close", () => { chart.sits--; }); return; }
    }
    if (chart.page === null) res.destroy(); else res.end(chart.page);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  chart.port = (server.address() as AddressInfo).port;
  open.push(() => { server.close(); server.closeAllConnections(); });
  return chart;
}

// This checkout's chart as it stops, for as long as the test says: its page answers, and an ask to
// keep it is told it's closing, as the real one says it (sealed), `after` this long. `quiet`: the ask
// is dropped instead, and only the page answers.
async function closingChart(after = 0) {
  const chart = { port: 0, keeps: 0, quiet: false, stop: () => { server.close(); server.closeAllConnections(); } };
  const proven = proofChecker(() => KEY);
  const server = http.createServer((req, res) => {
    if (req.method !== "POST" || req.url !== KEEP_PATH) return void res.end(OURS);
    chart.keeps++;
    if (chart.quiet) return void res.destroy();
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const key = proven(req.headers[CHART_PROOF], { method: "POST", path: KEEP_PATH, host: req.headers.host ?? "", body });
      const no = keepRefusal(keepingFor("app"), { here: true, proven: !!key, closing: true })!;
      setTimeout(() => res.end(JSON.stringify(key ? seal(key, no.status, no) : no)), after);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  chart.port = (server.address() as AddressInfo).port;
  open.push(chart.stop);
  return chart;
}

// The app, started on a data folder with these files in it.
function start(port: number, files: { remote?: object; sessions?: string } = {}, more: Record<string, string> = {}) {
  const data = mkdtempSync(join(made, "data-"));
  if (files.remote) writeFileSync(join(data, "remote.json"), JSON.stringify(files.remote));
  if (files.sessions !== undefined) writeFileSync(join(data, "sessions.json"), files.sessions);
  const child: ChildProcess = fork(join(checkout, "desktop", "dist", "main.cjs"), ["--rebuilt"], {
    env: { ...process.env, HUB_PORT: String(port), FAKE_USER_DATA: data, NODE_OPTIONS: "", ...more }, execArgv: [], stdio: ["ignore", "ignore", "pipe", "ipc"],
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
  const quit = async () => { // resolves once the app has gone
    const gone = new Promise<number | null>((ok) => child.once("exit", ok));
    child.send({ do: "quit" } satisfies Ask);
    return gone;
  };
  const chartSaid = () => (existsSync(join(data, "chart.jsonl")) ? readFileSync(join(data, "chart.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  return { ask, until, quit, chartSaid, pid: child.pid, data, end: () => { child.kill("SIGKILL"); }, kept: () => (existsSync(join(data, "sessions.json")) ? readFileSync(join(data, "sessions.json"), "utf8") : null) };
}
const soon = async (what: string, so: () => boolean, seconds = 10) => {
  for (let n = 0; n < seconds * 20 && !so(); n++) await new Promise((done) => setTimeout(done, 50));
  assert.ok(so(), `Never came: ${what}`);
};
const PAST_A_LOOK = 4_000; // past a look at the port (WATCH_EVERY)
const ANSWER_GIVEN_UP = 3_500; // past the wait for a chart's answer to an ask (ANSWER_WAIT)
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
  await new Promise((done) => setTimeout(done, PAST_A_LOOK));
  assert.equal((await app.ask({ do: "look" })).tunnels, 0);
  assert.equal((await app.ask({ do: "toggle" })).tunnels, 1);
});

// ---------- The chart the app starts, and a quit (node.ts, keeping.ts) ----------

test("the chart the app starts is the app's own child, run by Node with tsx's loader in it and nothing in between", async () => {
  const app = start(NOBODY);
  await app.until("the chart's window", opened);
  const [born] = app.chartSaid();
  assert.deepEqual(born, { pid: born.pid, parent: app.pid, loaded: true, args: ["--no-open", "--in-app"], cwd: realpathSync(checkout) });
});

test("a quit waits for the chart the app started, which finishes stopping", async () => {
  const app = start(NOBODY, {}, { FAKE_CHART_STOPS_IN: "400" });
  await app.until("the chart's window", opened);
  assert.equal(await app.quit(), 0);
  assert.deepEqual(app.chartSaid().slice(1), ["told", "finished"]);
});

test("a chart that takes longer than the app waits isn't killed: the app goes, and the chart finishes by itself", async () => {
  const app = start(NOBODY, {}, { FAKE_CHART_STOPS_IN: "3000" });
  await app.until("the chart's window", opened);
  assert.equal(await app.quit(), 0);
  assert.deepEqual(app.chartSaid().slice(1), ["told"], "the app went first");
  assert.match(readFileSync(join(app.data, "outpost.log"), "utf8"), /left to finish by itself/);
  await soon("the chart finishing", () => app.chartSaid().length > 2);
  assert.deepEqual(app.chartSaid().slice(1), ["told", "finished"]);
});

// ---------- Taking a chart over (keeping.ts) ----------

test("while a chart found up is asked to be the app's, opening the app again opens no window; once the ask is over there's one, in its own session", async () => {
  const chart = await chartWith(OURS, true);
  const app = start(chart.port, { sessions: keeperText("afar:op-nuc") });
  await soon("the ask", () => chart.sits === 1);
  assert.deepEqual((await app.ask({ do: "dock" })).pages, []);
  assert.equal(chart.sits, 1, "the ask was still waiting");
  assert.deepEqual((await app.until("the chart's window", opened)).pages.map((p) => p.session), ["persist:here"]);
  assert.equal(chart.sits, 0, "the window came once the ask had been given up");
});

test("only a chart that may be this checkout's is asked to be the app's, never with remote mode on, and it's asked again at the next look", async () => {
  const ours = await chartWith(OURS), afar = await chartWith(THEIRS), unsaid = await chartWith(UNSAID), other = await chartWith(THEIRS), turned = await chartWith(OURS, true);
  const here = start(ours.port, { sessions: keeperText("here") });
  const far = start(afar.port, { remote: REMOTE, sessions: keeperText("here") });
  const quiet = start(unsaid.port, { remote: REMOTE, sessions: keeperText("here") });
  const held = start(other.port, { sessions: keeperText("here") });
  // Remote mode turned on while the first ask waits, over this machine's own chart: not asked again.
  const switched = start(turned.port, { remote: { ...REMOTE, remote: false }, sessions: keeperText("here") });
  await soon("the first ask", () => turned.sits === 1);
  await switched.ask({ do: "toggle" });
  for (const app of [here, far, quiet, switched]) await app.until("the chart's window", opened);
  await held.until("the waiting window", waits(/Waiting for port/));
  await new Promise((done) => setTimeout(done, PAST_A_LOOK + ANSWER_GIVEN_UP));
  assert.ok(ours.keeps >= 2, `asked as the app opened and again at a look: ${ours.keeps}`);
  assert.deepEqual([afar.keeps, unsaid.keeps, other.keeps, turned.keeps], [0, 0, 0, 1]);
});

test("this machine's chart whose app has gone is the app's before its window opens, and learns it when this app goes too", async () => {
  const dir = mkdtempSync(join(made, "chart-"));
  writeFileSync(join(dir, ".chart-key"), `${KEY}\n`);
  const hub = startHub({ port: 0, root: dir, keyFile: join(dir, ".chart-key"), againFile: join(dir, ".chart-again.json"), log: () => {}, probe: async () => false, keeper: "app", restart: () => {} });
  open.push(() => { void hub.close(); });
  const port = Number(new URL(await hub.listen()).port);
  assert.equal(hub.key(), KEY);
  hub.appWent(); // the app that started it has gone
  const app = start(port, { sessions: keeperText("here") });
  assert.deepEqual((await app.until("the chart's window", opened)).pages.map((p) => p.session), ["default"]);
  assert.deepEqual(hub.keeping(), { keeper: "app", held: true });
  app.end();
  await soon("the chart seeing this app go", () => !hub.keeping().held);
});

test("a chart still stopping its outposts from before isn't opened: the app waits for it to go, and starts its own", async () => {
  const dir = mkdtempSync(join(made, "chart-"));
  writeFileSync(join(dir, ".chart-key"), `${KEY}\n`);
  const slow = `process.on("SIGTERM", () => setTimeout(() => process.exit(0), 4000)); console.log("Sign in: http://localhost:4999/#k=0123abcd"); setTimeout(() => process.exit(1), 30_000);`;
  const hub = startHub({
    port: 0, root: dir, keyFile: join(dir, ".chart-key"), againFile: join(dir, ".chart-again.json"), log: () => {}, probe: async () => false, keeper: "app", restart: () => {},
    spawnIt: (_o, _mode, stdio) => spawn(process.execPath, ["-e", slow], { stdio }),
  });
  let gone: Promise<void> | null = null;
  open.push(() => { void (gone ?? hub.close()); });
  const port = Number(new URL(await hub.listen()).port);
  mkdirSync(join(dir, "slow", "camp"), { recursive: true });
  await hub.launch({ name: "slow", dir: join(dir, "slow"), port: 47_990 });
  // Taken over by an app that told it to stop and then went without it.
  hub.appWent();
  const before = await keepChart({ port, key: KEY, header: CHART_PROOF, ended: () => {} });
  assert.ok("kept" in before);
  let closed = false;
  gone = hub.close().then(() => { closed = true; });
  before.kept.drop();

  const app = start(port, { sessions: keeperText("here") });
  assert.deepEqual((await app.until("the waiting window", waits(/finish stopping/))).pages, []);
  assert.equal(closed, false, "the chart is still up");
  assert.deepEqual((await app.ask({ do: "dock" })).pages, [], "nor by opening the app again");
  assert.deepEqual(app.chartSaid(), [], "nor is one started beside it");
  const seen = await app.until("the chart's window", opened);
  assert.equal(closed, true);
  assert.deepEqual([seen.pages.map((p) => p.session), seen.waiting], [["default"], []]);
  assert.equal(app.chartSaid()[0].parent, app.pid, "on a chart of the app's own");
});

test("a chart slow to say it's closing gets no window meanwhile, and the one that opens is on the app's own chart", async () => {
  const chart = await closingChart(1_500);
  const app = start(chart.port, { sessions: keeperText("here") });
  await soon("the ask", () => chart.keeps === 1);
  assert.deepEqual((await app.ask({ do: "dock" })).pages, []);
  assert.deepEqual((await app.until("the waiting window", waits(/finish stopping/))).pages, []);
  chart.stop();
  assert.equal((await app.until("the chart's window", opened)).pages.length, 1);
  assert.equal(app.chartSaid()[0].parent, app.pid);
  // What the log says of the old one is that it was closing, never that it was opened.
  const log = readFileSync(join(app.data, "outpost.log"), "utf8");
  assert.match(log, /finish stopping/);
  assert.doesNotMatch(log, /already up/);
  assert.equal(log.match(/Pages are kept in/g)?.length, 1);
});

test("a closing chart that stops answering the ask, with its page still up, is waited out however long it takes", async () => {
  const chart = await closingChart();
  const app = start(chart.port, { sessions: keeperText("here") });
  await app.until("the waiting window", waits(/finish stopping/));
  chart.quiet = true;
  const from = chart.keeps;
  await soon("more asks than it gives up after", () => chart.keeps > from + ASK_TRIES, 30); // (one at each look, a couple of seconds apart)
  const seen = await app.ask({ do: "dock" });
  assert.deepEqual(seen.pages, []);
  assert.ok(waits(/finish stopping/)(seen));
  chart.stop();
  await app.until("the chart's window", opened);
  assert.equal(app.chartSaid()[0].parent, app.pid);
});
