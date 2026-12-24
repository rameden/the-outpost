// What the star chart starts (scripts/launch.ts): one server for an outpost however many ask for it,
// nothing left half started when the chart closes, and the list of what to start again kept until
// each is up or was stopped. The outposts are stand-ins (a process that says it's up, fails, or never
// gets there), and each race is held at the point it turns on rather than left to timing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHub } from "../../scripts/launch.ts";

type HubOptions = NonNullable<Parameters<typeof startHub>[0]>;
type Spawn = NonNullable<HubOptions["spawnIt"]>;
type Prepare = NonNullable<HubOptions["prepare"]>;
type How = "up" | "fails" | "stuck" | "deaf" | "missing" | "restarts";

const LINK = "http://localhost:4999/#k=0123abcd";
const SCRIPT = {
  up: `console.log("Sign in: ${LINK}"); setInterval(() => {}, 1000)`,
  fails: `console.error("no such package"); process.exit(1)`,
  stuck: "setInterval(() => {}, 1000)",
  deaf: `process.on("SIGTERM", () => {}); console.log("Sign in: ${LINK}"); setInterval(() => {}, 1000)`, // ends only when it's killed
  missing: "",
  restarts: `console.log("Sign in: ${LINK}"); process.stdin.once("data", () => process.exit(75))`, // ends itself to be started again, once told
};

const held = () => { let open = () => {}; const gate = new Promise<void>((done) => { open = done; }); return { gate, open }; };
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done)); };
const until = async (is: () => boolean) => { while (!is()) await new Promise((done) => setTimeout(done, 5)); };
const alive = (c: ChildProcess) => c.pid !== undefined && c.exitCode === null && c.signalCode === null;

