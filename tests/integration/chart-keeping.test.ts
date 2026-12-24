// Who keeps the star chart running (desktop/keeping.ts, scripts/launch.ts): a chart the desktop
// app started learns that its app has gone and carries on, stops saying it can restart, and is
// taken over by the next app that asks. The last test starts a real chart under a stand-in for the
// app, kills the stand-in outright, and sees the chart notice; the one before it has the stand-in stop
// a chart whose outpost is slow to go. Every chart here is a throwaway on
// a free port, with its key in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { keepChart, restartRefusal, type KeepAnswer, type Kept } from "../../desktop/keeping.ts";
import { nodeRun } from "../../desktop/node.ts";
import { CHART_PROOF, chartKeyIn } from "../../desktop/quitting.ts";
import { PassThrough } from "node:stream";
import { askChart, startHub, watchApp } from "../../scripts/launch.ts";

const HERE = resolve(import.meta.dirname, "..", "..");
const ORPHAN = restartRefusal({ keeper: "app", held: false })!;
const until = async (is: () => boolean | Promise<boolean>, ms = 10_000) => {
  const by = Date.now() + ms;
  while (!(await is())) { if (Date.now() > by) throw new Error("waited too long"); await new Promise((done) => setTimeout(done, 20)); }
};
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const portOf = (url: string) => Number(new URL(url).port);
const canRestart = async (port: number, key: string) => (await askChart(port, key, "/api/update")).body as { canRestart: boolean; cantRestart?: string };

