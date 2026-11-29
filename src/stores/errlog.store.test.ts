// Errors on file: what a line holds, what's cut and taken out, repeats counted instead of
// written, and the file trimmed with its older half kept in the archive.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("errlog");
process.env.OUTPOST_COMMIT = "abc123def456";

const { ERRORS_PATH, logError, recentErrors, trimErrors, forgetErrorsForTests, failed, pageErrorRoom, countPageError } = await import("./errlog.store.ts");
const { withExpedition } = await import("../services/run/context.service.ts");

const lines = () => (existsSync(ERRORS_PATH) ? readFileSync(ERRORS_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
beforeEach(() => { rmSync(ERRORS_PATH, { force: true }); forgetErrorsForTests(); });

test("an error is written with when, where, what, its stack and the commit", () => {
  const at = Date.parse("2026-03-01T10:00:00Z");
  logError("server", new Error("the timer fell over"), { job: "brief", tries: 3 }, at);
  const [l] = lines();
  assert.equal(l.time, "2026-03-01T10:00:00.000Z");
  assert.equal(l.source, "server");
  assert.equal(l.message, "the timer fell over");
  assert.match(l.stack, /Error: the timer fell over\n\s+at /);
  assert.equal(l.commit, "abc123def456");
  assert.equal(l.expedition, undefined, "not inside a run");
  assert.equal(l.job, "brief");
  assert.equal(l.tries, 3);
  assert.deepEqual(recentErrors().map((e) => e.message), ["the timer fell over"]);
});

test("inside a run the line says which run", async () => {
  await withExpedition({ id: "exp-42" }, async () => { logError("run:scout", new Error("tool failed")); });
  assert.equal(lines()[0].expedition, "exp-42");
  // Outside one, whoever reports it can say which run it was about.
  logError("run:scout", "came back empty", { expedition: "exp-43" });
  assert.equal(lines()[1].expedition, "exp-43");
});

test("anything can be thrown: text, what the page sends, an object, nothing at all", () => {
  logError("a", "plain text");
  logError("b", { message: "from the page", stack: "render@app.js:1:1" });
  logError("c", { code: 7 });
  logError("d", undefined);
  logError("e", null);
  const got = lines();
  assert.deepEqual(got.map((l) => l.message), ["plain text", "from the page", '{"code":7}', "undefined", "null"]);
  assert.equal(got[1].stack, "render@app.js:1:1");
  assert.equal(got[0].stack, undefined);
});

test("the message and the stack are cut to length", () => {
  const e = new Error("m".repeat(50_000));
  e.stack = "s".repeat(50_000);
  logError("server", e);
  const [l] = lines();
  assert.equal(l.message.length, 2_000);
  assert.equal(l.stack.length, 8_000);
  assert.ok(l.message.endsWith("…") && l.stack.endsWith("…"));
});

test("credentials are taken out of the message, the stack and the extras", () => {
  const key = `sk-ant-api03-${"A1b2C3d4".repeat(6)}`;
  const e = new Error(`request failed with key ${key}`);
  e.stack = `Error: request failed with key ${key}\n    at call (x.ts:1:1)`;
  logError("server", e, { url: `https://ryley:hunter2secret@example.com/x`, nested: { header: `Bearer ${"z9".repeat(20)}` } });
  const text = readFileSync(ERRORS_PATH, "utf8");
  assert.ok(!text.includes(key), "the key isn't on file");
  assert.ok(!text.includes("hunter2secret"), "nor the password in the URL");
  assert.ok(!text.includes("z9z9z9z9z9"), "nor the token inside an object");
  assert.match(lines()[0].message, /\[redacted:/);
});

test("an extra can't replace what the log fills in, and a huge one is left off", () => {
  logError("server", "boom", { time: "never", message: "something else", source: "nowhere", repeats: 99, view: "feed", blob: { big: "x".repeat(5_000) }, long: "y".repeat(5_000), nothing: undefined });
  const [l] = lines();
  assert.equal(l.source, "server");
  assert.equal(l.message, "boom");
  assert.notEqual(l.time, "never");
  assert.equal(l.repeats, undefined);
  assert.equal(l.view, "feed");
  assert.equal(l.blob, undefined);
  assert.equal(l.long.length, 500);
  assert.ok(!("nothing" in l));
});

test("the same error again within a minute is counted, not written; the count is written when the minute is over", () => {
  const t0 = Date.now();
  logError("route:/api/x", new Error("no such thing"), undefined, t0);
  logError("route:/api/x", new Error("no such thing"), undefined, t0 + 1_000);
  logError("route:/api/x", new Error("no such thing"), undefined, t0 + 30_000);
  logError("route:/api/y", new Error("no such thing"), undefined, t0 + 31_000); // somewhere else: its own line
  logError("route:/api/x", new Error("a different thing"), undefined, t0 + 32_000); // something else: its own line
  assert.deepEqual(lines().map((l) => [l.source, l.message, l.repeats]), [
    ["route:/api/x", "no such thing", undefined],
    ["route:/api/y", "no such thing", undefined],
    ["route:/api/x", "a different thing", undefined],
  ]);

  // The minute is over: whatever is logged next writes the count first, then its own line.
  logError("route:/api/x", new Error("no such thing"), undefined, t0 + 61_000);
  const got = lines();
  assert.equal(got.length, 5);
  assert.deepEqual([got[3].source, got[3].message, got[3].repeats], ["route:/api/x", "no such thing", 2]);
  assert.equal(got[3].time, new Date(t0 + 30_000).toISOString(), "stamped with the last time it came");
  assert.equal(got[3].stack, undefined, "the first line has the stack");
  assert.equal(got[3].commit, "abc123def456");
  assert.deepEqual([got[4].message, got[4].repeats], ["no such thing", undefined], "and a new minute starts with a line of its own");
});

test("one failure caught twice (in the run, then by the queue that ran it) is written once", () => {
  const at = Date.parse("2026-03-01T10:00:00Z");
  const e = new Error("the model stopped answering");
  logError("run:scout", e, { run: "x:-:scout:1" }, at);
  logError("server", e, { what: "@scout" }, at + 5);
  assert.deepEqual(lines().map((l) => l.source), ["run:scout"], "the line nearest to where it happened");
  // The same words from another failure are still another failure.
  logError("server", new Error("the model stopped answering"), {}, at + 10);
  assert.equal(lines().length, 2);
});

test("an error that came once leaves one line and no count", () => {
  const t0 = Date.now();
  logError("server", "once", undefined, t0);
  logError("server", "something later", undefined, t0 + 120_000);
  assert.deepEqual(lines().map((l) => [l.message, l.repeats]), [["once", undefined], ["something later", undefined]]);
});

test("reading the log writes the counts that are due", () => {
  const t0 = Date.now() - 5 * 60_000; // five minutes ago: its minute is long over
  logError("page:render", "loop", undefined, t0);
  for (let i = 1; i <= 40; i++) logError("page:render", "loop", undefined, t0 + i * 100);
  assert.equal(lines().length, 1);
  const got = recentErrors();
  assert.deepEqual(got.map((l) => [l.message, l.repeats]), [["loop", undefined], ["loop", 40]]);
  assert.deepEqual(recentErrors(1).map((l) => l.repeats), [40]);
  assert.deepEqual(recentErrors(0), []);
});

test("it never throws, whatever it's given and wherever the file is", () => {
  const circular: any = {}; circular.self = circular;
  assert.doesNotThrow(() => logError("server", circular, { circular }));
  assert.doesNotThrow(() => logError(undefined as any, Symbol("odd"), { fn: () => 1, big: 10n }));
  assert.doesNotThrow(() => logError("server", { get message() { throw new Error("trap"); } }));
  // The camp folder gone and a file in its place: nothing can be written, and nothing is thrown.
  rmSync("camp", { recursive: true, force: true });
  writeFileSync("camp", "not a folder");
  try {
    assert.doesNotThrow(() => logError("server", new Error("nowhere to write")));
    assert.deepEqual(recentErrors(), []);
  } finally { rmSync("camp", { force: true }); }
});

test("a large file keeps its newer half, and the older half goes to the archive", () => {
  for (let i = 0; i < 40; i++) logError("server", `error number ${i}`);
  assert.equal(trimErrors(), false, "small: left alone");
  assert.equal(trimErrors(500), true);
  assert.deepEqual(lines().map((l) => l.message), Array.from({ length: 20 }, (_, i) => `error number ${i + 20}`));
  const [file] = readdirSync("camp/archive/errors");
  assert.match(file, /^errors-.*\.jsonl\.gz$/);
  const old = gunzipSync(readFileSync(`camp/archive/errors/${file}`)).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).message);
  assert.deepEqual(old, Array.from({ length: 20 }, (_, i) => `error number ${i}`));
  // And it goes on being written to afterwards.
  logError("server", "after the trim");
  assert.equal(lines().at(-1).message, "after the trim");
});

test("something that failed with nobody waiting is said in the terminal and put on file", () => {
  const said: string[] = [];
  const error = console.error;
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  try { failed("scheduled jobs", new Error("the timer fell over"), { job: "brief" }); } finally { console.error = error; }
  assert.deepEqual(said, ["💥 scheduled jobs: the timer fell over"]);
  const [l] = lines();
  assert.equal(l.source, "server");
  assert.equal(l.message, "the timer fell over");
  assert.equal(l.what, "scheduled jobs");
  assert.equal(l.job, "brief");
});

test("the page's own errors: twenty a minute are taken, the rest dropped, and a new minute starts again", () => {
  const start = Date.parse("2026-03-01T10:00:00Z");
  for (let i = 0; i < 20; i++) { assert.equal(pageErrorRoom(start + i), true); countPageError(); }
  assert.equal(pageErrorRoom(start + 30_000), false);
  assert.equal(pageErrorRoom(start + 60_000), false); // a minute is counted from the first of them
  assert.equal(pageErrorRoom(start + 60_001), true);
  countPageError();
  assert.equal(pageErrorRoom(start + 60_002), true);
});
