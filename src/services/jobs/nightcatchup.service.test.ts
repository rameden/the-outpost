// The nightly catch-up of the linked folders: when it's due, that it comes once a day, and what's
// kept of the last one. The clock and the catch-up itself are handed in; the time is this machine's own.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("nightcatchup");
const C = await import("./nightcatchup.service.ts");
const { drive } = await import("../outposts/settings.service.ts");
const { rl } = await import("../run/terminal.service.ts");
after(() => rl.close()); // the terminal's prompt, which this file's imports open: it holds the process otherwise
type Folder = import("../projects/linkcatchup.service.ts").LinkCaughtUp;

const MIN = 60_000;
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
const folder = (more: Partial<Folder> = {}): Folder => ({ link: "app", ok: true, branch: "main", moved: 0, files: false, said: ["main is up to date with origin/main."], ...more });
let now: Date, ran: Date[], paused: boolean, on: boolean, time: string;
// The catch-up as the tick starts it: the real one's turn and record, with the git work stood in for.
const run = () => { ran.push(now); return C.catchUpNow("night", undefined, async () => [folder()], now); };
const look = () => C.catchUpTick({ now, drive: { ...drive(), catchUp: on, catchUpAt: time }, paused, run });
const through = async (from: Date, to: Date) => { for (let t = from.getTime(); t <= to.getTime(); t += MIN) { now = new Date(t); await look(); } };
beforeEach(() => { ran = []; paused = false; on = true; time = "03:30"; C.resetCatchUpForTests(); rmSync("camp/night/catch-up.json", { force: true }); });

test("at its time it catches up, once, and not again until the next day", async () => {
  await through(at(20, 22), at(21, 9));
  assert.equal(ran.length, 1);
  assert.equal(ran[0].getTime(), at(21, 3, 30).getTime());
  await through(at(21, 9, 1), at(22, 9));
  assert.deepEqual(ran.map((d) => d.getTime()), [at(21, 3, 30).getTime(), at(22, 3, 30).getTime()]);
});

test("off: nothing; turned on or set for a time just gone: tomorrow's", async () => {
  on = false;
  await through(at(20, 22), at(21, 3, 40));
  assert.equal(ran.length, 0);
  on = true; // ten minutes after its time
  await through(at(21, 3, 41), at(21, 9));
  assert.equal(ran.length, 0, "not for the time that had gone by when it was turned on");
  time = "08:00"; // an hour ago, by the time it's set
  await through(at(21, 9, 1), at(21, 12));
  assert.equal(ran.length, 0);
  await through(at(21, 12, 1), at(22, 9));
  assert.deepEqual(ran.map((d) => d.getTime()), [at(22, 8).getTime()]);
});

test("an outpost that was down at the time catches up as it comes up, if that's soon enough", async () => {
  now = at(21, 4, 15); // the first look of a process, 45 minutes late
  await look();
  assert.equal(ran.length, 1);

  C.resetCatchUpForTests(); // a process started again a little later: the record says it's been done
  now = at(21, 4, 30);
  await look();
  assert.equal(ran.length, 1);

  C.resetCatchUpForTests();
  rmSync("camp/night/catch-up.json", { force: true });
  ran = [];
  now = at(21, 6); // two and a half hours late: left for the next day
  await look();
  assert.equal(ran.length, 0);
});

test("paused: it waits, and comes when the pause lifts inside its while", async () => {
  paused = true;
  await through(at(20, 22), at(21, 4));
  assert.equal(ran.length, 0);
  paused = false;
  await through(at(21, 4, 1), at(21, 9));
  assert.deepEqual(ran.map((d) => d.getTime()), [at(21, 4, 1).getTime()]);
});

