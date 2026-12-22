// What the server puts on file as it's used, checked on a real one in a throwaway camp: the
// page's own errors and a handler's, the count of runs still to rate, an eval made from a run,
// and what you did after a run that says how it went (camp/signals.jsonl).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startServerOnHeldPort } from "../helpers/server.ts";
import { startFakeApi } from "../helpers/fake-api.ts";

const camp = enterSandbox("signals-server");

// A model that answers at once, or after a while when a test needs a run that's still going.
let slow = false;
const fake = await startFakeApi(() => ({ text: "All done.", ...(slow ? { delayMs: 4000 } : {}) }));

// The server, started as tests/server/server.test.ts starts it, and signed in the way the page is.
const { child, port }: { child: ChildProcess; port: number } = await startServerOnHeldPort(camp, { ...process.env, CAMP_SIGN_IN_LINK: "1", CAMP_RUNTIME: "api", ANTHROPIC_API_KEY: "test-key-not-real", ANTHROPIC_BASE_URL: fake.url, OUTPOST_COMMIT: "abc123def456" });
after(async () => { if (child.exitCode === null) child.kill("SIGKILL"); await fake.close(); });
let printed = "";
child.stderr!.on("data", (d) => (printed += d));
const code = await new Promise<string>((ok, no) => {
  const giveUp = setTimeout(() => no(new Error(`the camp didn't start:\n${printed}`)), 30_000);
  child.stdout!.on("data", (d) => {
    printed += d;
    const m = printed.match(/\/#k=([0-9a-f]+)/);
    if (m) { clearTimeout(giveUp); ok(m[1]); }
  });
  child.on("exit", () => { clearTimeout(giveUp); no(new Error(`the camp exited before it was up:\n${printed}`)); });
});
const at = `http://127.0.0.1:${port}`;
const token = ((await (await fetch(`${at}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })).json()) as { token: string }).token;

const raw = (path: string, body: string, key: string | null = token) =>
  fetch(`${at}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-camp-token": key } : {}) }, body });
const post = async (path: string, body: object) => {
  const r = await raw(path, JSON.stringify(body));
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
};
const state = async () => (await (await fetch(`${at}/api/state?full=0`, { headers: { "x-camp-token": token } })).json()) as any;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const inFlight = (s: any, id: string) => [...s.running, ...s.queued].some((w: { id: string }) => w.id === id);
// Wait until a run is neither going nor waiting, and hand back the state as it is then.
async function finished(id: string) {
  for (let i = 0; i < 400; i++) { const s = await state(); if (!inFlight(s, id)) return s; await sleep(50); }
  throw new Error(`${id} never finished`);
}
const send = async (body: object) => (await post("/api/send", body)).json as { id: string; thread: string };

const lines = (name: string): any[] => {
  const file = join(camp, "camp", name);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const errors = () => lines("errors.jsonl");
const signals = () => lines("signals.jsonl");
const about = (kind: string, expedition: string) => signals().filter((s) => s.kind === kind && s.expedition === expedition);

test("the page's own errors go on file; a report that's wrong, too big or one too many is dropped without a word", async () => {
  // Like everything else of the camp's, it needs the page's key.
  const denied = await raw("/api/client-error", JSON.stringify({ message: "nobody's" }), null);
  assert.equal(denied.status, 401);

  const r = await raw("/api/client-error", JSON.stringify({ message: "Cannot read properties of undefined (reading 'map')", stack: "TypeError: Cannot read properties of undefined\n    at Feed (Feed.tsx:12:3)", source: "render", view: "feed" }));
  assert.equal(r.status, 204);
  assert.equal(await r.text(), "", "nothing comes back");
  const [first] = errors();
  assert.equal(first.source, "page:render");
  assert.equal(first.message, "Cannot read properties of undefined (reading 'map')");
  assert.match(first.stack, /at Feed \(Feed\.tsx/);
  assert.equal(first.view, "feed");
  assert.equal(first.commit, "abc123def456");
  assert.ok(!Number.isNaN(Date.parse(first.time)));

  // A source it doesn't know is filed as the window's; a credential in the message is taken out.
  const key = `sk-ant-api03-${"A1b2C3d4".repeat(6)}`;
  assert.equal((await raw("/api/client-error", JSON.stringify({ message: `fetch failed with ${key}`, source: "../../etc" }))).status, 204);
  const second = errors()[1];
  assert.equal(second.source, "page:window");
  assert.ok(!JSON.stringify(second).includes(key));
  assert.equal(second.view, undefined);

  // None of these is worth a line, and none is an error to a page that's already in trouble.
  const before = errors().length;
  for (const body of ['{"message": "cut off', "null", "[]", "{}", JSON.stringify({ message: 7 }), JSON.stringify({ message: "   " }), JSON.stringify({ message: "x".repeat(100_000) })]) {
    assert.equal((await raw("/api/client-error", body)).status, 204, body.slice(0, 30));
  }
  assert.equal(errors().length, before);

  // A page stuck failing: only so many a minute are taken, and the rest are answered the same.
  for (let i = 0; i < 30; i++) assert.equal((await raw("/api/client-error", JSON.stringify({ message: `loop ${i}`, source: "promise" }))).status, 204);
  assert.equal(errors().filter((e) => String(e.source).startsWith("page:")).length, 20);
});

test("a handler that throws is answered with a 500, and put on file under its route", async () => {
  // (An attachment of JSON null is the one request known to make a handler throw: the message's
  // attachments are read as given. A body of JSON null was the way before it became a 400; if this
  // is ever turned into a 400 too, this needs another way to break a handler.)
  const r = await raw("/api/send?why=testing", JSON.stringify({ text: "hello", attachments: [null] }));
  assert.equal(r.status, 500);
  assert.equal((await raw("/api/stop", "null")).status, 400, "a body that isn't an object is the sender's mistake");
  const line = errors().find((e) => String(e.source).startsWith("route:"));
  assert.ok(line, "it's on file");
  assert.equal(line.source, "route:/api/send", "named by its path, without the query");
  assert.equal(line.method, "POST");
  assert.match(line.stack, /TypeError/);
  // The sender's own mistakes aren't the camp's errors: nothing is put on file for them.
  const before = errors().length;
  assert.equal((await raw("/api/send", '{"text": "hello"')).status, 400);
  assert.equal((await post("/api/send", { text: "" })).status, 400);
  assert.equal((await post("/api/nothing-here", {})).status, 404);
  assert.equal(errors().length, before);
});

let run1 = "", run2 = "", run3 = "";

test("runs still to rate are counted in the state; a message after a run is on record as what it says about that run", async () => {
  assert.deepEqual((await state()).unrated, { count: 0 });

  // (Addressed to the Quartermaster: outside a project, a message to nobody is a plain chat.)
  run1 = (await send({ text: "@quartermaster Look into the slow page" })).id;
  let s = await finished(run1);
  assert.deepEqual(s.unrated, { count: 1, latest: { expedition: run1, thread: run1 } });
  assert.deepEqual(signals(), [], "a first message follows nothing");

  // The same thing asked again: a follow-up, and a retry.
  run2 = (await send({ text: "Look into the slow page.", replyTo: run1 })).id;
  await finished(run2);
  const [again] = about("followup", run1);
  assert.equal(again.thread, run1);
  assert.equal(again.agent, "quartermaster");
  assert.ok(again.project, "filed under the conversation's project");
  assert.equal(again.detail.previous, run1);
  assert.equal(again.detail.correction, false);
  assert.equal(again.detail.text, "Look into the slow page.");
  assert.ok(Number.isInteger(again.detail.secondsAfter) && again.detail.secondsAfter >= 0 && again.detail.secondsAfter < 60, "how long after that run ended");
  assert.deepEqual(about("retry", run1).map((r) => [r.detail.how, r.detail.previous]), [["same request", run1]]);

  // A correction: about the run before it, and not a retry.
  run3 = (await send({ text: "No, that's not what I asked for. Look at the checkout page instead.", replyTo: run2 })).id;
  s = await finished(run3);
  assert.deepEqual(about("followup", run2).map((f) => [f.detail.correction, f.detail.previous, f.thread]), [[true, run2, run1]]);
  assert.deepEqual(about("retry", run2), []);
  assert.equal(signals().filter((x) => x.kind === "followup").length, 2);

  // Three finished, none rated; a thumb takes one off the count.
  assert.deepEqual(s.unrated, { count: 3, latest: { expedition: run3, thread: run1 } });
  assert.equal((await post("/api/feedback", { id: run3, rating: "up" })).status, 200);
  assert.deepEqual((await state()).unrated, { count: 2, latest: { expedition: run2, thread: run1 } });
});

test("undoing a run's changes is on record", async () => {
  assert.equal((await post("/api/checkpoint/undo", { id: run3 })).status, 200);
  const [undone] = about("undone", run3);
  assert.equal(undone.thread, run1);
  assert.equal(undone.agent, "quartermaster");
  assert.deepEqual(undone.detail, { restored: 0, skipped: 0 });
  // A run there's no record of has nothing to be about.
  assert.equal((await post("/api/checkpoint/undo", { id: "no-such-run" })).status, 200);
  assert.equal(signals().filter((x) => x.kind === "undone").length, 1);
});

test("an eval is made from a run that's on record, and a run that isn't is refused in plain words", async () => {
  for (const body of [{}, { expedition: 7 }, { expedition: "  " }, { expedition: run1, expect: 5 }, { expedition: "no-such-run" }]) {
    const r = await post("/api/evals/promote", body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.ok, false);
    assert.ok(typeof r.json.error === "string" && r.json.error.length > 10);
  }
  const made = await post("/api/evals/promote", { expedition: run1, expect: "It names the slow query." });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(made.json.ok, true);
  assert.ok(typeof made.json.id === "string" && made.json.id);
  assert.ok(String(made.json.dir).startsWith("camp/evals"));
  assert.ok(Array.isArray(made.json.warnings));
  assert.ok("files" in made.json);
  assert.ok(existsSync(join(camp, made.json.dir)), "the case is on disk");
});

test("what you say to a run that's going, and stopping it, are on record; a message sent alongside is no follow-up", async () => {
  slow = true;
  const run4 = (await send({ text: "Go through every page and time it", replyTo: run3 })).id;
  for (let i = 0; i < 200 && !(await state()).running.some((w: { id: string }) => w.id === run4); i++) await sleep(25);
  assert.equal(about("followup", run3).length, 1, "it followed a run that had ended");

  assert.equal((await post("/api/steer", { id: run4, text: "Also check the footer   while you're there" })).status, 200);
  const [steered] = about("steered", run4);
  assert.equal(steered.thread, run1);
  assert.equal(steered.agent, "quartermaster");
  assert.deepEqual(steered.detail, { text: "Also check the footer while you're there" });

  // The page's Fix on a review's findings, said to the run while it's going: steered, and sent back.
  assert.equal((await post("/api/steer", { id: run4, text: "Fix these review findings. Where you think one is wrong, say why instead of changing the code.\n\n1. No test" })).status, 200);
  assert.deepEqual(about("sent_back", run4).map((x) => [x.thread, x.detail.why, x.detail.how]), [[run1, "review", "steered"]]);

  // Sent while that run is still going: it says nothing about how the run went.
  const followups = signals().filter((x) => x.kind === "followup").length;
  const run5 = (await send({ text: "And look at the sign-in page too", replyTo: run3 })).id;
  assert.equal(signals().filter((x) => x.kind === "followup").length, followups);

  slow = false;
  const stopped = await post("/api/stop", {});
  assert.equal(stopped.status, 200);
  const [stop] = about("stopped", run4);
  assert.equal(stop.thread, run1);
  assert.equal(stop.agent, "quartermaster");
  assert.equal(stop.detail.label, "expedition");
  assert.equal(stop.detail.all, true);
  assert.ok(Number.isInteger(stop.detail.secondsIn) && stop.detail.secondsIn >= 0 && stop.detail.secondsIn < 60);
  await finished(run4);
  await finished(run5);
  // What was said to the run and never read (its model hadn't answered when Stop came) isn't
  // dropped: they wait behind the stopped run as replies, in a line: the first held, as one queued
  // behind it would be, and the second behind the first.
  const waiting = (await state()).queued;
  assert.deepEqual(waiting.map((q: { text?: string; task?: string }) => String(q.text ?? q.task).slice(0, 14)), ["Also check the", "Fix these revi"]);
  assert.deepEqual(waiting.map((q: { held?: string; after?: string }) => [q.held ?? null, q.after]), [["stopped", run4], [null, waiting[0].id]], "held with the run you stopped, one after the other");
  // You take them off, as you would ones you no longer want.
  for (const q of waiting) assert.equal((await post("/api/stop", { id: q.id })).status, 200);
  assert.equal((await state()).queued.length, 0);
  assert.equal(signals().filter((x) => x.kind === "plan_rejected" || x.kind === "plan_edited").length, 0);
  assert.ok(!errors().some((e) => e.expedition === run4), "stopping a run isn't an error");

  // Nothing running: nothing was stopped, and nothing is recorded.
  const before = signals().length;
  assert.equal((await post("/api/stop", {})).status, 409);
  assert.equal(signals().length, before);

  // "Try again", once it has all ended: a retry of the last run in the conversation.
  const run6 = (await send({ text: "try again", replyTo: run4 })).id;
  await finished(run6);
  assert.deepEqual(about("retry", run5).map((r) => [r.detail.how, r.detail.previous, r.thread]), [["asked again", run5, run1]]);
  assert.equal(about("followup", run5).length, 1);
});

test("a plain chat's signals say it was a chat", async () => {
  // Outside a project, a message to nobody goes to a model and no crew: its runs are a chat's.
  const chat1 = (await send({ text: "What's a good name for a boat?" })).id;
  await finished(chat1);
  const chat2 = (await send({ text: "Once more, please", replyTo: chat1 })).id;
  await finished(chat2);
  assert.deepEqual(about("retry", chat1).map((r) => [r.agent, r.thread, r.detail.how]), [["chat", chat1, "asked again"]]);
  assert.deepEqual(about("followup", chat1).map((f) => [f.agent, f.detail.correction]), [["chat", false]]);
});

test("the weekly review is written when asked for, and what comes back is where it is and what it says", async () => {
  assert.equal((await raw("/api/week", "{}", null)).status, 401);

  const week = await post("/api/week", {});
  assert.equal(week.status, 200, JSON.stringify(week.json));
  assert.equal(week.json.ok, true);
  assert.match(week.json.path, /^camp\/reviews\/\d{4}-W\d{2}\.md$/);
  assert.ok(week.json.text.length > 20);
  assert.equal(readFileSync(join(camp, week.json.path), "utf8"), week.json.text, "the file is there, and it's what was sent");

  // Last week has a page of its own; anything that isn't text is taken as this week.
  const last = await post("/api/week", { arg: " Last " });
  assert.equal(last.status, 200);
  assert.match(last.json.path, /^camp\/reviews\/\d{4}-W\d{2}\.md$/);
  assert.notEqual(last.json.path, week.json.path);
  assert.ok(existsSync(join(camp, last.json.path)));
  assert.equal((await post("/api/week", { arg: 7 })).json.path, week.json.path);

  // Nowhere to write it (a file where the folder should be): said in plain words, and on file.
  const reviews = join(camp, "camp", "reviews");
  rmSync(reviews, { recursive: true, force: true });
  writeFileSync(reviews, "not a folder");
  try {
    const failed = await post("/api/week", {});
    assert.equal(failed.status, 400);
    assert.ok(typeof failed.json.error === "string" && failed.json.error.length > 0);
    assert.equal(failed.json.ok, undefined);
    assert.ok(errors().some((e) => e.source === "route:/api/week" && e.stack), "the failure is in the error log");
  } finally { rmSync(reviews, { force: true }); mkdirSync(reviews, { recursive: true }); }
});