// A chart in this process, as startHub makes one, in a folder of its own.
function chartHere(o: { keeper?: "app" | "job" | "terminal"; restart?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-keeping-"));
  const logged: string[] = [];
  let restarted = 0;
  const hub = startHub({
    port: 0, root: dir, keyFile: join(dir, ".chart-key"), againFile: join(dir, ".chart-again.json"), log: (s) => logged.push(s), probe: async () => false,
    ...(o.keeper ? { keeper: o.keeper } : {}),
    restart: o.restart === false ? null : () => { restarted++; void hub.close(); },
  });
  return { hub, dir, logged, restarted: () => restarted, close: async () => { await hub.close(); rmSync(dir, { recursive: true, force: true }); } };
}
// Ask to keep it, as the app does, and note when the answer closes.
function keeping(port: number, key: string) {
  const ended: { restarting: boolean }[] = [];
  return { ended, answer: keepChart({ port, key, header: CHART_PROOF, ended: (how) => ended.push(how) }) };
}
const keptIn = (a: KeepAnswer): Kept => { assert.ok("kept" in a, JSON.stringify(a)); return a.kept; };

test("a chart whose app has gone carries on, says it can't restart and refuses one, until an app takes it over", async () => {
  const c = chartHere({ keeper: "app" });
  const port = portOf(await c.hub.listen()), key = c.hub.key();
  try {
    assert.deepEqual(await canRestart(port, key).then((s) => [s.canRestart, s.cantRestart]), [true, undefined]);
    // An app that's still there keeps it: nobody else may, for now (so it's worth asking again).
    const notNow = await keeping(port, key).answer as { refused: string; never: boolean };
    assert.match(notNow.refused, /still open/);
    assert.equal(notNow.never, false);

    c.hub.appWent();
    assert.deepEqual(c.hub.keeping(), { keeper: "app", held: false });
    assert.equal(c.logged.filter((l) => /has gone/.test(l)).length, 1);
    assert.deepEqual(await canRestart(port, key).then((s) => [s.canRestart, s.cantRestart]), [false, ORPHAN]);
    const no = await askChart(port, key, "/api/restart", {});
    assert.deepEqual([no.status, no.body.error], [409, ORPHAN]);
    assert.equal((await askChart(port, key, "/api/restart", { anyway: true })).status, 409); // nor anyway: nothing would start it again
    assert.equal(c.restarted(), 0);
    assert.equal(existsSync(join(c.dir, ".chart-again.json")), false); // refused: nothing noted, nothing stopped
    assert.equal((await askChart(port, key, "/api/quitting")).status, 200); // still answering

    // Not for the key itself, as a page holds it: a proof of it, from this machine.
    const byKey = await fetch(`http://localhost:${port}/api/keep`, { method: "POST", headers: { "x-hub-token": key, "content-type": "application/json" }, body: "{}" });
    assert.equal(byKey.status, 403);
    // Nor for another checkout's key: that app is told nothing, and leaves the chart alone.
    assert.deepEqual(await keeping(port, "f".repeat(48)).answer, { down: true });
    assert.deepEqual(c.hub.keeping(), { keeper: "app", held: false });

    const first = keeping(port, key);
    const kept = keptIn(await first.answer);
    assert.equal(kept.pid, process.pid);
    assert.equal(kept.open(), true);
    assert.deepEqual(await canRestart(port, key).then((s) => [s.canRestart, s.cantRestart]), [true, undefined]);
    assert.match((await keeping(port, key).answer as { refused: string }).refused, /still open/);

    // That app goes too (the answer closes): on its own again, and the next one may take it.
    kept.drop();
    await until(() => !c.hub.keeping().held);
    assert.deepEqual(first.ended, [{ restarting: false }]);
    assert.equal(kept.open(), false);
    assert.equal((await canRestart(port, key)).canRestart, false);

    // Taken over again, a restart goes ahead, and the app is told it's one before the answer closes.
    const second = keeping(port, key);
    keptIn(await second.answer);
    const yes = await askChart(port, key, "/api/restart", {});
    assert.equal(yes.status, 200);
    await until(() => second.ended.length > 0);
    assert.deepEqual(second.ended, [{ restarting: true }]);
    assert.equal(c.restarted(), 1);
    assert.deepEqual(JSON.parse(readFileSync(join(c.dir, ".chart-again.json"), "utf8")), { ids: [] });
  } finally { await c.close(); }
});

test("closing a chart an app took over closes the answer, without calling it a restart", async () => {
  const c = chartHere({ keeper: "app" });
  const port = portOf(await c.hub.listen()), key = c.hub.key();
  try {
    c.hub.appWent();
    const k = keeping(port, key);
    keptIn(await k.answer);
    await c.hub.close(); // would wait for good on an answer left open
    await until(() => k.ended.length > 0);
    assert.deepEqual(k.ended, [{ restarting: false }]);
    assert.equal(c.logged.filter((l) => /has gone/.test(l)).length, 1); // the first app's going, not this close
  } finally { await c.close(); }
});

test("a chart in a terminal, and a job's, are never taken over, and their input ending changes nothing", async () => {
  for (const [o, why, restarts] of [[{ restart: false }, /terminal/, false], [{ keeper: "job" }, /job/, true], [{}, /job/, true]] as const) {
    const c = chartHere(o);
    const port = portOf(await c.hub.listen()), key = c.hub.key();
    try {
      c.hub.appWent();
      assert.equal((await canRestart(port, key)).canRestart, restarts);
      assert.equal((await canRestart(port, key)).cantRestart, undefined);
      const no = await keeping(port, key).answer as { refused: string; never: boolean };
      assert.match(no.refused, why);
      assert.equal(no.never, true); // and there's no use asking it again
      assert.equal(c.logged.some((l) => /has gone|taken the star chart over/.test(l)), false);
    } finally { await c.close(); }
  }
});

test("what has the chart's port and isn't the chart gets a proof it can't use, and the app doesn't wait on it for long", async () => {
  const key = "0123456789abcdef".repeat(3);
  const heard: string[] = [];
  // One that never answers, one that answers 200 with lines of its own, one that says no unsealed.
  const ways: ((res: http.ServerResponse) => void)[] = [
    () => {},
    (res) => { res.writeHead(200); res.write(`${JSON.stringify({ kept: true, pid: process.pid })}\n${JSON.stringify({ restarting: true })}\n`); },
    (res) => { res.writeHead(409, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "The desktop app that keeps the star chart is still open." })); },
  ];
  for (const way of ways) {
    const server = http.createServer((req, res) => { heard.push(JSON.stringify(req.headers)); way(res); });
    const port = await new Promise<number>((done) => server.listen(0, "127.0.0.1", () => done((server.address() as { port: number }).port)));
    try {
      const ended: unknown[] = [];
      const began = Date.now();
      assert.deepEqual(await keepChart({ port, key, header: CHART_PROOF, timeoutMs: 300, ended: (how) => ended.push(how) }), { down: true });
      assert.ok(Date.now() - began < 3_000);
      assert.deepEqual(ended, []); // never kept, so nothing ended
    } finally { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
  }
  assert.equal(heard.length, ways.length);
  for (const h of heard) assert.ok(!h.includes(key), h);
});

