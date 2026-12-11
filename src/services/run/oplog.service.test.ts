// The journal of what a task changed: which runs a reply picks up from when a crew member has had
// more than one run in a conversation, and what's left on record when the outpost closes mid-call.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, utimesSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("oplog");
const { OpJournal, journaled, journals, markCampClosing, campClosing, pruneJournals, OPS_DIR, JOURNAL_KEEP_DAYS } = await import("./oplog.service.ts");
const { runShell, rl } = await import("../../tools/tools.tool.ts");
after(() => { markCampClosing(false); rl.close(); });

const journalOf = (task: string) => `${OPS_DIR}/${task.replace(/[^\w.-]+/g, "_")}.jsonl`;
const push = { command: "git push origin main" };
const tag = { command: "git tag v2" };
// A run that made one change. It's left going: end it or abandon it.
function ran(task: string, run: string, exp: string, input: object, result: string) {
  const j = new OpJournal(task, run, undefined, exp);
  j.begin();
  const op = j.opId("bash", input);
  j.started(op, "bash"); j.done(op, "bash", result);
  return j;
}
const reused = (j: InstanceType<typeof OpJournal>, input: object) => j.priorOf(j.opId("bash", input))?.done?.result;
// The same, for a run that says what it is for (a plan step, a quest off the plan).
function ranFor(task: string, run: string, exp: string, work: { key: string; brief?: string }, input: object, result: string) {
  const j = new OpJournal(task, run, undefined, exp, work);
  j.begin();
  const op = j.opId("bash", input);
  j.started(op, "bash"); j.done(op, "bash", result);
  return j;
}

test("a quest picks up what the quest for the same plan step did, and leaves another step's for that step's quest", () => {
  // Steps 2 and 3 were the same crew member's, side by side, and the restart cut both off.
  ranFor("t-steps:artificer", "e1:q2:artificer:1", "e1", { key: "step:2" }, push, "pushed").abandon();
  ranFor("t-steps:artificer", "e1:q3:artificer:2", "e1", { key: "step:3" }, tag, "tagged").abandon();
  // Step 1 had finished, and is sent again all the same: it takes over nothing.
  const one = new OpJournal("t-steps:artificer", "e2:q1:artificer:1", "e1", "e2", { key: "step:1" });
  one.begin();
  assert.equal(reused(one, push), undefined);
  assert.equal(reused(one, tag), undefined);
  one.end(); // and its end closes nobody else's run
  const three = new OpJournal("t-steps:artificer", "e2:q3:artificer:2", "e1", "e2", { key: "step:3" });
  three.begin();
  assert.equal(reused(three, tag), "tagged");
  assert.equal(reused(three, push), undefined, "step 2's push is step 2's to reuse");
  three.end();
  const two = new OpJournal("t-steps:artificer", "e2:q2:artificer:3", "e1", "e2", { key: "step:2" });
  two.begin();
  assert.equal(reused(two, push), "pushed", "still on record after the other quests began and ended");
  two.end();
});

test("quests sent without a step share what was left for one, unless a brief matches word for word", () => {
  ranFor("t-briefs:scout", "e1:q1:scout:1", "e1", { key: "quest", brief: "aaa" }, push, "pushed").abandon();
  ranFor("t-briefs:scout", "e1:q2:scout:2", "e1", { key: "quest", brief: "bbb" }, tag, "tagged").abandon();
  const same = new OpJournal("t-briefs:scout", "e2:q1:scout:1", "e1", "e2", { key: "quest", brief: "bbb" });
  assert.equal(reused(same, tag), "tagged");
  assert.equal(reused(same, push), undefined);
  // Worded differently: nothing says which it carries on, so it is guarded by both, as it always was.
  const reworded = new OpJournal("t-briefs:scout", "e2:q2:scout:2", "e1", "e2", { key: "quest", brief: "ccc" });
  assert.equal(reused(reworded, push), "pushed");
  assert.equal(reused(reworded, tag), "tagged");
});

test("a run journaled before runs said what they were for is picked up as it always was, by whichever quest comes first", () => {
  ran("t-old:artificer", "e1:q2:artificer:1", "e1", push, "pushed").abandon();
  const first = new OpJournal("t-old:artificer", "e2:q1:artificer:1", "e1", "e2", { key: "step:1" });
  first.begin();
  assert.equal(reused(first, push), "pushed");
  first.end();
  const next = new OpJournal("t-old:artificer", "e2:q2:artificer:2", "e1", "e2", { key: "step:2" });
  assert.equal(reused(next, push), undefined, "closed with the run that took it");
  // And a run that doesn't say what it is for takes what any quest left.
  ranFor("t-old:artificer", "e3:q2:artificer:1", "e3", { key: "step:2" }, tag, "tagged").abandon();
  assert.equal(reused(new OpJournal("t-old:artificer", "e4:q1:artificer:1", "e3", "e4"), tag), "tagged");
});

