// Requests waiting in the queue come back after a restart: what's kept on disk (queuefile.store.ts), how
// it's put back (in order, never twice, held behind a run the restart cut off), and the camp
// itself, stopped and started again with work waiting.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";

let camp = enterSandbox("queue-restart");
const { followResume, forgetSavedForTests, loadQueue, planRestore, saveQueue, RESTARTED } = await import("../../src/stores/queuefile.store.ts");
type SavedWork = import("../../src/stores/queuefile.store.ts").SavedWork;
type SentRequest = import("../../src/stores/queuefile.store.ts").SentRequest;

const req = (text: string, more: Partial<SentRequest> = {}): SentRequest =>
  ({ kind: "chat", text, attachments: [], isNew: true, where: { project: "", links: [] }, editable: true, ...more });
const work = (id: string, more: Partial<SavedWork> = {}): SavedWork => ({ id, label: "chat", task: id, request: req(id), ...more });
const record = (began: Record<string, string>) => ({ began: (id: string) => id in began, endedAs: (id: string) => began[id] });

// ---------- What's kept, and how it's put back ----------

test("the queue is kept on disk and read back as it was; a broken or missing file is an empty queue", () => {
  const path = join(camp, "unit-queue.json"); // (not the camp's own: the camp started below would bring it back)
  assert.deepEqual(loadQueue(path), { queued: [], running: [] });
  const q = { queued: [work("a", { request: req("a", { attachments: [{ kind: "file", name: "notes.txt", path: "notes.txt" }] }) }), work("b", { after: "a" })], running: [work("r")] };
  saveQueue(q, path);
  assert.deepEqual(loadQueue(path), q, "attachments and all");
  writeFileSync(path, "{ not json");
  assert.deepEqual(loadQueue(path), { queued: [], running: [] });
  forgetSavedForTests();
  writeFileSync(path, JSON.stringify({ queued: [{ id: 3 }, null, work("c")], running: "no" }));
  assert.deepEqual(loadQueue(path).queued.map((w) => w.id), ["c"], "only entries it can use");
});

test("with nothing cut off, the queue comes back in the order it was in and carries on by itself", () => {
  const p = planRestore({ queued: [work("a"), work("b", { after: "a" }), work("c")], running: [] }, record({}));
  assert.deepEqual(p.queue.map((w) => [w.id, w.after, w.held]), [["a", undefined, undefined], ["b", "a", undefined], ["c", undefined, undefined]]);
  assert.deepEqual(p.dropped, []);
  assert.deepEqual(p.cutOff, []);
});

test("a request taken off the queue whose run never started goes back first; one whose run is on record isn't run again", () => {
  const p = planRestore({ queued: [work("b"), work("x")], running: [work("a"), work("job", { request: undefined })] }, record({ x: "running" }));
  assert.deepEqual(p.queue.map((w) => w.id), ["a", "b"], "a was next, so it's still next");
  assert.deepEqual(p.dropped.map((w) => w.id).sort(), ["job", "x"], "x began already (Resume is the way on); a job has no request kept");
  // The same request in both lists (a crash between the two writes) goes once.
  const twice = planRestore({ queued: [work("a")], running: [work("a")] }, record({}));
  assert.deepEqual(twice.queue.map((w) => w.id), ["a"]);
});

