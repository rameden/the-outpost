// Rule evidence: written where each record is written (signals, kept notes; ratings are in
// feedback.service.test.ts), and built once from the records already on file.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("evidence");

const ev = await import("./evidence.store.ts");
const { recordSignal, noteFollowup, SIGNALS_PATH, forgetSignalsForTests } = await import("./signals.store.ts");
const { logKept } = await import("./memlog.store.ts");

const lines = () => (existsSync(ev.EVIDENCE_PATH) ? readFileSync(ev.EVIDENCE_PATH, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
beforeEach(() => {
  for (const p of [ev.EVIDENCE_PATH, SIGNALS_PATH, "camp/feedback.jsonl", "camp/memory-log.jsonl"]) rmSync(p, { force: true });
  forgetSignalsForTests();
});

test("a follow-up is evidence only when it reads as a correction; a retry always is", () => {
  const prev = { expedition: "e1", task: "Rename the settings tab to Preferences", agent: "artificer" };
  noteFollowup("Thanks, now add a test for it", prev, { project: "app" }, {}, Date.parse("2026-11-02T09:00:00Z"));
  assert.deepEqual(lines(), [], "an ordinary next request says nothing about a rule");
  noteFollowup("No, the tab is still called Settings", prev, { project: "app" }, {}, Date.parse("2026-11-02T09:05:00Z"));
  noteFollowup("Rename the settings tab to Preferences", prev, { project: "app" }, {}, Date.parse("2026-11-02T09:10:00Z"));
  assert.deepEqual(lines().map((e) => [e.kind, e.how, e.text, e.agent, e.project, e.run]), [
    ["correction", "followup", "No, the tab is still called Settings", "artificer", "app", "e1"],
    ["correction", "retry", "Rename the settings tab to Preferences", "artificer", "app", "e1"],
  ]);
  assert.equal(lines()[0].ref, "signals.jsonl@2026-11-02T09:05:00.000Z", "it finds its way back to the signal");
});

test("a steer and a stop are corrections; the other signals aren't evidence", () => {
  const at = Date.parse("2026-11-03T10:00:00Z");
  recordSignal("steered", { text: "Use the staging database, not production" }, { expedition: "e2", agent: "scout" }, at);
  recordSignal("stopped", { label: "Scout" }, { expedition: "e2", agent: "scout" }, at + 1000);
  recordSignal("undone", undefined, { expedition: "e2" }, at + 2000);
  recordSignal("plan_rejected", { text: "too broad" }, { expedition: "e2" }, at + 3000);
  recordSignal("steered", {}, { expedition: "e2" }, at + 4000); // nothing said: nothing to learn from
  assert.deepEqual(lines().map((e) => [e.how, e.text]), [["steered", "Use the staging database, not production"], ["stopped", "Stopped the run (Scout)"]]);
});

test("every note kept is evidence, pointing at its crew member or project; a tidy isn't", () => {
  logKept("agent:scout", "The docs site builds with npm run docs", "remember", "e3");
  logKept("project:app", "Migrations run before the seed script", "suggestion");
  logKept("about", "Prefers short answers", "you");
  logKept("agent:scout", "The docs site builds with npm run docs (merged)", "tidy");
  assert.deepEqual(lines().map((e) => [e.kind, e.how, e.agent, e.project, e.run]), [
    ["kept", "remember", "scout", undefined, "e3"],
    ["kept", "suggestion", undefined, "app", undefined],
    ["kept", "you", undefined, undefined, undefined],
  ]);
});

test("a project note's evidence names who wrote it; an older line with no agent reads as before", () => {
  logKept("project:app", "Migrations run before the seed script", "remember", "e4", undefined, undefined, undefined, "scout");
  logKept("project:app", "The seed script needs DATABASE_URL", "remember", "e5");
  assert.deepEqual(lines().map((e) => [e.agent, e.project, e.run]), [["scout", "app", "e4"], [undefined, "app", "e5"]]);
  // A line written before agent was kept: parsed and backfilled as it always was.
  const old = { time: "2026-10-01T10:00:00.000Z", where: "project:app", text: "Use pnpm here", how: "remember", run: "e1" };
  assert.deepEqual(ev.fromKept(old), { time: old.time, kind: "kept", how: "remember", text: "Use pnpm here", ref: `memory-log.jsonl@${old.time}`, project: "app", run: "e1" });
  assert.equal(ev.fromKept({ ...old, where: "agent:warden", agent: "scout" })?.agent, "warden", "a crew member's own note is theirs, whoever the log names");
  assert.equal(ev.fromKept({ ...old, where: "about", agent: "scout" })?.agent, undefined, "a fold into the note about you is nobody's, whoever put it forward");
});

test("a rating is evidence when it's a thumbs-down or carries a note", () => {
  const base = { time: "2026-11-04T08:00:00.000Z", expedition: "e4", agent: "scribe", task: "Draft the release notes" };
  assert.equal(ev.fromFeedback({ ...base, rating: "up" }), null);
  assert.deepEqual(ev.fromFeedback({ ...base, rating: "down" }), { time: base.time, kind: "rating", how: "down", text: 'Thumbs-down on "Draft the release notes"', agent: "scribe", run: "e4", ref: "feedback.jsonl@2026-11-04T08:00:00.000Z" });
  assert.equal(ev.fromFeedback({ ...base, rating: "up", note: "Good, but lead with the fixes next time" })!.text, "Good, but lead with the fixes next time");
});

test("a credential said in a correction is kept out of the log", () => {
  recordSignal("steered", { text: "use the key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 instead" }, { expedition: "e5" });
  assert.doesNotMatch(readFileSync(ev.EVIDENCE_PATH, "utf8"), /abcdefghijklmnop/);
});

test("the backfill builds the log from the records on file, once, in time order", () => {
  const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
  writeFileSync(SIGNALS_PATH, jsonl([
    { time: "2026-10-01T10:00:00.000Z", kind: "followup", expedition: "a", agent: "scout", detail: { correction: true, text: "That's the wrong branch" } },
    { time: "2026-10-01T10:00:00.000Z", kind: "retry", expedition: "a", agent: "scout", detail: { text: "Check out the release branch" } },
    { time: "2026-10-01T11:00:00.000Z", kind: "followup", expedition: "b", detail: { correction: false, text: "Now the tests" } },
    { time: "2026-10-02T09:00:00.000Z", kind: "stopped", expedition: "c" },
    { time: "2026-10-02T09:30:00.000Z", kind: "sent_back", expedition: "c" },
  ]));
  writeFileSync("camp/feedback.jsonl", jsonl([
    { time: "2026-10-03T12:00:00.000Z", expedition: "d", thread: "d", agent: "scribe", rating: "down", task: "Summarize the thread" },
    { time: "2026-10-03T12:05:00.000Z", expedition: "e", thread: "e", agent: "scribe", rating: "up", task: "Write the intro" },
    { time: "2026-09-30T12:05:00.000Z", expedition: "f", thread: "f", agent: "scribe", rating: "up", note: "Shorter next time", task: "Write the outro" },
  ]));
  writeFileSync("camp/memory-log.jsonl", jsonl([
    { time: "2026-10-04T08:00:00.000Z", where: "project:app", text: "Builds need Node 22", how: "remember", run: "g" },
    { time: "2026-10-04T08:01:00.000Z", where: "agent:scout", text: "Two lines merged", how: "tidy" },
  ]));
  assert.deepEqual(ev.backfillEvidence(), { correction: 3, rating: 2, kept: 1 });
  assert.deepEqual(lines().map((e) => e.time), [...lines().map((e) => e.time)].sort(), "in time order");
  assert.equal(lines()[0].text, "Shorter next time");
  assert.deepEqual(ev.backfillEvidence(), { correction: 0, rating: 0, kept: 0 }, "run again, it adds nothing");
  assert.equal(lines().length, 6);
});

test("the backfill can judge older follow-ups again by their words", () => {
  writeFileSync(SIGNALS_PATH, JSON.stringify({ time: "2026-10-06T10:00:00.000Z", kind: "followup", expedition: "i", detail: { correction: false, text: "Still not seeing the badge" } }) + "\n" +
    JSON.stringify({ time: "2026-10-06T10:01:00.000Z", kind: "followup", expedition: "j", detail: { correction: false, resume: true, text: "Still not seeing the badge" } }) + "\n");
  assert.deepEqual(ev.backfillEvidence(), { correction: 0, rating: 0, kept: 0 }, "by the mark it was given");
  assert.deepEqual(ev.backfillEvidence((t) => t.startsWith("Still not")), { correction: 1, rating: 0, kept: 0 }, "judged again; a resume never counts");
});

test("the backfill leaves alone what the hooks already wrote", () => {
  recordSignal("steered", { text: "Leave the footer alone" }, { expedition: "h" }, Date.parse("2026-10-05T10:00:00Z"));
  assert.deepEqual(ev.backfillEvidence(), { correction: 0, rating: 0, kept: 0 });
  assert.equal(lines().length, 1);
});