test("two quests of one crew member share a journal: the one that broke off is picked up, whichever started last", () => {
  // The quest that broke off started first; the one beside it started after, and finished.
  const a = ran("t1:scribe", "e1:q1:scribe:1", "e1", push, "pushed");
  const b = ran("t1:scribe", "e1:q2:scribe:2", "e1", tag, "tagged");
  a.abandon();
  b.end();
  const next = new OpJournal("t1:scribe", "e2:q3:scribe:3", "e1", "e2");
  assert.equal(reused(next, push), "pushed", "found by its run, not by being last in the file");
  assert.equal(reused(next, tag), undefined, "the quest that finished hands nothing on");
});

test("two quests that both broke off are both picked up, and both are closed when the run that took them ends", () => {
  ran("t2:scribe", "e1:q1:scribe:1", "e1", push, "pushed").abandon();
  ran("t2:scribe", "e1:q2:scribe:2", "e1", tag, "tagged").abandon();
  const next = new OpJournal("t2:scribe", "e2:q3:scribe:3", "e1", "e2");
  assert.deepEqual([reused(next, push), reused(next, tag)], ["pushed", "tagged"]);
  next.begin(); next.end();
  // Nothing of them is handed on a second time (to a later quest of the same reply, say).
  const later = new OpJournal("t2:scribe", "e2:q4:scribe:4", "e1", "e2");
  assert.equal(reused(later, push), undefined);
  // And the journal holds nothing to keep.
  const old = new Date(Date.now() - (JOURNAL_KEEP_DAYS + 1) * 86_400_000);
  utimesSync(journalOf("t2:scribe"), old, old);
  assert.equal(pruneJournals().files, 1);
  assert.equal(existsSync(journalOf("t2:scribe")), false);
});

test("a run beside this one in the same reply doesn't hide the run they both continue; a later conversation turn does", () => {
  ran("t3:scribe", "e1:q1:scribe:1", "e1", push, "pushed").abandon();
  const beside = new OpJournal("t3:scribe", "e2:q2:scribe:2", "e1", "e2");
  beside.begin(); // still going
  const next = new OpJournal("t3:scribe", "e2:q3:scribe:3", "e1", "e2");
  assert.equal(reused(next, push), "pushed");
  beside.abandon();

  // The task moved on (another turn ran, and ended) before anyone replied to the run that broke off.
  ran("t4:scribe", "e1:q1:scribe:1", "e1", push, "pushed").abandon();
  ran("t4:scribe", "e5:q1:scribe:2", "e5", tag, "tagged").end();
  const late = new OpJournal("t4:scribe", "e6:q1:scribe:3", "e1", "e6");
  assert.equal(reused(late, push), undefined, "what it did is no longer the latest word");
});

test("a call cut off as the outpost closes is left without an outcome, so it's checked, not taken as failed", async () => {
  const shell = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: {} } }, run: async () => { throw new Error("aborted"); } };
  const outcomes = (task: string) => readFileSync(journalOf(task), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);

  const stopped = new OpJournal("t5:scribe", "e1:q1:scribe:1", undefined, "e1");
  stopped.begin();
  await assert.rejects(journaled(shell as any, stopped, () => {}).run!(push));
  assert.deepEqual(outcomes("t5:scribe"), ["run_start", "started", "done"], "a failure in the ordinary way is recorded as one");
  stopped.abandon();

  markCampClosing();
  assert.equal(campClosing(), true);
  const cut = new OpJournal("t6:scribe", "e1:q1:scribe:1", undefined, "e1");
  cut.begin();
  await assert.rejects(journaled(shell as any, cut, () => {}).run!(push));
  cut.abandon();
  markCampClosing(false);
  assert.deepEqual(outcomes("t6:scribe"), ["run_start", "started"]);
  // The run that picks it up is told to look before doing it again.
  const next = new OpJournal("t6:scribe", "e2:q1:scribe:2", "e1", "e2");
  next.begin();
  await assert.rejects(journaled(shell as any, next, () => {}).run!(push), /its outcome was never recorded/);
  next.end();
});