test("what waited behind a run the restart cut off waits on, held as restarted, until that run is resumed", () => {
  const p = planRestore({
    running: [work("r", { thread: "t1" }), work("fin", { thread: "t2" })],
    queued: [
      work("b", { after: "r", thread: "t1" }),       // chained to it
      work("c", { after: "b", thread: "t1" }),       // behind that, in the same line
      work("d", { thread: "t1" }),                   // same conversation, not chained: waits behind it too
      work("e", { thread: "t2" }),                   // the run there finished: nothing to wait for
      work("f", { after: "gone", held: "stopped" }), // held already: stays as it was
    ],
  }, record({ r: "running", fin: "done" }));
  const at = Object.fromEntries(p.queue.map((w) => [w.id, [w.after, w.held]]));
  assert.deepEqual(at.b, ["r", RESTARTED]);
  assert.deepEqual(at.c, ["b", undefined], "it still goes after the one before it");
  assert.deepEqual(at.d, ["r", RESTARTED]);
  assert.deepEqual(at.e, [undefined, undefined]);
  assert.deepEqual(at.f, ["gone", "stopped"]);
  assert.deepEqual(p.cutOff, ["r"], "a run that ended as done isn't cut off");

  // Resumed: what was held behind it waits for the resumed run instead, and nothing else moves.
  const q = p.queue;
  assert.equal(followResume(q, "r", "r2"), 2);
  const now = Object.fromEntries(q.map((w) => [w.id, [w.after, w.held]]));
  assert.deepEqual(now.b, ["r2", undefined]);
  assert.deepEqual(now.d, ["r2", undefined]);
  assert.deepEqual(now.c, ["b", undefined]);
  assert.deepEqual(now.f, ["gone", "stopped"]);
  assert.equal(followResume(q, "r", "r3"), 0, "once");
});

// ---------- The camp, stopped and started again ----------

