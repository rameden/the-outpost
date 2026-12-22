// The header's "to rate" count: which finished runs still have no thumb.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("unrated");

const { recordTurn, copyTurns, allTurns } = await import("../../src/stores/threads.store.ts");
const c = await import("../../src/services/projects/conversations.service.ts");
const fb = await import("../../src/services/memory/feedback.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(() => rl.close()); // (the terminal prompt that comes with the camp would keep this process open)

const DAY = 86_400_000;
const turn = (id: string, more: object = {}) =>
  recordTurn({ thread: id, expedition: id, agent: "quartermaster", direct: false, task: `Do ${id}`, reply: "Done.", status: "done", ...more });
// A turn from the past: written with its own time, as a fork's copies are.
const past = (id: string, daysAgo: number, more: object = {}) =>
  copyTurns([{ thread: id, expedition: id, agent: "quartermaster", direct: false, task: `Do ${id}`, reply: "Done.", status: "done", time: new Date(Date.now() - daysAgo * DAY).toISOString(), ...more }]);
// Each check asks a minute further on, so it's worked out afresh even when nothing on file changed.
let asked = 0;
const unrated = () => fb.unratedRuns(Date.now() + ++asked * 60_000);

test("nothing on record: nothing to rate", () => {
  assert.deepEqual(unrated(), { count: 0 });
});

test("a finished run with no thumb counts; one that's rated, or still going, doesn't", () => {
  past("old-1", 3);
  past("old-2", 2);
  turn("going", { reply: "", status: "running" });
  assert.deepEqual(unrated(), { count: 2, latest: { expedition: "old-2", thread: "old-2" } });
  fb.giveFeedback("old-2", { rating: "up" });
  assert.deepEqual(unrated(), { count: 1, latest: { expedition: "old-1", thread: "old-1" } });
  // A thumbs-down is a rating too, and changing your mind doesn't bring it back.
  fb.giveFeedback("old-1", { rating: "down", note: "too long" });
  fb.giveFeedback("old-1", { rating: "up" });
  assert.deepEqual(unrated(), { count: 0 });
});

test("however it ended, it can be rated: stopped and failed runs count", () => {
  turn("stopped-1", { status: "stopped" });
  turn("failed-1", { status: "error", reply: "[Failed: no]" });
  const u = unrated();
  assert.equal(u.count, 2);
  assert.deepEqual(u.latest, { expedition: "failed-1", thread: "failed-1" });
  fb.giveFeedback("stopped-1", { rating: "down" });
  fb.giveFeedback("failed-1", { rating: "down" });
});

test("only the last 14 days count", () => {
  past("fortnight", 13.9);
  past("too-old", 14.1);
  past("ancient", 90);
  assert.deepEqual(unrated(), { count: 1, latest: { expedition: "fortnight", thread: "fortnight" } });
  fb.giveFeedback("fortnight", { rating: "up" });
});

test("a later turn of the same conversation is its own run, and the newest is the one to open", () => {
  past("conv", 5);
  past("conv-2", 4, { thread: "conv" });
  past("conv-3", 1, { thread: "conv", agent: "warden", aside: true, task: "@warden Review the changes made above" });
  assert.deepEqual(unrated(), { count: 3, latest: { expedition: "conv-3", thread: "conv" } });
});

test("a removed conversation's runs drop out, and a fork's copies aren't counted twice", () => {
  const fork = c.forkConversation("conv-2");
  assert.ok("thread" in fork);
  assert.equal(allTurns().filter((t) => t.thread === (fork as any).thread).length, 2, "the fork starts with copies of two runs");
  assert.equal(unrated().count, 3, "the copies aren't more runs to rate");
  // A new run in the fork is one.
  turn("in-fork", { thread: (fork as any).thread });
  assert.deepEqual(unrated(), { count: 4, latest: { expedition: "in-fork", thread: (fork as any).thread } });
  c.removeConversation("conv");
  assert.deepEqual(unrated(), { count: 1, latest: { expedition: "in-fork", thread: (fork as any).thread } });
});

test("the answer is kept until something changes", () => {
  const now = Date.now() + 10 * DAY; // (a time of its own, so no earlier check's answer is in the way)
  past("kept-1", 0);
  const a = fb.unratedRuns(now);
  assert.equal(fb.unratedRuns(now + 1), a, "asked again in the same minute: the very same answer");
  fb.giveFeedback("kept-1", { rating: "up" });
  const b = fb.unratedRuns(now);
  assert.notEqual(b, a, "a rating was given: worked out again");
  assert.equal(b.count, a.count - 1);
  turn("kept-2");
  assert.equal(fb.unratedRuns(now).count, a.count, "a run was recorded: worked out again");
});

test("the Rate page's list: every run still to rate, newest first, with what was asked and answered", () => {
  past("list-1", 2, { task: "Write the notes", reply: "Here they are." });
  past("list-2", 1);
  const runs = fb.unratedList();
  const ids = runs.map((r) => r.expedition);
  assert.equal(ids.length, fb.unratedRuns(Date.now() + ++asked * 60_000).count, "the same runs the count counts");
  assert.ok(ids.indexOf("list-2") < ids.indexOf("list-1"), "newest first");
  const one = runs.find((r) => r.expedition === "list-1")!;
  assert.deepEqual([one.task, one.reply, one.thread, one.agent], ["Write the notes", "Here they are.", "list-1", "quartermaster"]);
  assert.equal(typeof one.title, "string");
  fb.giveFeedback("list-1", { rating: "up" });
  assert.ok(!fb.unratedList().some((r) => r.expedition === "list-1"), "rated: gone from the list");
});

test("a skipped run leaves the list and the count for good, with no rating either way", () => {
  past("skip-1", 1);
  const before = unrated().count;
  fb.skipRating("skip-1");
  assert.ok(!fb.unratedList().some((r) => r.expedition === "skip-1"), "skipped: gone from the list");
  assert.equal(unrated().count, before - 1, "and from the count");
  assert.equal(fb.feedbackFor("skip-1"), undefined, "not a thumb either way");
  fb.skipRating("skip-1"); // skipping again changes nothing
  assert.equal(unrated().count, before - 1);
  assert.throws(() => fb.skipRating("no-such-run"), /isn't on record/);
});

test("skips of runs too old for the list are let go, and a skip that still counts never is", () => {
  const skips = () => readFileSync(fb.SKIPPED_PATH, "utf8").trim().split("\n").map((l) => JSON.parse(l).expedition);
  const skip = (id: string, days: number) => JSON.stringify({ time: new Date(Date.now() - days * DAY).toISOString(), expedition: id });
  past("late", 13);
  past("now", 1);
  writeFileSync(fb.SKIPPED_PATH, [skip("ancient", 59), skip("month", 31), skip("late", 0)].join("\n") + "\n");
  fb.skipRating("now");
  assert.deepEqual(skips(), ["ancient", "month", "late", "now"], "left alone until the oldest is two months old");
  past("more", 1);
  writeFileSync(fb.SKIPPED_PATH, [skip("ancient", 61), skip("month", 31), skip("fresh", 29), skip("late", 0)].join("\n") + "\n");
  fb.skipRating("more");
  assert.deepEqual(skips(), ["fresh", "late", "more"]);
  assert.ok(!fb.unratedList().some((r) => r.expedition === "late" || r.expedition === "more"), "still off the list");
});
