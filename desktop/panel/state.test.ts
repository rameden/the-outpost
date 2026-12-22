import { test } from "node:test";
import assert from "node:assert/strict";
import { demoState } from "./demo.ts";
import { howLong, keyDirs, lightOf, logFileIn, memoryFrom, outpostsFrom, queueFrom, temperatureFrom, unitFilesFrom, unitsFrom } from "./state.ts";

test("unitFilesFrom: the Outpost jobs this machine has, loaded or not", () => {
  const out = "app.outpostmae.camp.service   enabled enabled\napp.outpostmae.chart.service enabled enabled\nother.service enabled enabled\n\n";
  assert.deepEqual(unitFilesFrom(out), ["app.outpostmae.camp.service", "app.outpostmae.chart.service"]);
  assert.deepEqual(unitFilesFrom(""), []);
});

test("unitsFrom: each job's state, when it went active, and the checkout it runs, chart first", () => {
  const now = 1_000_000_000_000, upS = 10_000;
  const out = [
    "Id=app.outpostmae.watch.service\nActiveState=active\nSubState=running\nActiveEnterTimestampMonotonic=4000000000\nWorkingDirectory=/home/mae/code/the-outpost",
    "Id=app.outpostmae.camp.service\nActiveState=inactive\nSubState=dead\nActiveEnterTimestampMonotonic=0\nWorkingDirectory=/home/mae/code/the-outpost",
    "Id=app.outpostmae.chart.service\nActiveState=active\nSubState=running\nActiveEnterTimestampMonotonic=9000000000\nWorkingDirectory=/home/mae/code/the-outpost",
    "Id=app.outpostmae.work.camp.service\nActiveState=active\nSubState=running",
    "Id=something.else.service\nActiveState=active",
  ].join("\n\n");
  const units = unitsFrom(out, upS, now);
  assert.deepEqual(units.map((u) => u.role), ["chart", "watch"]); // a camp job isn't shown: outposts start from the chart
  assert.equal(units[0].since, now - 1_000_000); // up 9000 s of 10000: active for the last 1000 s
  assert.equal(units[1].since, now - 6_000_000);
  assert.equal(units[0].dir, "/home/mae/code/the-outpost");
});

test("logFileIn: where a job's output goes", () => {
  assert.equal(logFileIn("[Service]\nExecStart=npm start\nStandardOutput=append:/home/mae/.outpost-jobs/app.outpostmae.chart.log\nStandardError=append:/x"), "/home/mae/.outpost-jobs/app.outpostmae.chart.log");
  assert.equal(logFileIn("[Service]\nStandardOutput=journal"), null);
});

test("outpostsFrom and queueFrom: the chart's outposts, and the runs going in one", () => {
  const list = outpostsFrom({ outposts: [{ id: "mae", name: "Meltwater", port: 4747, dir: "/a", running: true, ours: true }, { id: 3, name: "x", dir: "/b" }, null] });
  assert.equal(list.length, 1);
  assert.deepEqual({ ...list[0] }, { id: "mae", name: "Meltwater", port: 4747, dir: "/a", running: true, starting: false, ours: true, runs: [], queued: 0 });
  assert.deepEqual(outpostsFrom({ error: "no" }), []);
  assert.deepEqual(queueFrom({ running: [{ label: " Fix it " }, {}], queued: [{}, {}] }), { runs: ["Fix it", "A run"], queued: 2 });
  assert.deepEqual(queueFrom(null), { runs: [], queued: 0 });
});

test("memoryFrom and temperatureFrom: the machine", () => {
  assert.deepEqual(memoryFrom("MemTotal:       16000000 kB\nMemFree:  100 kB\nMemAvailable:   12000000 kB\n"), { used: 4000000 * 1024, total: 16000000 * 1024 });
  assert.equal(memoryFrom("nothing"), null);
  assert.equal(temperatureFrom([{ type: "acpitz\n", milli: "27800\n" }, { type: "x86_pkg_temp\n", milli: "51500\n" }]), 52);
  assert.equal(temperatureFrom([{ type: "acpitz", milli: "27800" }, { type: "pch", milli: "44000" }]), 44);
  assert.equal(temperatureFrom([{ type: "acpitz", milli: "bad" }]), null);
});

test("lightOf: red when the chart is down or a job failed, amber while something wants doing, green when all's well", () => {
  const s = demoState();
  const fine = { ...s, code: { ...s.code!, behind: 0, restart: false, commits: [] } };
  assert.deepEqual(lightOf(fine), { colour: "green", line: "Star chart running" });
  assert.equal(lightOf(s).colour, "amber"); // a restart is due
  assert.equal(lightOf({ ...fine, code: { ...fine.code, behind: 1 } }).line, "1 commit to pull");
  assert.equal(lightOf({ ...fine, code: { ...fine.code, branch: "fix-it" } }).line, "On fix-it, not main");
  assert.equal(lightOf({ ...fine, answering: false }).colour, "amber");
  assert.equal(lightOf({ ...fine, doing: "Pulling…" }).line, "Pulling…");
  const down = fine.units.map((u) => (u.role === "chart" ? { ...u, active: "inactive", sub: "dead", since: null } : u));
  assert.deepEqual(lightOf({ ...fine, units: down }), { colour: "red", line: "Star chart stopped" });
  const coming = fine.units.map((u) => (u.role === "chart" ? { ...u, active: "activating", sub: "auto-restart" } : u));
  assert.equal(lightOf({ ...fine, units: coming }).line, "Star chart starting…");
  const failed = fine.units.map((u) => (u.role === "watch" ? { ...u, active: "failed" } : u));
  assert.deepEqual(lightOf({ ...fine, units: failed }), { colour: "red", line: "watch failed" });
  assert.equal(lightOf({ ...fine, units: [] }).colour, "grey");
});

test("howLong", () => {
  assert.equal(howLong(4 * 60_000 + 59_000), "4m");
  assert.equal(howLong((3 * 60 + 12) * 60_000), "3h 12m");
  assert.equal(howLong((53 * 60) * 60_000), "2d 5h");
  assert.equal(howLong(-5), "0m");
});


test("keyDirs: the chart job's checkout first, then the panel's own, each once", () => {
  const chart = { id: "app.outpostmae.chart.service", role: "chart", active: "active", sub: "running", since: 1, dir: "/home/mae/code/the-outpost" };
  assert.deepEqual(keyDirs([chart], "/home/mae/Documents/github/the-outpost"), ["/home/mae/code/the-outpost", "/home/mae/Documents/github/the-outpost"]);
  assert.deepEqual(keyDirs([chart], "/home/mae/code/the-outpost"), ["/home/mae/code/the-outpost"]);
  assert.deepEqual(keyDirs([{ ...chart, dir: "" }], "/here"), ["/here"]);
  assert.deepEqual(keyDirs([], "/here"), ["/here"]);
});

test("an update that didn't finish shows on the light before a restart does", () => {
  const s = demoState();
  const code = { ...s.code!, behind: 0, commits: [], restart: true, unfinished: "The last update didn't finish: npm install failed. Update again to finish it, before Outpost restarts." };
  assert.deepEqual(lightOf({ ...s, code }), { colour: "amber", line: "The last update didn't finish: pull again" });
});

test("an update under way is said on the light", () => {
  const s = demoState();
  assert.equal(lightOf({ ...s, code: { ...s.code!, unfinished: "An update is under way.", underway: true } }).line, "An update is under way");
});