type Camp = { child: ChildProcess; port: number; token: string; out: () => string; exited: Promise<number | null> };
const started: ChildProcess[] = [];
after(() => { for (const c of started) if (c.exitCode === null) c.kill("SIGKILL"); });
async function start(api: string): Promise<Camp> {
  const { child, port } = await startServerOnHeldPort(camp, { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: api });
  started.push(child);
  let text = "";
  child.stdout!.on("data", (d) => (text += d));
  child.stderr!.on("data", (d) => (text += d));
  const exited = new Promise<number | null>((ok) => child.on("exit", (code) => ok(code)));
  const code = await new Promise<string>((ok, no) => {
    const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${text}`)), 30_000);
    const look = () => { const m = text.match(/\/#k=([0-9a-f]+)/); if (m) { clearTimeout(giveUp); ok(m[1]); } };
    child.stdout!.on("data", look);
    void exited.then(() => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${text}`)); });
  });
  const login = await fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  return { child, port, token: ((await login.json()) as { token: string }).token, out: () => text, exited };
}
const stop = async (c: Camp, signal: NodeJS.Signals = "SIGTERM") => { c.child.kill(signal); await c.exited; };
const post = async (c: Camp, path: string, body: object) => {
  const r = await fetch(`http://127.0.0.1:${c.port}${path}`, { method: "POST", headers: { "x-camp-token": c.token, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() as any };
};
type Queued = { id: string; label: string; task: string; after: string | null; held: string | null; text?: string };
const state = async (c: Camp) => (await (await fetch(`http://127.0.0.1:${c.port}/api/state`, { headers: { "x-camp-token": c.token } })).json()) as { queued: Queued[]; running: { id: string }[]; cutOff: { id: string; task: string; again: boolean }[] };
const until = async (ok: () => boolean | Promise<boolean>, ms = 10_000) => { for (const end = Date.now() + ms; Date.now() < end && !(await ok()); ) await new Promise((r) => setTimeout(r, 50)); };
const asked = (fake: { seen: { body: any }[] }) => fake.seen.map((s) => JSON.stringify(s.body.messages));
// The first call of each run: the one whose last message is what was asked.
const firstAsked = <S extends { body: any }>(fake: { seen: S[] }, words: string) =>
  fake.seen.filter((s) => s.body.messages.length === 1 && JSON.stringify(s.body.messages[0]).includes(words));
const feed = (): any[] => (existsSync(join(camp, "camp", "feed.jsonl")) ? readFileSync(join(camp, "camp", "feed.jsonl"), "utf8") : "")
  .split("\n").filter(Boolean).map((l) => JSON.parse(l));
const starts = (id: string) => feed().filter((e) => e.type === "expedition_start" && e.id === id).length;
const notices = (id: string) => feed().filter((e) => e.type === "notice" && e.expeditionId === id).map((e) => e.text as string);
const PICK_UP = "Pick up where this left off";

test("requests waiting when the camp stops are there when it starts again: same ones, same order, attachments and all; one can still be taken off", async (t) => {
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  const fake = await startFakeApi(() => ({ text: "All done." }));
  t.after(() => fake.close());
  writeFileSync(join(camp, "notes.txt"), "the box count is 12\n");
  let c = await start(fake.url);
  assert.equal((await post(c, "/api/pause", { on: true, reason: "a test" })).status, 200);
  const a = (await post(c, "/api/send", { text: "Read the notes I attached", attachments: [{ kind: "file", name: "notes.txt", path: "notes.txt" }] })).json.id as string;
  const b = (await post(c, "/api/send", { text: "Then tidy the shelf" })).json.id as string;
  const d = (await post(c, "/api/send", { text: "Then sweep the floor" })).json.id as string;
  const before = (await state(c)).queued;
  assert.deepEqual(before.map((q) => q.id), [a, b, d]);
  await stop(c);
  assert.deepEqual(loadQueue(join(camp, "camp", "queue.json")).queued.map((q) => q.id), [a, b, d], "kept on disk");

  c = await start(fake.url);
  assert.deepEqual((await state(c)).queued, before, "they look just as they did");
  assert.match(c.out(), /3 waiting requests are back in the queue/);
  assert.equal((await post(c, "/api/stop", { id: b })).status, 200, "taken off after the restart");
  assert.deepEqual(loadQueue(join(camp, "camp", "queue.json")).queued.map((q) => q.id), [a, d], "and that's kept too");

  assert.equal(fake.seen.length, 0, "nothing ran while paused");
  // One at a time, so which went first shows in what the model was asked: with several at once the
  // two set out together, and the one that reads its attachment first can be asked second.
  assert.equal((await post(c, "/api/parallel", { parallel: 1 })).status, 200);
  t.after(() => { // (as it was, for the tests after this one, which share the camp)
    const file = join(camp, "camp", "settings.json");
    const settings = JSON.parse(readFileSync(file, "utf8"));
    delete settings.parallel;
    writeFileSync(file, JSON.stringify(settings, null, 2));
  });
  assert.equal((await post(c, "/api/pause", { on: false })).status, 200);
  await until(() => firstAsked(fake, "Then sweep the floor").length > 0 && firstAsked(fake, "Read the notes").length > 0);
  const notes = firstAsked(fake, "Read the notes I attached");
  assert.equal(notes.length, 1, "it ran, once");
  assert.match(JSON.stringify(notes[0].body.messages), /File: notes\.txt/, "with what was attached");
  assert.equal(firstAsked(fake, "Then sweep the floor").length, 1);
  assert.ok(fake.seen.indexOf(notes[0]) < fake.seen.indexOf(firstAsked(fake, "Then sweep the floor")[0]), "in the order they were queued");
  assert.ok(!asked(fake).some((m) => m.includes("Then tidy the shelf")), "the one taken off never went");
  await until(async () => (await state(c)).queued.length === 0 && (await state(c)).running.length === 0);
  assert.deepEqual(loadQueue(join(camp, "camp", "queue.json")), { queued: [], running: [] }, "nothing left waiting on disk");
  await stop(c);
});

test("set to ask first: a request queued behind a run the camp went down under waits, and says so, until that run is resumed; then it goes, once", async (t) => {
  camp = enterSandbox("queue-restart-cut");
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  let slow = true;
  const fake = await startFakeApi((body) => (slow && JSON.stringify(body.messages).includes("Count every box") ? { text: "Counting…", delayMs: 15_000 } : { text: "All done." }));
  t.after(() => fake.close());
  let c = await start(fake.url);
  assert.equal((await post(c, "/api/pick-up", { mode: "sometimes" })).status, 400);
  assert.deepEqual((await post(c, "/api/pick-up", { mode: "ask" })).json, { ok: true, pickUp: "ask" });
  const run = (await post(c, "/api/send", { text: "Count every box in the shed" })).json.id as string;
  await until(() => firstAsked(fake, "Count every box").length > 0);
  const b = (await post(c, "/api/send", { text: "Then label the shelves", replyTo: run, after: run })).json.id as string;
  assert.equal((await state(c)).queued.find((q) => q.id === b)?.after, run);
  await stop(c, "SIGKILL"); // a crash, not a goodbye: nothing gets the chance to tidy up
  slow = false;

  c = await start(fake.url);
  const held = (await state(c)).queued.find((q) => q.id === b);
  assert.equal(held?.after, run);
  assert.equal(held?.held, RESTARTED, "held, for the page to say why");
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(!asked(fake).some((m) => m.includes("Then label the shelves")), "it doesn't start beside, or instead of, the run that was cut off");
  assert.ok(!asked(fake).some((m) => m.includes(PICK_UP)), "and the run that was cut off isn't picked up before you say");
  assert.deepEqual((await state(c)).cutOff, [{ id: run, task: "Count every box in the shed", again: false }], "it's on a card instead");

  const resumed = await post(c, "/api/send", { resume: run });
  assert.equal(resumed.status, 200);
  assert.deepEqual((await state(c)).cutOff, [], "the card goes with the resume");
  assert.equal((await state(c)).queued.find((q) => q.id === b)?.after ?? resumed.json.id, resumed.json.id, "it waits for the resumed run now");
  await until(() => asked(fake).some((m) => m.includes("Then label the shelves")));
  const seen = asked(fake);
  const pickUp = seen.findIndex((m) => m.includes("Pick up where this left off"));
  const label = seen.findIndex((m) => m.includes("Then label the shelves"));
  assert.ok(pickUp >= 0 && label > pickUp, "after the resumed run");
  await until(async () => (await state(c)).queued.length === 0 && (await state(c)).running.length === 0);
  assert.equal(starts(b), 1, "once");
  await stop(c);
});

test("a run the camp closed under is picked up by itself when it starts again, once; cut off again minutes later, it's left for you", async (t) => {
  camp = enterSandbox("queue-restart-pickup");
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  let slow = true;
  const fake = await startFakeApi(() => (slow ? { text: "Counting…", delayMs: 20_000 } : { text: "All done." }));
  t.after(() => fake.close());
  const pickUps = () => asked(fake).filter((m) => m.includes(PICK_UP)).length;
  let c = await start(fake.url);
  const run = (await post(c, "/api/send", { text: "Count every box in the shed" })).json.id as string;
  await until(() => firstAsked(fake, "Count every box").length > 0);
  const b = (await post(c, "/api/send", { text: "Then label the shelves", replyTo: run, after: run })).json.id as string;
  await stop(c); // closed, with the run part-way
  assert.match(c.out(), /What was running is picked up when you start again/);

  // Back up: the run is picked up as a resume, without anyone asking, and what waited behind it follows the new run.
  c = await start(fake.url);
  await until(() => pickUps() > 0);
  assert.equal(pickUps(), 1, "picked up, once");
  assert.match(c.out(), /1 run the restart cut off is being picked up/);
  const now = await state(c);
  assert.equal(now.running.length, 1);
  const again = now.running[0].id;
  assert.notEqual(again, run, "as a run of its own");
  assert.deepEqual(now.queued.map((q) => [q.id, q.after, q.held]), [[b, again, null]], "what was held behind it waits for the new run");
  assert.deepEqual(now.cutOff, []);
  await until(() => notices(again).length > 0);
  assert.match(notices(again)[0], /^Picked up after the restart/, "and its card says so");
  assert.equal(starts(run), 1, "the run that was cut off isn't itself started again");

  // Down again within minutes (a crash this time): it isn't picked up a second time.
  await stop(c, "SIGKILL");
  slow = false;
  c = await start(fake.url);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(pickUps(), 1, "not twice");
  const left = await state(c);
  assert.deepEqual(left.running, []);
  assert.deepEqual(left.cutOff, [{ id: again, task: left.cutOff[0]?.task, again: true }], "it's left for you, on a card");
  assert.ok(notices(again).some((n) => /^Cut off again within minutes of being picked up/.test(n)), "with a note on the run");
  assert.deepEqual(left.queued.map((q) => [q.id, q.after, q.held]), [[b, again, RESTARTED]]);

  // You pick it up yourself, and everything carries on from there.
  assert.equal((await post(c, "/api/send", { resume: again })).status, 200);
  await until(() => asked(fake).some((m) => m.includes("Then label the shelves")));
  await until(async () => (await state(c)).queued.length === 0 && (await state(c)).running.length === 0);
  assert.equal(pickUps(), 2);
  assert.equal(starts(b), 1, "once");
  assert.deepEqual((await state(c)).cutOff, []);
  await stop(c);
});

test("set to leave them: a run the camp went down under stays as it was, with no card", async (t) => {
  camp = enterSandbox("queue-restart-off");
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  let slow = true;
  const fake = await startFakeApi(() => (slow ? { text: "Counting…", delayMs: 20_000 } : { text: "All done." }));
  t.after(() => fake.close());
  let c = await start(fake.url);
  assert.equal((await post(c, "/api/pick-up", { mode: "off" })).status, 200);
  await post(c, "/api/send", { text: "Count every box in the shed" });
  await until(() => firstAsked(fake, "Count every box").length > 0);
  await stop(c, "SIGKILL");
  slow = false;
  c = await start(fake.url);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(fake.seen.length, 1, "nothing new was asked");
  assert.deepEqual((await state(c)).cutOff, []);
  await stop(c);
});

test("never twice, never dropped: a request taken off the queue just as the camp went down runs once, and one already on record isn't run again", async (t) => {
  camp = enterSandbox("queue-restart-twice");
  const { startFakeApi } = await import("../helpers/fake-api.ts");
  const fake = await startFakeApi(() => ({ text: "All done." }));
  t.after(() => fake.close());
  let c = await start(fake.url);
  assert.equal((await post(c, "/api/pause", { on: true })).status, 200);
  const x = (await post(c, "/api/send", { text: "Water the plants" })).json.id as string;
  const y = (await post(c, "/api/send", { text: "Feed the cat" })).json.id as string;
  await stop(c);

  // As the file would be after a crash between "taken off the queue" and "its run started": x is
  // in the running list but nothing records it as started. y, meanwhile, is on record as started.
  const path = join(camp, "camp", "queue.json");
  const saved = loadQueue(path);
  writeFileSync(path, JSON.stringify({ queued: saved.queued.filter((q) => q.id === y), running: saved.queued.filter((q) => q.id === x) }));
  writeFileSync(join(camp, "camp", "threads.jsonl"), JSON.stringify({ thread: y, expedition: y, agent: "chat", direct: false, time: new Date().toISOString(), task: "Feed the cat", reply: "", status: "running" }) + "\n");
  writeFileSync(join(camp, "camp", "PAUSE"), ""); // (still paused: it was, and the pause is kept)
  c = await start(fake.url);
  assert.deepEqual((await state(c)).queued.map((q) => q.id), [x], "x is back; y has started already, so Resume is the way on, not the queue");
  assert.equal((await post(c, "/api/pause", { on: false })).status, 200);
  await until(async () => firstAsked(fake, "Water the plants").length > 0 && (await state(c)).running.length === 0);
  assert.equal(firstAsked(fake, "Water the plants").length, 1);
  assert.equal(starts(x), 1);
  await stop(c);

  // And once more: it finished, so nothing comes back.
  c = await start(fake.url);
  assert.deepEqual((await state(c)).queued, []);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(firstAsked(fake, "Water the plants").length, 1, "still once");
  assert.equal(firstAsked(fake, "Feed the cat").length, 0, "and y was never run from the queue");
  assert.equal(starts(x), 1);
  await stop(c);
});