test("a command killed by the outpost closing comes back in words, not a throw, and is still left without an outcome; one that finished first is on record", async () => {
  const stop = new AbortController();
  const shell = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: {} } }, run: (input: any) => runShell(input.command, { signal: stop.signal, cwd: process.cwd() }) };
  const first = { command: "touch first.txt && echo made" };
  const long = { command: "touch half.txt && sleep 20 && touch whole.txt" };
  assert.ok(journals("bash", first) && journals("bash", long));
  const kinds = (task: string) => readFileSync(journalOf(task), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);

  const j = new OpJournal("t7:scribe", "e1:q1:scribe:1", undefined, "e1");
  j.begin();
  const tool = journaled(shell as any, j, () => {});
  assert.equal(await tool.run!(first), "made");
  // The outpost closes while the long one is going: the flag is set, then the run is stopped (queue.service.ts closeQueue).
  const going = tool.run!(long);
  for (let i = 0; i < 200 && !existsSync("half.txt"); i++) await new Promise((ok) => setTimeout(ok, 25));
  markCampClosing();
  stop.abort();
  const said = await going;
  assert.match(String(said), /^Stopped by the user\./, "bash answers, it doesn't throw");
  j.abandon();
  markCampClosing(false);
  assert.equal(existsSync("whole.txt"), false);
  assert.deepEqual(kinds("t7:scribe"), ["run_start", "started", "done", "started"], "the cut-off call has no outcome");

  // The run that picks it up after the restart: the finished call is reused, the cut-off one is to be checked.
  const notices: string[] = [];
  const next = new OpJournal("t7:scribe", "e2:q1:scribe:2", "e1", "e2");
  next.begin();
  const again = journaled(shell as any, next, (t) => notices.push(t));
  assert.match(String(await again.run!(first)), /^\[Recorded result reused[^\n]*\]\nmade$/);
  await assert.rejects(again.run!(long), (err: Error) => /its outcome was never recorded/.test(err.message) && !/Stopped by the user|Recorded result reused/.test(err.message));
  assert.match(notices.at(-1)!, /whether it took effect isn't known/);
  assert.equal(existsSync("whole.txt"), false, "not run again");
  next.end();
});

test("tickets and calendar changes are journaled, so a resumed run doesn't file or add them twice; reads still run afresh", async () => {
  for (const [name, change, read] of [
    ["tickets", { action: "create", title: "Bug" }, { action: "list" }],
    ["calendar", { action: "add", summary: "Standup", start: "2026-12-06T09:00" }, { action: "events" }],
  ] as const) {
    let calls = 0;
    const tool = { def: { name, description: name, input_schema: { type: "object" as const, properties: {} } }, run: async () => `made ${++calls}` };
    const task = `t-${name}:scribe`;
    const first = new OpJournal(task, "e1:q1:scribe:1", undefined, "e1");
    first.begin();
    assert.equal(await journaled(tool as any, first, () => {}).run!(change), "made 1");
    first.abandon();
    const next = new OpJournal(task, "e2:q1:scribe:2", "e1", "e2");
    next.begin();
    const notes: string[] = [];
    const again = await journaled(tool as any, next, (t) => notes.push(t)).run!(change);
    assert.equal(calls, 1, `${name}: the change isn't made a second time`);
    assert.match(String(again), /Recorded result reused[\s\S]*made 1/);
    assert.equal(notes.length, 1);
    await journaled(tool as any, next, () => {}).run!(read);
    assert.equal(calls, 2, `${name}: a read isn't journaled`);
    next.end();
  }
});

test("background processes are never replayed: a resumed run starts them again, and the process tools run afresh", async () => {
  const start = { command: "npm run dev", background: true };
  assert.equal(journals("bash", start), false);
  assert.equal(journals("bash", { command: "npm run dev" }), true, "the same command in the foreground still is");
  for (const name of ["process_output", "process_input", "process_wait", "process_stop", "process_list"]) assert.equal(journals(name, { id: "p1" }), false, name);
  let calls = 0;
  const bash = { def: { name: "bash", description: "bash", input_schema: { type: "object" as const, properties: {} } }, run: async () => `Started p${++calls}` };
  const first = new OpJournal("t-bg:artificer", "e1:q1:artificer:1", undefined, "e1");
  first.begin();
  assert.equal(await journaled(bash as any, first, () => {}).run!(start), "Started p1");
  first.abandon();
  const next = new OpJournal("t-bg:artificer", "e2:q1:artificer:2", "e1", "e2");
  next.begin();
  const notes: string[] = [];
  assert.equal(await journaled(bash as any, next, (t) => notes.push(t)).run!(start), "Started p2", "started again, not handed the old one");
  assert.deepEqual(notes, []);
  next.end();
});

