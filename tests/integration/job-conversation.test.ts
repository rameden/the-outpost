// A job set to "the same conversation each run": its runs are replies in one conversation, which
// carries what a run has to go on. Delete that conversation, or move it out of the job's project,
// and the next run starts another. However many runs it has had, what a run is given stays a
// bounded size. Against the fake API.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("job-conversation");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "NOTHING_NEW" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;

const { saveJobs, loadJobs } = await import("../../src/services/jobs/jobs.service.ts");
const { runJob, jobBrief, jobConversation } = await import("../../src/services/jobs/scheduler.service.ts");
const { allTurns, recordTurn, threadFor } = await import("../../src/stores/threads.store.ts");
const { history, addProject, moveConversation, removeConversation, GENERAL } = await import("../../src/services/projects/conversations.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

type Job = ReturnType<typeof loadJobs>[number];
const job = (name: string, more: Partial<Job> = {}): Job => ({ name, schedule: "every 1h", task: `do ${name}`, created: "2026-01-01T00:00:00.000Z", enabled: true, ...more });
const held = (name: string) => loadJobs().find((j) => j.name === name)!;
const asked = () => api.seen.filter((s) => whoAsks(s.body) === "Quartermaster");
const given = (n: number) => JSON.stringify(asked()[n]!.body);
// Whether a run was handed a conversation to carry on (threads.store.ts writes it under this heading).
const carriedOn = (n: number) => given(n).includes("## This conversation so far");
const turnsOf = (thread: string) => allTurns().filter((t) => t.thread === thread);
const listed = (thread: string) => history().conversations.find((c) => c.id === thread);

beforeEach(() => { api.seen.length = 0; script = () => ({ text: "NOTHING_NEW" }); saveJobs([]); });

test("two runs of a job that keeps one conversation land in it, the second as a reply to the first", async () => {
  saveJobs([job("log", { task: "Carry the research on.", conversation: "same" })]);
  script = () => ({ text: "First pass: read the two papers." });
  await runJob(held("log"));
  const thread = held("log").thread!;
  assert.ok(thread, "the first run starts the conversation and the job remembers it");
  assert.deepEqual(turnsOf(thread).map((t) => [t.task, t.reply, t.status, t.by]), [["Carry the research on.", "First pass: read the two papers.", "done", "job:log"]]);
  assert.equal(listed(thread)?.title, "log (scheduled job)");
  assert.equal(carriedOn(0), false);

  script = () => ({ text: "Second pass: wrote the summary." });
  await runJob(held("log"));
  assert.equal(held("log").thread, thread, "still the one conversation");
  assert.deepEqual(turnsOf(thread).map((t) => t.reply), ["First pass: read the two papers.", "Second pass: wrote the summary."]);
  assert.equal(history().conversations.length, 1);
  // What the second run was given: the conversation, and the usual word on staying quiet.
  assert.equal(carriedOn(1), true);
  assert.match(given(1), /First pass: read the two papers\./);
  assert.match(given(1), /all happen in one conversation/);
  assert.match(given(1), /NOTHING_NEW/);
  assert.doesNotMatch(given(1), /What you reported last time/, "the report is in the conversation already");
  // The reports themselves are as they ever were.
  assert.equal(held("log").lastReport, "Second pass: wrote the summary.");

  // A quiet run is a turn too; the run after it is reminded of the last real report.
  script = () => ({ text: "NOTHING_NEW" });
  await runJob(held("log"));
  await runJob(held("log"));
  assert.equal(turnsOf(thread).length, 4);
  assert.match(given(3), /What you reported last time/);
});

test("a job that runs in a new conversation each run leaves no conversation behind", async () => {
  saveJobs([job("plain")]);
  const before = allTurns().length;
  script = () => ({ text: "Something to say." });
  await runJob(held("plain"));
  await runJob(held("plain"));
  assert.equal(allTurns().length, before);
  assert.equal(held("plain").thread, undefined);
  assert.match(given(1), /What you reported last time/);
  assert.equal(carriedOn(1), false);
});

test("a deleted conversation, or one moved out of the job's project, is replaced by a new one", async () => {
  const mine = addProject("Research").id, other = addProject("Elsewhere").id;
  saveJobs([job("digest", { conversation: "same", project: mine })]);
  script = () => ({ text: "Report one." });
  await runJob(held("digest"));
  const first = held("digest").thread!;
  assert.equal(listed(first)?.project, mine, "filed in the job's project");
  assert.equal(jobConversation(held("digest"))?.thread, first);

  removeConversation(first);
  assert.equal(jobConversation(held("digest")), null);
  script = () => ({ text: "Report two." });
  await runJob(held("digest"));
  const second = held("digest").thread!;
  assert.notEqual(second, first);
  assert.equal(turnsOf(second).length, 1);
  assert.equal(listed(second)?.project, mine);
  assert.match(given(1), /What you reported last time/, "a new conversation starts from the last report, as any job does");

  moveConversation(second, other);
  assert.equal(jobConversation(held("digest")), null);
  await runJob(held("digest"));
  const third = held("digest").thread!;
  assert.notEqual(third, second);
  assert.equal(listed(second)?.project, other, "the one you moved stays where you put it");
  assert.equal(turnsOf(second).length, 1);
  assert.equal(listed(third)?.project, mine);

  // You answering in it yourself doesn't end it: the next run replies to what you said.
  recordTurn({ thread: third, expedition: "typed", agent: "quartermaster", direct: false, task: "Shorter next time, please.", reply: "Will do.", status: "done" });
  assert.deepEqual(jobConversation(held("digest")), { thread: third, replyTo: "typed", reported: false });

  // A job with no project keeps its conversation in General.
  saveJobs([job("loose", { conversation: "same", project: "gone-project" })]);
  await runJob(held("loose"));
  assert.equal(listed(held("loose").thread!)?.project, GENERAL);
  assert.ok(jobConversation(held("loose")), "a project that has gone doesn't cost the job its conversation");
});

test("a job with 50 runs behind it still fits: what a run is given doesn't grow with the count", () => {
  const report = (n: number) => `Run ${n}. ${"All the detail of what was found this time. ".repeat(80)}`; // ~3,500 characters
  const task = "Carry the research on, and say what's new.";
  const size = (runs: number) => {
    const thread = `long-${runs}`;
    for (let n = 1; n <= runs; n++) recordTurn({ thread, expedition: `${thread}-${n}`, agent: "quartermaster", direct: false, task, reply: report(n), status: "done", by: "job:long" });
    const carried = threadFor(`${thread}-${runs}`)!;
    const brief = jobBrief(job("long", { task, conversation: "same", thread, lastReport: report(runs).slice(0, 3000) }), { continues: { reported: true } });
    return { carried, total: carried.history.length + brief.length };
  };
  const at50 = size(50);
  assert.equal(at50.carried.turns, 50);
  assert.ok(at50.total < 45_000, `a run after 50 is given ${at50.total} characters`);
  assert.match(at50.carried.history, /earlier exchanges left out for length/);
  assert.match(at50.carried.history, /Run 50\./, "the latest run is there whole");
  assert.match(at50.carried.history, /Run 49\./);
  assert.doesNotMatch(at50.carried.history, /Run 1\. /);
  const at200 = size(200);
  assert.ok(at200.total < 45_000 && Math.abs(at200.total - at50.total) < 2_000, "and no more after 200");
});
