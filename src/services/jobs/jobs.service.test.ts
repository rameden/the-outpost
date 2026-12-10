// Where a job's runs happen: a new conversation each run (what a job does when nothing says
// otherwise, so every job written before the setting) or the same conversation each run.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("jobs-service");
const { saveJobs, loadJobs, jobExtras, saveJobByHand, scheduleJob, describeJobs, sameConversation, JOBS_PATH } = await import("./jobs.service.ts");
const { setAsker } = await import("../run/ask.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());

const held = (name: string) => loadJobs().find((j) => j.name === name)!;
beforeEach(() => saveJobs([]));

test("a job from before the setting runs in a new conversation each run", () => {
  writeFileSync(JOBS_PATH, JSON.stringify([{ name: "old", schedule: "every 1h", task: "Look around.", created: "2026-01-01T00:00:00.000Z", enabled: true, lastReport: "all quiet" }]));
  const old = held("old");
  assert.equal(old.conversation, undefined);
  assert.equal(sameConversation(old), false);
  assert.doesNotMatch(describeJobs(), /same conversation/);
  // Saving it again from the form, which sends "each", leaves nothing behind either.
  saveJobByHand({ name: "old", schedule: "every 1h", task: "Look around.", conversation: "each" });
  assert.equal(held("old").conversation, undefined);
  assert.equal(held("old").lastReport, "all quiet");
});

test("the setting is read wherever a job is written, and anything else is turned down", () => {
  assert.deepEqual(jobExtras({ conversation: "same" }, "a", []), { conversation: "same" });
  assert.deepEqual(jobExtras({ conversation: "each" }, "a", []), {}, "the default isn't written down");
  assert.deepEqual(jobExtras({ conversation: "" }, "a", []), {});
  assert.match((jobExtras({ conversation: "always" }, "a", []) as { error: string }).error, /'each'.*'same'/);
  assert.match((jobExtras({ conversation: "same", script: "date", noAgent: true }, "a", []) as { error: string }).error, /no conversation to continue/);
  assert.equal(sameConversation({ conversation: "same" }), true);
  assert.equal(sameConversation({ conversation: "same", noAgent: true }), false, "a job that is only its script has no conversation");
});

test("an edit keeps the conversation a job continues, until it's set back to a new one each run", () => {
  saveJobByHand({ name: "log", schedule: "every 1h", task: "Keep the log.", conversation: "same" });
  assert.equal(held("log").conversation, "same");
  assert.equal(held("log").thread, undefined, "its first run is what starts the conversation");
  assert.match(describeJobs(), /every run in the same conversation/);
  saveJobs(loadJobs().map((j) => ({ ...j, thread: "run-1" })));
  saveJobByHand({ name: "log", schedule: "every 2h", task: "Keep the log, briefly.", conversation: "same" });
  assert.deepEqual([held("log").schedule, held("log").conversation, held("log").thread], ["every 2h", "same", "run-1"]);
  saveJobByHand({ name: "log", schedule: "every 2h", task: "Keep the log, briefly.", conversation: "each" });
  assert.deepEqual([held("log").conversation, held("log").thread], [undefined, undefined]);
});

test("schedule_job takes the setting, and the card says so", async () => {
  const cards: string[] = [];
  setAsker(async (q) => { cards.push(q.body); return "y"; });
  assert.match(String(await scheduleJob.run!({ name: "log", schedule: "daily 08:00", task: "Carry the research on.", conversation: "same" })), /^Scheduled "log"/);
  assert.match(cards.at(-1)!, /Every run is a reply in the same conversation/);
  assert.equal(held("log").conversation, "same");
  assert.match(String(await scheduleJob.run!({ name: "plain", schedule: "daily 08:00", task: "Say hello." })), /^Scheduled "plain"/);
  assert.doesNotMatch(cards.at(-1)!, /same conversation/);
  assert.equal(held("plain").conversation, undefined);
  assert.match(String(await scheduleJob.run!({ name: "bad", schedule: "daily 08:00", task: "x", conversation: "forever" })), /'each'.*'same'/);
  assert.equal(cards.length, 2, "turned down before you're asked");
  const def = scheduleJob.def as { input_schema: { properties: Record<string, { enum?: string[] }> } };
  assert.deepEqual(def.input_schema.properties.conversation?.enum, ["each", "same"]);
});