test("the last catch-up of every folder is kept for the row; one folder's alone isn't", async () => {
  assert.deepEqual(C.catchUpPage(), {});
  const done = await C.catchUpNow("you", undefined, async () => [folder({ moved: 3, files: true, said: ["Moved main forward 3 commits, to origin/main: links/app has the new files."] }), folder({ link: "api", ok: false, said: ["Couldn't fetch from origin: no route."] })]);
  const row = C.catchUpPage().catchUp!;
  assert.equal(row.at, done.at);
  assert.equal(row.by, "you");
  assert.equal(row.line, "Moved links/app forward (3 commits). Couldn't catch up links/api.");
  assert.deepEqual(row.folders.map((f) => [f.link, f.ok]), [["app", true], ["api", false]]);

  const only = await C.catchUpNow("you", "app", async (name) => [folder({ link: name! })]);
  assert.deepEqual(only.folders.map((f) => f.link), ["app"]);
  assert.equal(C.catchUpPage().catchUp!.at, done.at, "the row still says the last one of them all");
});

test("each folder's own last catch-up is kept, whichever kind it was in, for the folder as it's linked now", async () => {
  const { LINKS_PATH } = await import("../projects/links.service.ts");
  const link = (name: string, path: string) => ({ name, path, access: "write", added: "2026-12-01T00:00:00.000Z" });
  const linked = (...links: object[]) => { mkdirSync(dirname(LINKS_PATH), { recursive: true }); writeFileSync(LINKS_PATH, JSON.stringify(links)); };
  rmSync("camp/night/catch-up-folders.json", { force: true });
  const app = link("app", "/code/app"), api = link("api", "/code/api");
  linked(app, api);
  assert.equal(C.lastCaughtUp()(app), undefined, "none yet");

  const all = await C.catchUpNow("night", undefined, async () => [folder({ moved: 2 }), folder({ link: "api", left: true, said: ["main is 3 commits behind origin/main, but links/api has edits that aren't committed, so its files were left as they are."] })], at(21, 3, 30));
  assert.deepEqual(C.lastCaughtUp()(app), { at: all.at, by: "night", ok: true, branch: "main", moved: 2, left: false, said: ["main is up to date with origin/main."] });
  assert.equal(C.lastCaughtUp()(api)!.left, true);

  const one = await C.catchUpNow("you", "api", async () => [folder({ link: "api", moved: 3 })], at(21, 9));
  const last = C.lastCaughtUp();
  assert.deepEqual([last(api)!.at, last(api)!.by, last(api)!.moved, last(api)!.left], [one.at, "you", 3, false], "one folder's own catch-up is its last");
  assert.equal(last(app)!.at, all.at, "and the other's is as it was");

  assert.equal(last({ name: "app", path: "/code/elsewhere" }), undefined, "a folder linked again somewhere else hasn't the old one's");
  // Why its branch was compared with nothing is kept with it; a record kept before that was, or one that says something else there, has none.
  await C.catchUpNow("you", "api", async () => [folder({ link: "api", uncompared: "remote", said: ["It has no remote, so there's nothing to catch it up from."] })], at(21, 9, 30));
  assert.equal(C.lastCaughtUp()(api)!.uncompared, "remote");
  assert.ok(!("uncompared" in C.lastCaughtUp()(app)!), "one that was compared says nothing of it");
  const kept = JSON.parse(readFileSync("camp/night/catch-up-folders.json", "utf8"));
  writeFileSync("camp/night/catch-up-folders.json", JSON.stringify({ ...kept, api: { ...kept.api, uncompared: "something else" } }));
  assert.ok(!("uncompared" in C.lastCaughtUp()(api)!));
  linked(api); // app is unlinked: the next catch-up drops it
  await C.catchUpNow("you", "api", async () => [folder({ link: "api" })], at(21, 10));
  assert.equal(C.lastCaughtUp()(app), undefined);
});

test("asked for twice at once, every folder is caught up once; a restart is held meanwhile", async () => {
  let calls = 0, release = () => {};
  const slow = () => new Promise<Folder[]>((ok) => { calls++; release = () => ok([folder()]); });
  const a = C.catchUpNow("you", undefined, slow), b = C.catchUpNow("night", undefined, slow);
  assert.equal(a, b);
  assert.equal(C.catchingUp(), true);
  await new Promise((r) => setImmediate(r));
  release();
  await a;
  assert.equal(calls, 1);
  assert.equal(C.catchingUp(), false);
});
