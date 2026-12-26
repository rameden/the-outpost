// The nightly restart: when it's due, what holds it, and that it comes once. The clock, what's going
// and the restart itself are handed in; the time is this machine's own, as it is in the app.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { PassThrough } from "node:stream";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("nightrestart");
const R = await import("./nightrestart.service.ts");
const { takeComesBack, comesBack, watchChart } = await import("../outposts/comesback.service.ts");
const { drive, setDrive } = await import("../outposts/settings.service.ts");
const { rl } = await import("../run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise
type Held = import("./nightrestart.service.ts").RestartHeld;

const MIN = 60_000;
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
// An outpost up since the 20th at noon, with the restart on at 04:00.
let going: Held | null, terminal: boolean, restarts: Date[], now: Date;
const look = (more: Partial<Parameters<typeof R.restartTick>[0]> = {}) => R.restartTick({ now, drive: { ...drive(), restart: true, restartAt: "04:00" }, back: "yes", started: at(20, 12).getTime(),
  going: () => going, terminal: async () => terminal, restart: () => { restarts.push(now); }, ...more });
// Every minute from one time to another, as the clock would.
const through = async (from: Date, to: Date, more: Parameters<typeof look>[0] = {}) => {
  for (let t = from.getTime(); t <= to.getTime(); t += MIN) { now = new Date(t); await look(more); }
};
const row = () => R.restartPage().restart!;
beforeEach(() => { going = null; terminal = false; restarts = []; R.resetRestartForTests(); rmSync("camp/night/restart.json", { force: true }); });

test("quiet at its time: it restarts then, once, and the row says when", async () => {
  await through(at(21, 3, 30), at(21, 6, 30));
  assert.deepEqual(restarts, [at(21, 4)]);
  assert.equal(row().last, at(21, 4).toISOString());
  assert.equal(row().skipped, undefined);
});

test("a run at its time isn't cut off: the restart waits for it, and for a few quiet minutes after", async () => {
  going = "runs";
  await through(at(21, 3, 30), at(21, 4, 40));
  assert.deepEqual(restarts, []);
  going = null;
  await through(at(21, 4, 41), at(21, 6));
  assert.deepEqual(restarts, [at(21, 4, 46)]);
});

test("still held two hours on, it leaves the day, says why, and comes round the next", async () => {
  going = "runs";
  await through(at(21, 3, 50), at(21, 6, 5));
  going = null;
  await through(at(21, 6, 6), at(21, 12));
  assert.deepEqual(restarts, []);
  assert.deepEqual(row().skipped, { at: at(21, 4).toISOString(), why: "a run was going, or waiting for your answer" });
  await through(at(22, 3, 50), at(22, 5));
  assert.deepEqual(restarts, [at(22, 4)]);
  assert.equal(row().skipped, undefined, "a restart since is all there is to say");
});

test("a command in the Terminal pane holds it, and so does work that comes in while that's being looked at", async () => {
  terminal = true;
  await through(at(21, 3, 50), at(21, 6, 1));
  assert.deepEqual(restarts, []);
  assert.match(row().skipped!.why, /Terminal pane/);
  terminal = false;
  await through(at(22, 3, 50), at(22, 3, 59));
  now = at(22, 4);
  await look({ terminal: async () => { going = "runs"; return false; } });
  assert.deepEqual(restarts, [], "a run started between the two looks");
});

test("one that began after the time isn't restarted again, nor one that was down or asleep at it", async () => {
  await through(at(21, 4, 1), at(21, 8), { started: at(21, 4, 0).getTime() + 5000 });
  assert.deepEqual(restarts, [], "this is the process the restart made");
  R.resetRestartForTests();
  await through(at(21, 6, 30), at(21, 8));
  assert.deepEqual(restarts, [], "the machine woke after the two hours");
});

test("switched on, or set to a time just gone, it waits for the next time round", async () => {
  now = at(21, 4, 10); await look({ drive: { ...drive(), restart: false } });
  await through(at(21, 4, 20), at(21, 6));
  assert.deepEqual(restarts, []);
  await through(at(21, 9, 0), at(21, 9, 30), { drive: { ...drive(), restart: true, restartAt: "08:50" } });
  assert.deepEqual(restarts, []);
});

test("off, or with nothing to start it again, it never restarts", async () => {
  for (const more of [{ drive: { ...drive(), restart: false } }, { back: "no" as const }, { back: "branch" as const }]) await through(at(21, 3, 50), at(21, 5), more);
  assert.deepEqual(restarts, []);
  assert.equal(existsSync("camp/night/restart.json"), false);
});

test("the time is the machine's own, on the days the clocks change too", (t) => {
  assert.deepEqual([R.lastTime(at(21, 3, 59), "04:00"), R.lastTime(at(21, 4), "04:00")], [at(20, 4).getTime(), at(21, 4).getTime()]);
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = "America/New_York";
  assert.equal(R.lastTime(new Date("2027-03-14T12:00:00Z"), "04:00"), Date.parse("2027-03-14T08:00:00Z"), "04:00 summer time");
  assert.equal(R.lastTime(new Date("2027-11-07T12:00:00Z"), "04:00"), Date.parse("2027-11-07T09:00:00Z"), "04:00 winter time");
  assert.equal(R.lastTime(new Date("2027-11-07T06:45:00Z"), "01:30"), Date.parse("2027-11-07T05:30:00Z"), "the first 01:30 of two");
  assert.equal(R.lastTime(new Date("2027-03-14T12:00:00Z"), "02:30"), Date.parse("2027-03-14T07:30:00Z"), "a time that was skipped");
});

test("the settings: off at 04:00 unless you say, and a time that isn't one is left alone", () => {
  assert.deepEqual([drive().restart, drive().restartAt], [false, "04:00"]);
  setDrive({ restart: true, restartAt: "5:15" });
  assert.deepEqual([drive().restart, drive().restartAt], [true, "05:15"]);
  setDrive({ restart: false, restartAt: "soon" });
  assert.deepEqual([drive().restart, drive().restartAt], [false, "05:15"]);
});

test("whether anything starts it again is told by the star chart, read once and passed on to nothing it runs", () => {
  const env: NodeJS.ProcessEnv = { CAMP_COMES_BACK: "yes" };
  assert.equal(takeComesBack(env), "yes");
  assert.deepEqual([comesBack(), env.CAMP_COMES_BACK], ["yes", undefined]);
  assert.equal(takeComesBack({ CAMP_COMES_BACK: "maybe" }), "no");
});

test("the star chart that started it holds its input: once that ends, nothing starts it again, and it stays up", async () => {
  // What the chart tells it, with the chart there: it restarts as ever.
  const chart = new PassThrough();
  takeComesBack({ CAMP_COMES_BACK: "yes" });
  watchChart(chart);
  const asChartSays = { back: undefined };
  await through(at(21, 3, 50), at(21, 5), asChartSays);
  assert.deepEqual(restarts, [at(21, 4)]);
  // The chart goes (closed, crashed, killed): its end of the input closes.
  chart.end();
  chart.resume();
  await new Promise((done) => chart.once("close", done));
  assert.equal(comesBack(), "no");
  assert.equal(R.restartPage().restart!.back, "no", "the Settings row says so");
  await through(at(22, 3, 50), at(22, 6, 30), asChartSays);
  assert.deepEqual(restarts, [at(21, 4)], "no restart the next night");

  // Gone in the last moment, while the Terminal pane was being asked: still none.
  R.resetRestartForTests(); restarts = []; rmSync("camp/night/restart.json", { force: true });
  const late = new PassThrough();
  takeComesBack({ CAMP_COMES_BACK: "yes" });
  watchChart(late);
  await through(at(23, 3, 50), at(23, 5), { ...asChartSays, terminal: async () => { late.destroy(); await new Promise((done) => late.once("close", done)); return false; } });
  assert.deepEqual(restarts, []);
  assert.equal(existsSync("camp/night/restart.json"), false, "and none is put on record");

  // A feature branch's answer goes the same way, and an input's error counts as its end.
  const branch = new PassThrough();
  takeComesBack({ CAMP_COMES_BACK: "branch" });
  watchChart(branch);
  branch.emit("error", new Error("EIO"));
  assert.equal(comesBack(), "no");
});
