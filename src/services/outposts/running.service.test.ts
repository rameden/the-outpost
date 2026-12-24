// What `npm run stop` finds to stop (running.service.ts), against throwaway folders and stand-in
// processes on spare ports. Nothing here is signalled: each stand-in ends when its input closes.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { NOTE } from "../../../desktop/checkout.ts";
import { appsAmong, jobsAmong, look, lsofListeners, processesFrom, serversAmong, ssListeners, type Claim, type Place } from "./running.service.ts";

const serversRunning = (hub: number, places: Place[]) => serversAmong(look(), hub, places).found;

const fileIn = (dir: string) => join(dir, "camp", ".server.json");
function outpost(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-running-"));
  mkdirSync(join(dir, "camp"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A folder that is Outpost's code, as far as its package.json says (with a space in its name).
function checkout(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "outpost code-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "theoutpost", type: "module" }));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A port nothing listens on.
async function spare(): Promise<number> {
  const s = createServer().listen(0, "127.0.0.1");
  await once(s, "listening");
  const { port } = s.address() as AddressInfo;
  s.close(); await once(s, "close");
  return port;
}

// A stand-in server: it takes the claim on a folder, listens, or both, then says so and waits.
const STAND_IN = `
  import { createServer } from "node:net";
  import { tryClaim } from ${JSON.stringify(new URL("./claim.service.ts", import.meta.url).href)};
  const [file, port, listens] = process.argv.slice(1);
  if (file) tryClaim(file, { port: Number(port), host: "127.0.0.1" });
  if (listens) await new Promise((up) => createServer().listen(Number(port), "127.0.0.1", up));
  process.stdin.on("end", () => process.exit(0)).resume();
  console.log("ready");
`;
// `at`: the file it's run from, so its command names one as a real server's does; else none (-e).
async function standIn(t: TestContext, o: { file?: string; port: number; listens?: boolean; at?: string }) {
  if (o.at) { mkdirSync(dirname(o.at), { recursive: true }); writeFileSync(o.at, STAND_IN.replace("slice(1)", "slice(2)")); }
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), ...(o.at ? [o.at] : ["--input-type=module", "-e", STAND_IN]), o.file ?? "", String(o.port), o.listens ? "yes" : ""], { stdio: ["pipe", "pipe", "inherit"] });
  const gone = once(child, "exit");
  const end = async () => { child.stdin.end(); await gone; };
  t.after(end);
  const [said] = await Promise.race([once(createInterface({ input: child.stdout }), "line"), gone.then(() => ["it ended"])]);
  assert.equal(said, "ready");
  return { pid: child.pid!, up: () => child.exitCode === null && child.signalCode === null, end };
}

test("the chart and an outpost are found by their ports, and left running", async (t) => {
  const [hub, port] = [await spare(), await spare()];
  const dir = outpost(t);
  const code = checkout(t);
  const chart = await standIn(t, { port: hub, listens: true, at: join(code, "scripts", "launch.ts") });
  const server = await standIn(t, { file: fileIn(dir), port, listens: true });
  assert.deepEqual([...serversRunning(hub, [{ name: "Alpha", dir, port }])], [[chart.pid, `the star chart (:${hub})`], [server.pid, `Alpha (:${port})`]]);
  assert.ok(chart.up() && server.up());
});

test("an outpost that isn't listening yet, or listens on another port than it's set to, is found by its claim", async (t) => {
  const [hub, set, other] = [await spare(), await spare(), await spare()];
  const [a, b] = [outpost(t), outpost(t)];
  const coming = await standIn(t, { file: fileIn(a), port: set });
  const moved = await standIn(t, { file: fileIn(b), port: other, listens: true });
  const found = serversRunning(hub, [{ name: "Alpha", dir: a, port: set }, { name: "Beta", dir: b, port: set }]);
  assert.deepEqual([...found], [[coming.pid, `Alpha (:${set})`], [moved.pid, `Beta (:${other})`]]);
  assert.ok(coming.up() && moved.up());
});

test("a claim that can't be trusted finds nothing: its process gone, its start another's, or no start at all", async (t) => {
  const [hub, port] = [await spare(), await spare()];
  const dir = outpost(t);
  const look = () => [...serversRunning(hub, [{ name: "Alpha", dir, port }])];
  const server = await standIn(t, { file: fileIn(dir), port });
  const claim = JSON.parse(readFileSync(fileIn(dir), "utf8"));
  assert.deepEqual(look(), [[server.pid, `Alpha (:${port})`]]);
  writeFileSync(fileIn(dir), JSON.stringify({ ...claim, start: "another start" }));
  assert.deepEqual(look(), []);
  writeFileSync(fileIn(dir), JSON.stringify({ ...claim, start: undefined }));
  assert.deepEqual(look(), []);
  await server.end();
  writeFileSync(fileIn(dir), JSON.stringify(claim));
  assert.deepEqual(look(), []);
});

test("another program's node on an outpost's port or the chart's is left alone, and named", async (t) => {
  const [hub, port] = [await spare(), await spare()];
  const dir = outpost(t);
  const other = await standIn(t, { port, listens: true });
  const { found, left } = serversAmong(look(), hub, [{ name: "Alpha", dir, port }]);
  assert.deepEqual([...found], []);
  assert.deepEqual(left.map((l) => [l.pid, l.port]), [[other.pid, port]]);
  assert.ok(other.up());
});

// ---- The deciding alone, on made-up listings

const OURS = "/Users/me/My Code/outpost";
const madeUp = (commands: Record<number, string>, o: { ports?: Record<number, number[]> | null; claims?: Record<string, Claim>; cwds?: Record<number, string> } = {}) => ({
  processes: new Map(Object.entries(commands).map(([pid, command]) => [Number(pid), command])),
  listeners: o.ports === null ? null : new Map(Object.entries(o.ports ?? {}).map(([port, pids]) => [Number(port), pids])),
  claimOf: (p: Place) => o.claims?.[p.name] ?? null,
  cwdOf: (pid: number) => o.cwds?.[pid] ?? null,
  isCheckout: (dir: string) => dir === OURS || dir === "/home/me/.branches/one",
  isOurApp: (bundle: string) => bundle === "/Applications/Outpost.app",
});
const ALPHA: Place = { name: "Alpha", dir: "/o/alpha", port: 4747 };
const NODE = "/usr/local/bin/node --import file:///x/env.mjs --import file:///x/tsx/loader.mjs";

test("a server is Outpost's by the entry point its command names, in a checkout of Outpost's", () => {
  const ours = {
    "from src": `${NODE} ${OURS}/src/server.ts`,
    "the production build": `node --import file:///x/env.mjs ${OURS}/dist/server.js`,
    "a branch's worktree": `${NODE} /home/me/.branches/one/src/server.ts --flag`,
  };
  for (const [what, command] of Object.entries(ours)) assert.deepEqual([...serversAmong(madeUp({ 7: command }, { ports: { 4747: [7] } }), 4700, [ALPHA]).found], [[7, "Alpha (:4747)"]], what);
  const others = {
    "another project's server": `${NODE} /Users/me/shop/src/server.ts`,
    "a file with a longer name": `${NODE} ${OURS}/src/server.ts.bak`,
    "a relative path in another folder": "node src/server.ts",
    "not node": `python3 ${OURS}/src/server.ts`,
    "no command to be seen": "",
  };
  for (const [what, command] of Object.entries(others)) {
    const { found, left } = serversAmong(madeUp({ 7: command }, { ports: { 4747: [7] }, cwds: { 7: "/Users/me/shop" } }), 4700, [ALPHA]);
    assert.equal(found.size, 0, what);
    assert.deepEqual(left, [{ pid: 7, port: 4747, command }], what);
  }
});

test("an entry point only handed to another program isn't what's running: it's left, and named", () => {
  const server = `${OURS}/src/server.ts`;
  const others = [
    `node /Users/me/tools/proxy.js --upstream-src ${server}`,
    "node /tmp/x.js src/server.ts",
    `${NODE} /Users/me/tools/proxy.js ${server}`,
    `/usr/local/bin/node --require /x/pre tools/proxy.js ${server}`,
    `/usr/local/bin/node --require ${server}`,
    `/usr/local/bin/node --env-file ${server} /Users/me/tools/proxy.js`,
    `/usr/local/bin/node -e setInterval(f) ${server}`,
    `/usr/local/bin/node --eval=f() ${server}`,
    `/usr/local/bin/node --some-new-option ${server}`,
    `/usr/local/bin/node ${OURS}/node_modules/.bin/tsx /tmp/x.js src/server.ts`,
    `/usr/local/bin/node /tmp/x.js ${OURS}/node_modules/.bin/tsx src/server.ts`,
    "/usr/local/bin/node /tmp/x.js tools/node_modules/.bin/tsx src/server.ts",
    `tsx /tmp/x.ts ${server}`,
    "npx nodemon src/server.ts",
    `/usr/bin/python3 /x/node ${server}`,
    `/usr/bin/watcher --run /x/node ${server}`,
  ];
  for (const command of others) {
    const { found, left } = serversAmong(madeUp({ 7: command }, { ports: { 4747: [7] }, cwds: { 7: OURS } }), 4700, [ALPHA]);
    assert.equal(found.size, 0, command);
    assert.deepEqual(left, [{ pid: 7, port: 4747, command }], command);
  }
});

test("a server is found in every form the launchers and npm's scripts start it", () => {
  const own = `--require ${OURS}/node_modules/tsx/dist/preflight.cjs --import file:///Users/me/My%20Code/outpost/node_modules/tsx/dist/loader.mjs`;
  const fnm = "/Users/me/Library/Application Support/fnm/node-versions/v24.1.0/installation/bin/node";
  const ours = {
    "npm start, and its job": `/opt/homebrew/bin/node ${own} scripts/launch.ts --no-open`,
    "the desktop app's chart": `${fnm} ${own} scripts/launch.ts --no-open --in-app --dev`,
    "the desktop app's chart, on Node itself": `node --import file:///Users/me/My%20Code/outpost/node_modules/tsx/dist/loader.mjs scripts/launch.ts --no-open --in-app`,
    "npm run ui": `/usr/local/bin/node ${own} --import ./scripts/env.mjs scripts/ui-dev.ts`,
    "ui-dev's own server": `/usr/local/bin/node --import file:///x/tsx/dist/loader.mjs ${OURS}/src/server.ts`,
    "npm run ui:serve": `/usr/local/bin/node ${own} --import ./scripts/env.mjs src/server.ts`,
    "an outpost from src": `${fnm} --import file:///x/env.mjs --import file:///x/tsx/dist/loader.mjs ${OURS}/src/server.ts`,
    "an outpost in dev": `${NODE} ${OURS}/scripts/ui-dev.ts`,
    "an outpost's production build": `${fnm} --import file:///x/env.mjs ${OURS}/dist/server.js`,
    "node with tsx by name": "node --import tsx scripts/launch.ts",
    "node with tsx by name, and a .env": "node --import tsx --import ./scripts/env.mjs src/server.ts",
    "with other options": `node --env-file=.env --env-file .env.local -r ./a.cjs --loader=x --no-warnings --inspect=9229 --max-old-space-size=4096 ./src/server.ts`,
    "tsx": "tsx --import ./scripts/env.mjs src/server.ts",
    "npx tsx": "npx tsx scripts/launch.ts",
    "tsx's own command": `/usr/local/bin/node ${OURS}/node_modules/.bin/tsx --import ./scripts/env.mjs src/server.ts`,
    "tsx's own command, by its file": `node ${OURS}/node_modules/tsx/dist/cli.mjs scripts/launch.ts`,
  };
  for (const [what, command] of Object.entries(ours)) {
    const { found, left } = serversAmong(madeUp({ 7: command }, { ports: { 4747: [7] }, cwds: { 7: OURS } }), 4700, [ALPHA]);
    assert.deepEqual([[...found.keys()], left], [[7], []], `${what}: ${command}`);
  }
});

test("npm start's chart, named by a relative path, is known by the folder it runs in", () => {
  const command = "/usr/local/bin/node --require /x/tsx/preflight.cjs scripts/launch.ts --no-open";
  const at = (cwd?: string) => serversAmong(madeUp({ 9: command }, { ports: { 4700: [9] }, cwds: cwd ? { 9: cwd } : {} }), 4700, []);
  assert.deepEqual([...at(OURS).found], [[9, "the star chart (:4700)"]]);
  assert.equal(at("/Users/me/shop").found.size, 0);
  assert.equal(at().found.size, 0, "a folder that can't be read shows nothing");
  assert.equal(at().left.length, 1);
});

test("a claim is enough, even where ports can't be looked at, and its holder isn't also left", () => {
  const claims = { Alpha: { pid: 5, port: 4800 } };
  assert.deepEqual([...serversAmong(madeUp({ 5: "node -e x" }, { ports: null, claims }), 4700, [ALPHA]).found], [[5, "Alpha (:4800)"]]);
  const both = serversAmong(madeUp({ 5: "node -e x" }, { ports: { 4747: [5] }, claims }), 4700, [ALPHA]);
  assert.deepEqual([[...both.found.keys()], both.left], [[5], []]);
});

test("the desktop app is found however it was opened, and not its helpers, the panel or another app", () => {
  const main = `${OURS}/desktop/dist/main.cjs`;
  const ours = [
    "/Applications/Outpost.app/Contents/MacOS/Outpost",
    "/Applications/Outpost.app/Contents/MacOS/Outpost --restarted",
    `${OURS}/desktop/dist/mac.noindex/Outpost.app/Contents/MacOS/Electron ${main} --dev`,
    `${OURS}/node_modules/electron/dist/electron ${main}`,
    `${OURS}/node_modules/electron/dist/electron --no-sandbox ${main} --restarted`,
  ];
  const others = [
    "/Applications/Outpost.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper --type=renderer",
    `${OURS}/node_modules/electron/dist/electron --type=zygote ${main}`,
    `${OURS}/node_modules/electron/dist/electron ${OURS}/desktop/dist/panel.cjs`,
    "/Applications/Travel.app/Contents/MacOS/Outpost",
    "/x/electron /Users/me/shop/desktop/dist/main.cjs",
    `vim ${main}`,
    `node ${OURS}/node_modules/electron/cli.js ${main}`,
    `/x/electron /Users/me/tools/other.js ${main}`,
    `/x/electron --require ${main}`,
  ];
  for (const command of ours) assert.deepEqual(appsAmong(madeUp({ 3: command })), [3], command);
  for (const command of others) assert.deepEqual(appsAmong(madeUp({ 3: command })), [], command);
});

test("the jobs that start something again are found by the names they're installed under", () => {
  const launchd = "PID\tStatus\tLabel\n412\t0\tapp.outpostmae.chart\n-\t0\tapp.outpostmae.watch\n-\t0\tapp.outpostmae.home.watch\n77\t0\tapp.outpostmae.home.camp\n-\t0\tcom.apple.outpost\n";
  assert.deepEqual(jobsAmong("launchd", launchd), [{ job: "app.outpostmae.chart", keeps: "the star chart" }, { job: "app.outpostmae.home.camp", keeps: "its outpost" }]);
  const systemd = "  app.outpostmae.chart.service loaded active running Outpost: app.outpostmae.chart\n  outpost-panel.service loaded active running Outpost panel\n  app.outpostmae.camp.service loaded activating auto-restart Outpost\n";
  assert.deepEqual(jobsAmong("systemd", systemd), [{ job: "app.outpostmae.chart.service", keeps: "the star chart" }, { job: "app.outpostmae.camp.service", keeps: "its outpost" }]);
  assert.deepEqual(jobsAmong("launchd", ""), []);
});

test("who listens on a port is read from lsof, and from ss where there's no lsof", () => {
  assert.deepEqual([...lsofListeners("p12\nf20\nn127.0.0.1:4747\nf21\nn[::1]:4747\np13\nf9\nn*:4700\n")], [[4747, [12]], [4700, [13]]]);
  const ss = `LISTEN 0 511 127.0.0.1:4747 0.0.0.0:* users:(("node",pid=12,fd=20))\nLISTEN 0 511 [::]:4700 [::]:* users:(("node",pid=13,fd=9),("node",pid=14,fd=9))\nLISTEN 0 128 0.0.0.0:22 0.0.0.0:*\n`;
  assert.deepEqual([...ssListeners(ss)], [[4747, [12]], [4700, [13, 14]]]);
  assert.deepEqual([...processesFrom("    1 /sbin/launchd\n  412 node a b \n\n")], [[1, "/sbin/launchd"], [412, "node a b"]]);
});

test("a bundle is Outpost.app when it holds the note of its checkout that the build writes", (t) => {
  const bundle = join(checkout(t), "Outpost.app");
  const inside = join(bundle, "Contents", "Resources", "app");
  mkdirSync(inside, { recursive: true });
  assert.equal(look().isOurApp(bundle), false);
  writeFileSync(join(inside, NOTE), "{}");
  assert.equal(look().isOurApp(bundle), true);
});