test("what a broken-off run did is carried through any number of runs that pick it up and break off in turn", async () => {
  const done: string[] = [];
  const bash = { def: { name: "bash", description: "bash", input_schema: { type: "object" as const, properties: {} } }, run: async (input: any) => { done.push(input.command); return `ran ${input.command}`; } };
  const pr = { command: "gh pr create --fill" };
  const cut = { command: "git push origin feature" };
  // Run 1 pushes, starts a second push that the outpost cuts off, and breaks off.
  const one = new OpJournal("t-chain:scribe", "e1:q1:scribe:1", undefined, "e1");
  one.begin();
  await journaled(bash as any, one, () => {}).run!(push);
  one.started(one.opId("bash", cut), "bash");
  one.abandon();
  // Run 2 picks it up, opens the pull request, and breaks off before it gets back to the push.
  const two = new OpJournal("t-chain:scribe", "e2:q1:scribe:2", "e1", "e2");
  two.begin();
  await journaled(bash as any, two, () => {}).run!(pr);
  two.abandon();
  // Runs 3 and 4 pick that up and break off having done nothing; run 5 picks it up and redoes it all.
  for (const [n, from] of [[3, "e2"], [4, "e3"]] as const) {
    const j = new OpJournal("t-chain:scribe", `e${n}:q1:scribe:${n}`, from, `e${n}`);
    j.begin(); j.abandon();
  }
  const five = new OpJournal("t-chain:scribe", "e5:q1:scribe:5", "e4", "e5");
  five.begin();
  const again = journaled(bash as any, five, () => {});
  assert.match(String(await again.run!(push)), /Recorded result reused[\s\S]*ran git push origin main/, "run 1's push isn't made again");
  assert.match(String(await again.run!(pr)), /Recorded result reused[\s\S]*ran gh pr create/, "run 2's pull request isn't opened again");
  await assert.rejects(again.run!(cut), /its outcome was never recorded/, "run 1's cut-off push is still to be checked");
  assert.deepEqual(done, [push.command, pr.command]);
  five.end();
});

test("a run that picked up and broke off before it got to the work leaves that work's journal run to the run after it", () => {
  // e1 broke off with steps 2 and 3 out. e2 picked it up, sent step 3 again and broke off before
  // it sent step 2 again. (Its step 3 run starts after e1's step 2 run: as one line of work with
  // e1, it doesn't overtake it.)
  ranFor("t-twice:artificer", "e1:q2:artificer:1", "e1", { key: "step:2" }, push, "pushed").abandon();
  ranFor("t-twice:artificer", "e1:q3:artificer:2", "e1", { key: "step:3" }, tag, "tagged").abandon();
  const three = new OpJournal("t-twice:artificer", "e2:q3:artificer:1", "e1", "e2", { key: "step:3" });
  three.begin(); three.abandon();
  // A reply to e2 alone finds nothing of step 2's.
  assert.equal(reused(new OpJournal("t-twice:artificer", "e3:q2:artificer:1", "e2", "e3", { key: "step:2" }), push), undefined, "the gap");
  // e3 carries on e2 and, through it, e1.
  const two = new OpJournal("t-twice:artificer", "e3:q2:artificer:2", ["e2", "e1"], "e3", { key: "step:2" });
  assert.equal(reused(two, push), "pushed");
  const again = new OpJournal("t-twice:artificer", "e3:q3:artificer:3", ["e2", "e1"], "e3", { key: "step:3" });
  assert.equal(reused(again, tag), "tagged", "step 3's, carried on by e2");
  two.begin(); two.end(); again.begin(); again.end();
  // Once they ended, nothing of the line is left to pick up.
  assert.equal(reused(new OpJournal("t-twice:artificer", "e4:q2:artificer:1", ["e3", "e2", "e1"], "e4", { key: "step:2" }), push), undefined);

  // A run outside the line still overtakes: the task moved on before anyone came back.
  ranFor("t-moved:artificer", "e1:q2:artificer:1", "e1", { key: "step:2" }, push, "pushed").abandon();
  ranFor("t-moved:artificer", "e7:q1:artificer:1", "e7", { key: "quest" }, tag, "tagged").end();
  assert.equal(reused(new OpJournal("t-moved:artificer", "e8:q2:artificer:1", ["e2", "e1"], "e8", { key: "step:2" }), push), undefined);
});