test("what the chart runs prints into its log, never to the chart's own output", async () => {
  // The release notes' writer says what it's doing as it goes: read into the log, under its name.
  const dir = mkdtempSync(join(tmpdir(), "outpost-keeping-"));
  const logged: string[] = [];
  const hub = startHub({
    port: 0, root: dir, keyFile: join(dir, ".chart-key"), againFile: join(dir, ".chart-again.json"), log: (s) => logged.push(s), probe: async () => false,
    writeNotes: async (show) => { assert.equal(typeof show, "function"); show?.("3 pull requests since the last notes"); },
  });
  const port = portOf(await hub.listen());
  try {
    assert.equal((await askChart(port, hub.key(), "/api/releases/refresh", {})).status, 200);
    assert.deepEqual(logged, ["[release notes] 3 pull requests since the last notes"]);
  } finally { await hub.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("watchApp: the chart's input ending is the app going, told once, and only an input that can tell is read", async () => {
  const kind = (fifo: boolean, socket: boolean) => () => ({ isFIFO: () => fifo, isSocket: () => socket });
  const flush = () => new Promise((done) => setImmediate(done));
  let went = 0;
  const hub = { appWent: () => { went++; } };

  // A terminal, or /dev/null from a shell that doesn't hold the input: never read, so never "gone".
  const tty = new PassThrough(), out = new PassThrough();
  assert.equal(watchApp(hub, tty as unknown as NodeJS.ReadStream, kind(false, false), [out]), false);
  tty.end(); await flush();
  assert.equal(went, 0);
  assert.equal(out.listenerCount("error"), 0);
  // No input at all (the descriptor is closed): the same.
  assert.equal(watchApp(hub, new PassThrough() as unknown as NodeJS.ReadStream, () => { throw new Error("EBADF"); }, [out]), false);

  // The pipe the app holds: its end is the app going, however many ways the stream says so.
  const pipe = new PassThrough();
  assert.equal(watchApp(hub, pipe as unknown as NodeJS.ReadStream, kind(false, true), [out]), true);
  await flush();
  assert.equal(went, 0);
  pipe.end(); await flush(); pipe.destroy(new Error("ECONNRESET")); await flush();
  assert.equal(went, 1);
  // What it prints has nowhere to go from then on: a write that fails is let go, not thrown.
  out.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
});

// The stand-in for the app, with a real chart under it, started with the command the app uses.
function appWithChart(dir: string, env: Record<string, string> = {}) {
  const run = nodeRun(HERE, join(HERE, "tests", "fixtures", "kept-chart.ts"), [dir, "--no-open", "--in-app"]);
  const app = spawn(process.execPath, [join(HERE, "tests", "fixtures", "app-standin.mjs"), run.command, ...run.args],
    { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, OUTPOSTS_DIR: join(dir, "outposts"), OUTPOST_SUPERVISED: "", ...env } });
  let out = "";
  app.stdout.on("data", (d) => { out += d; });
  app.stderr.on("data", (d) => { out += d; });
  const said = async () => {
    await until(() => /^CHART \S+ \d+ \w+$/m.test(out) || app.exitCode !== null, 60_000);
    const m = out.match(/^CHART (\S+) (\d+) (\w+)$/m);
    assert.ok(m, `the chart never said where it is:\n${out}`);
    return { url: m[1], pid: Number(m[2]), watched: m[3] };
  };
  return { app, said, out: () => out };
}

test("a real chart the app tells to stop, busy and with an outpost that takes seconds to go, sees it out and ends cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "outpost-keeping-slow-"));
  const { app, said, out } = appWithChart(dir, { KEPT_CHART_SLOW: "1" });
  let chart = 0;
  try {
    chart = (await said()).pid;
    assert.match(out(), new RegExp(`^CHILD ${chart}$`, "m"), "the app's child is the chart itself");
    app.kill("SIGUSR2");
    await until(() => app.exitCode !== null || app.signalCode !== null, 20_000);
    assert.match(out(), /^CHILD ENDED 0$/m);
    assert.equal(readFileSync(join(dir, "stopped.txt"), "utf8"), "stopped"); // the outpost had its whole stop first
    assert.equal(alive(chart), false);
  } finally {
    if (app.exitCode === null && app.signalCode === null) app.kill("SIGKILL");
    if (chart && alive(chart)) process.kill(chart, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a real chart notices its app was killed outright: it stays up, won't restart, and is taken over and stopped by the next app", async () => {
  const dir = mkdtempSync(join(tmpdir(), "outpost-keeping-real-"));
  const { app, said } = appWithChart(dir);
  let chart = 0;
  try {
    const up = await said();
    const port = portOf(up.url);
    chart = up.pid;
    assert.equal(up.watched, "watched"); // its input is the pipe the stand-in holds
    const key = chartKeyIn(readFileSync(join(dir, ".chart-key"), "utf8"))!;
    assert.equal((await canRestart(port, key)).canRestart, true);

    app.kill("SIGKILL"); // a force-quit: no handler runs, nothing is said to the chart
    await until(() => app.exitCode !== null || app.signalCode !== null);
    await until(async () => !(await canRestart(port, key)).canRestart);
    assert.equal(alive(chart), true); // it wasn't stopped, and neither is anything it started
    assert.deepEqual(await canRestart(port, key).then((s) => [s.canRestart, s.cantRestart]), [false, ORPHAN]);
    assert.equal((await askChart(port, key, "/api/restart", {})).status, 409);
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(alive(chart), true);
    // It goes on answering though what it prints has nowhere to go (its log's pipe went with the app).
    assert.equal((await askChart(port, key, "/api/quitting")).status, 200);

    // What it runs still works, though its own output is a broken pipe: a command read a line at a
    // time (as a branch's install and build are) prints all it has to say and ends well. The same
    // command handed the chart's own output fails at its first line, which is why none is.
    process.kill(chart, "SIGUSR2");
    await until(() => existsSync(join(dir, "printed.json")), 60_000);
    const printed = JSON.parse(readFileSync(join(dir, "printed.json"), "utf8")) as { read: string; lines: string[]; inherited: string };
    assert.equal(printed.read, "ok");
    assert.deepEqual([...printed.lines].sort(), ["a warning", "building…", "built."]);
    assert.match(printed.inherited, /failed/);
    assert.equal(alive(chart), true);

    // The next app takes it over, and stops it as it quits: the pid the chart gave, while the answer is open.
    const k = keeping(port, key);
    const kept = keptIn(await k.answer);
    assert.equal(kept.pid, chart);
    assert.equal((await canRestart(port, key)).canRestart, true);
    assert.equal(kept.open(), true);
    process.kill(kept.pid, "SIGTERM");
    await until(() => k.ended.length > 0);
    assert.deepEqual(k.ended, [{ restarting: false }]);
    await until(() => !alive(chart));
  } finally {
    if (app.exitCode === null && app.signalCode === null) app.kill("SIGKILL");
    if (chart && alive(chart)) process.kill(chart, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});