// A chart in a folder of its own with these outposts on it, and what it has started so far.
function world(names: string[]) {
  const home = mkdtempSync(join(tmpdir(), "outpost-chart-launch-"));
  const root = join(home, "chart"), outposts = join(home, "outposts");
  mkdirSync(join(root, "camp"), { recursive: true });
  names.forEach((name, i) => {
    mkdirSync(join(outposts, name, "camp"), { recursive: true });
    writeFileSync(join(outposts, name, "camp", "outpost.json"), JSON.stringify({ name, port: 47_900 + i }));
  });
  process.env.OUTPOSTS_DIR = outposts;
  const againFile = join(root, "camp", ".chart-again.json");
  const kids: Array<{ name: string; child: ChildProcess; code: string; back?: string }> = [];
  const how = new Map<string, How>();
  let told: (() => void) | null = null;
  const spawnIt: Spawn = (o, _mode, stdio, more, code) => {
    const what = how.get(o.name) ?? "up";
    const child = spawn(process.execPath, ["-e", SCRIPT[what]], { stdio, ...(what === "missing" ? { cwd: join(home, "gone") } : {}) });
    kids.push({ name: o.name, child, code: code ?? "", back: more?.CAMP_COMES_BACK });
    told?.();
    return child;
  };
  const chart = (more: HubOptions = {}) => startHub({ port: 0, root, log: () => {}, lan: {}, againFile, spawnIt, probe: async () => false, ...more });
  const place = (name: string) => ({ name, dir: join(outposts, name), port: 47_900 + names.indexOf(name) }) as Parameters<ReturnType<typeof startHub>["launch"]>[0];
  const note = () => (existsSync(againFile) ? (JSON.parse(readFileSync(againFile, "utf8")) as { ids: string[] }).ids.sort() : null);
  const setNote = (ids: string[]) => writeFileSync(againFile, JSON.stringify({ ids }));
  const spawned = () => (kids.length ? Promise.resolve() : new Promise<void>((done) => { told = done; }));
  return { root, chart, place, how, kids, note, setNote, spawned, running: () => kids.filter((k) => alive(k.child)).map((k) => k.name) };
}
const ask = async (hub: ReturnType<typeof startHub>, url: string, path: string, body: object) => {
  const r = await fetch(`${url}${path}`, { method: "POST", headers: { "x-hub-token": hub.key(), "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as { error?: string; unfinished?: boolean; outposts?: Array<{ id: string; listed: boolean; starting: boolean }> } };
};

test("an outpost asked for twice at once is started once, and both are taken into it", async () => {
  const w = world(["twice"]);
  const { gate, open } = held();
  let looks = 0;
  const hub = w.chart({ probe: async () => { looks++; await gate; return false; } });
  const both = [hub.launch(w.place("twice")), hub.launch(w.place("twice"))];
  await flush(); // both have gone as far as they can before the port's answer
  assert.equal(looks, 1, "only one of them gets to look at the port");
  open();
  const links = await Promise.all(both);
  assert.equal(w.kids.length, 1);
  assert.deepEqual(links.map((l) => l.startsWith("http://localhost:4999/")), [true, true]);
  await hub.close();
  assert.deepEqual(w.running(), []);
});

test("asked for on two sets of code at once, the second replaces the first: never both", async () => {
  const w = world(["both"]);
  const repo = (...args: string[]) => execFileSync("git", ["-C", w.root, "-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { stdio: "ignore" });
  repo("init", "-b", "main"); repo("commit", "--allow-empty", "-m", "One"); repo("branch", "feature");
  let before: string[] = [];
  const prepare = (async () => { before = w.running(); return { branch: "main", dir: w.root, commit: "abc", subject: "One" }; }) as unknown as Prepare;
  const hub = w.chart({ prepare });
  await Promise.all([hub.launch(w.place("both"), null), hub.launch(w.place("both"), "main")]);
  assert.equal(w.kids.length, 2);
  assert.deepEqual(before, [], "the first had ended before the second was got ready");
  assert.deepEqual(w.running(), ["both"]);
  await hub.close();
});

test("what a branch's install and build print comes into the chart's log under the outpost's name", async () => {
  const w = world(["shown"]);
  const logged: string[] = [];
  // (The real one hands `show` to npm ci and the build scripts: scripts/branches.ts.)
  const prepare = (async (_want: string, _mode: string, say: (s: string) => void, { show }: { show?: (line: string) => void }) => {
    say("Building main's page (when it's changed)…");
    show?.("vite v7 building for production...");
    return { branch: "main", dir: w.root, commit: "abc", subject: "One" };
  }) as unknown as Prepare;
  const hub = w.chart({ prepare, log: (s) => logged.push(s) });
  await hub.launch(w.place("shown"), "main");
  assert.ok(logged.includes("[shown] Building main's page (when it's changed)…"), logged.join("\n"));
  assert.ok(logged.includes("[shown] vite v7 building for production..."), logged.join("\n"));
  await hub.close();
});

test("a start that lost to one made elsewhere at the same moment goes into that one", async () => {
  const w = world(["lost"]);
  w.how.set("lost", "fails"); // what a server does when another has claimed the outpost
  const hub = w.chart({ probe: async () => w.kids.length > 0 });
  assert.match(await hub.launch(w.place("lost")), /^http:\/\/localhost:47900\/$/);
  await hub.close();
});

test("an outpost that can't be started at all says so, and can be asked for again", async () => {
  const w = world(["gone"]);
  w.how.set("gone", "missing");
  const hub = w.chart();
  await assert.rejects(hub.launch(w.place("gone")), /didn't start/);
  w.how.set("gone", "up");
  assert.equal(await hub.launch(w.place("gone")), LINK);
  await hub.close();
});

test("closing the chart ends an outpost that was still starting", async () => {
  const w = world(["slow"]);
  w.how.set("slow", "stuck");
  const hub = w.chart();
  const launch = assert.rejects(hub.launch(w.place("slow")), /star chart is closing/);
  await w.spawned();
  await hub.close();
  await launch;
  assert.deepEqual(w.running(), []);
  await assert.rejects(hub.launch(w.place("slow")), /star chart is closing/);
  assert.equal(w.kids.length, 1);
});

test("closing the chart before a launch has got as far as starting anything means nothing starts", async () => {
  const w = world(["early"]);
  const { gate, open } = held();
  const hub = w.chart({ probe: async () => { await gate; return false; } });
  const launch = assert.rejects(hub.launch(w.place("early")), /star chart is closing/);
  await flush();
  const closed = hub.close();
  open();
  await closed;
  await launch;
  assert.equal(w.kids.length, 0);
});

test("closing the chart ends a branch being got ready, and it isn't started after", async () => {
  const w = world(["branchy"]);
  execFileSync("git", ["-C", w.root, "init", "--quiet", "-b", "main"]);
  const begun = held();
  const prepare = ((_want: string, _mode: string, _say: unknown, { signal }: { signal: AbortSignal }) => new Promise((_ok, no) => {
    signal.addEventListener("abort", () => no(new Error("stopped")));
    begun.open();
  })) as unknown as Prepare;
  const hub = w.chart({ prepare });
  const launch = assert.rejects(hub.launch(w.place("branchy"), "feature"), /star chart is closing/);
  await begun.gate;
  await hub.close();
  await launch;
  assert.equal(w.kids.length, 0);
});

test("an outpost stopped from the page while it's starting doesn't come up, and isn't listed", async () => {
  const w = world(["halted"]);
  w.how.set("halted", "stuck");
  w.setNote(["halted"]);
  const hub = w.chart({ remember: true });
  const url = await hub.listen();
  const launch = assert.rejects(hub.launch(w.place("halted")), /stopped before it was up/);
  await w.spawned();
  assert.equal((await ask(hub, url, "api/stop", { id: "halted" })).status, 200);
  await launch;
  assert.deepEqual(w.running(), []);
  assert.deepEqual(w.note(), []);
  await hub.close();
});

test("under a job, an outpost that fails to start stays listed until it's up or stopped", async () => {
  const w = world(["alpha", "beta"]);
  w.setNote(["alpha", "beta"]);
  w.how.set("alpha", "fails"); w.how.set("beta", "fails");
  let hub = w.chart({ remember: true });
  assert.deepEqual(await hub.bringBack(), []);
  assert.deepEqual(w.note(), ["alpha", "beta"]);
  await hub.close();

  w.how.set("beta", "up");
  hub = w.chart({ remember: true });
  const url = await hub.listen();
  assert.deepEqual(await hub.bringBack(), ["beta"]);
  assert.deepEqual(w.note(), ["alpha", "beta"]);
  assert.equal((await ask(hub, url, "api/stop", { id: "beta" })).status, 200);
  assert.deepEqual(w.note(), ["alpha"]);
  assert.equal((await ask(hub, url, "api/stop", { id: "alpha" })).status, 200, "one that's only listed can be taken off");
  assert.deepEqual(w.note(), []);
  await hub.close();
});

test("a chart that ends in the middle of bringing outposts back still has them listed", async () => {
  const w = world(["alpha", "beta"]);
  w.setNote(["alpha", "beta"]);
  w.how.set("alpha", "stuck"); w.how.set("beta", "stuck");
  const hub = w.chart();
  const back = hub.bringBack();
  await w.spawned();
  assert.deepEqual(w.note(), ["alpha", "beta"], "and has all along, should it be killed here");
  await hub.close();
  assert.deepEqual(await back, []);
  assert.deepEqual(w.note(), ["alpha", "beta"]);
  assert.deepEqual(w.running(), []);
});

test("a restart lists what's up and what still isn't back, and nothing is started after it's asked for", async () => {
  const w = world(["alpha", "beta"]);
  w.setNote(["alpha", "beta"]);
  w.how.set("beta", "fails");
  const hub = w.chart({ restart: () => {} });
  const url = await hub.listen();
  assert.deepEqual(await hub.bringBack(), ["alpha"]);
  assert.deepEqual(w.note(), ["beta"], "without a job, only those not back yet");
  assert.equal((await ask(hub, url, "api/restart", {})).status, 200);
  assert.deepEqual(w.note(), ["alpha", "beta"]);
  await assert.rejects(hub.launch(w.place("beta")), /star chart is closing/);
  await hub.close();
  assert.deepEqual(w.note(), ["alpha", "beta"]);
});

test("a list that's damaged doesn't stop the chart from starting or listing outposts", async () => {
  const w = world(["alpha"]);
  writeFileSync(join(w.root, "camp", ".chart-again.json"), "{ half");
  const hub = w.chart({ remember: true });
  assert.deepEqual(await hub.bringBack(), []);
  await hub.launch(w.place("alpha"));
  assert.deepEqual(w.note(), ["alpha"]);
  await hub.close();
});

test("the chart doesn't restart onto an update that isn't finished, unless it's told to", async () => {
  const w = world([]);
  execFileSync("git", ["-C", w.root, "init", "--quiet", "-b", "main"]);
  writeFileSync(join(w.root, "camp", ".update-unfinished.json"), JSON.stringify({ from: "abc", electron: "", why: "npm install failed" }));
  let restarted = 0;
  const hub = w.chart({ restart: () => { restarted++; } });
  const url = await hub.listen();
  const no = await ask(hub, url, "api/restart", {});
  assert.equal(no.status, 409);
  assert.equal(no.body.unfinished, true);
  assert.match(no.body.error ?? "", /didn't finish: npm install failed/);
  assert.equal(restarted, 0);
  assert.equal((await ask(hub, url, "api/restart", { anyway: true })).status, 200);
  await hub.close();
});

// Stand-ins for getting a branch ready: each says when it has begun, and ends when it's told to or let go.
function preparing() {
  const goes: Array<{ aborted: () => boolean; finish: () => void }> = [];
  const prepare = ((branch: string, _mode: string, _say: unknown, { signal }: { signal: AbortSignal }) => new Promise((ok, no) => {
    signal.addEventListener("abort", () => no(new Error("stopped")));
    goes.push({ aborted: () => signal.aborted, finish: () => ok({ branch, dir: ".", commit: "abc", subject: "One" }) });
  })) as unknown as Prepare;
  return { goes, prepare };
}
const inGit = (root: string) => execFileSync("git", ["-C", root, "init", "--quiet", "-b", "main"]);

test("stopping an outpost ends the branch being got ready for it, and asked for again it has a go of its own", async () => {
  const w = world(["branchy", "other"]);
  inGit(w.root);
  const { goes, prepare } = preparing();
  const hub = w.chart({ prepare, remember: true });
  const url = await hub.listen();
  const first = assert.rejects(hub.launch(w.place("branchy"), "feature"));
  const other = hub.launch(w.place("other"), "feature");
  await until(() => goes.length === 2);
  const stopped = await ask(hub, url, "api/stop", { id: "branchy" });
  assert.equal(stopped.status, 200);
  const again = hub.launch(w.place("branchy"), "feature");
  await first;
  await until(() => goes.length === 3);
  assert.deepEqual(goes.map((g) => g.aborted()), [true, false, false], "only the one that was stopped");
  goes[1].finish(); goes[2].finish();
  assert.deepEqual(await Promise.all([other, again]), [LINK, LINK]);
  assert.deepEqual(w.note(), ["branchy", "other"]);
  await hub.close();
});

test("stopping an outpost stops every launch asked for until then", async () => {
  const w = world(["branchy"]);
  inGit(w.root);
  const { goes, prepare } = preparing();
  const hub = w.chart({ prepare });
  const url = await hub.listen();
  const both = [assert.rejects(hub.launch(w.place("branchy"), "feature")), assert.rejects(hub.launch(w.place("branchy"), null), /stopped before it was up/)];
  await until(() => goes.length === 1);
  await ask(hub, url, "api/stop", { id: "branchy" });
  await Promise.all(both);
  assert.equal(w.kids.length, 0);
  await hub.close();
});

test("a restart doesn't bring back an outpost that was stopped and hasn't ended yet", async () => {
  const w = world(["deaf", "kept"]);
  w.how.set("deaf", "deaf");
  const hub = w.chart({ remember: true, restart: () => {} });
  const url = await hub.listen();
  await hub.launch(w.place("deaf")); await hub.launch(w.place("kept"));
  assert.deepEqual(w.note(), ["deaf", "kept"]);
  const stop = ask(hub, url, "api/stop", { id: "deaf" });
  await until(() => !w.note()!.includes("deaf"));
  assert.deepEqual(w.running(), ["deaf", "kept"], "still on its way out");
  assert.equal((await ask(hub, url, "api/restart", {})).status, 200);
  assert.deepEqual(w.note(), ["kept"]);
  w.kids[0].child.kill("SIGKILL");
  await stop;
  await hub.close();
  assert.deepEqual(w.note(), ["kept"]);
});

test("the page is told which outposts are listed, and one can be taken off with its folder gone", async () => {
  const w = world(["alpha", "beta"]);
  w.setNote(["alpha", "beta", "away"]);
  w.how.set("alpha", "fails");
  const said: string[] = [];
  const hub = w.chart({ remember: true, log: (s: string) => { said.push(s); } });
  const url = await hub.listen();
  assert.deepEqual(await hub.bringBack(), ["beta"]);
  assert.deepEqual(w.note(), ["alpha", "away", "beta"], "one that isn't there just now is kept for the next time");
  assert.ok(said.some((s) => /Couldn't start away again/.test(s)));
  const { status, body } = await ask(hub, url, "api/stop", { id: "away" });
  assert.equal(status, 200);
  assert.deepEqual(w.note(), ["alpha", "beta"]);
  const listed = () => Object.fromEntries((body.outposts ?? []).filter((o) => w.kids.some((k) => k.name === o.id)).map((o) => [o.id, o.listed]));
  assert.deepEqual(listed(), { alpha: true, beta: true });
  assert.equal((await ask(hub, url, "api/stop", { id: "away" })).status, 409);
  await hub.close();
});

test("with something else on its port, an outpost that's only listed can still be taken off", async () => {
  const w = world(["taken"]);
  w.setNote(["taken"]);
  const hub = w.chart({ remember: true, probe: async () => true });
  const url = await hub.listen();
  assert.equal((await ask(hub, url, "api/stop", { id: "taken" })).status, 200);
  assert.deepEqual(w.note(), []);
  await hub.close();
});

test("no outpost is started on this checkout's code until an update's packages are in, and those listed stay listed", async () => {
  const w = world(["alpha"]);
  inGit(w.root);
  const mark = (more: object) => writeFileSync(join(w.root, "camp", ".update-unfinished.json"), JSON.stringify({ from: "abc", electron: "", why: "npm install failed", ...more }));
  mark({});
  w.setNote(["alpha"]);
  const { goes, prepare } = preparing();
  const hub = w.chart({ remember: true, prepare });
  assert.deepEqual(await hub.bringBack(), []);
  assert.deepEqual(w.note(), ["alpha"]);
  await assert.rejects(hub.launch(w.place("alpha")), /stopped before its packages were in.*Update again/);
  assert.equal(w.kids.length, 0);
  // A branch's packages are its own preparation's business.
  const onBranch = hub.launch(w.place("alpha"), "feature");
  await until(() => goes.length === 1);
  goes[0].finish();
  assert.equal(await onBranch, LINK);
  await assert.rejects(hub.launch(w.place("alpha"), null), /Update again/);
  assert.deepEqual(w.running(), ["alpha"], "and what's up isn't stopped for it");
  mark({ packages: "in" }); // only the desktop build is left
  assert.equal(await hub.launch(w.place("alpha"), null), LINK);
  await hub.close();
});

test("a chart restarted onto an unfinished update all the same starts what it had", async () => {
  const w = world(["alpha"]);
  inGit(w.root);
  writeFileSync(join(w.root, "camp", ".update-unfinished.json"), JSON.stringify({ from: "abc", electron: "", why: "npm install failed" }));
  w.setNote(["alpha"]);
  const first = w.chart({ restart: () => {} });
  const url = await first.listen();
  assert.equal((await ask(first, url, "api/restart", { anyway: true })).status, 200);
  await first.close();
  const next = w.chart();
  assert.deepEqual(await next.bringBack(), ["alpha"]);
  await next.close();
});

// ---------- An outpost that restarts itself (nightrestart.service.ts) ----------
const restartNow = (w: ReturnType<typeof world>) => w.kids.at(-1)!.child.stdin!.write("now\n");

test("an outpost that ends itself to restart is started again, and tried again until it's up", async () => {
  const w = world(["daily"]);
  w.how.set("daily", "restarts");
  const logged: string[] = [];
  const hub = w.chart({ backMs: 10, log: (s) => logged.push(s) });
  await hub.launch(w.place("daily"));
  assert.equal(w.kids[0].back, "yes", "it's told that it's started again");
  w.how.set("daily", "fails");
  restartNow(w);
  await until(() => w.kids.length >= 3);
  assert.deepEqual(w.note(), ["daily"], "listed until it's up, for a chart that goes meanwhile");
  assert.ok(logged.some((l) => /Couldn't start Outpost daily again: [\s\S]*tried again in/.test(l)), logged.join("\n"));
  w.how.set("daily", "up");
  await until(() => w.running().length === 1 && w.note() === null);
  await hub.close();
  assert.deepEqual(w.running(), []);
});

test("one that ends any other way stays down, and so does one stopped from the page while it's coming back", async () => {
  const w = world(["ends"]);
  w.how.set("ends", "restarts");
  const hub = w.chart({ backMs: 30 });
  const url = await hub.listen();
  await hub.launch(w.place("ends"));
  w.how.set("ends", "fails");
  restartNow(w);
  await until(() => w.kids.length === 2 && w.running().length === 0);
  assert.equal((await ask(hub, url, "/api/stop", { id: "ends" })).status, 200);
  const tries = w.kids.length;
  await new Promise((done) => setTimeout(done, 150));
  assert.equal(w.kids.length, tries, "stopped: it isn't tried again");
  assert.equal(w.note(), null);

  w.how.set("ends", "up");
  await hub.launch(w.place("ends"));
  w.kids.at(-1)!.child.kill("SIGKILL");
  await until(() => w.running().length === 0);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(w.kids.length, tries + 1, "one that was killed isn't started again");
  await hub.close();
});

test("one on a branch is told to leave itself alone, and isn't started again if it ends itself all the same", async () => {
  const w = world(["tested"]);
  w.how.set("tested", "restarts");
  const repo = (...args: string[]) => execFileSync("git", ["-C", w.root, "-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { stdio: "ignore" });
  repo("init", "-b", "main"); repo("commit", "--allow-empty", "-m", "One");
  const prepare = (async () => ({ branch: "main", dir: w.root, commit: "abc", subject: "One" })) as unknown as Prepare;
  const hub = w.chart({ prepare, backMs: 10 });
  await hub.launch(w.place("tested"), "main");
  assert.equal(w.kids[0].back, "branch");
  restartNow(w);
  await until(() => w.running().length === 0);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(w.kids.length, 1);
  await hub.close();
});
