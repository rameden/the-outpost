// The journal of what a task changed: which runs a reply picks up from when a crew member has had
// more than one run in a conversation, and what's left on record when the outpost closes mid-call.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, utimesSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("oplog");
const { OpJournal, journaled, journals, verifies, markCampClosing, campClosing, pruneJournals, endRunsOf, OPS_DIR, JOURNAL_KEEP_DAYS, upTime } = await import("./oplog.service.ts");
const { runShell, rl } = await import("../../tools/tools.tool.ts");
after(() => { markCampClosing(false); rl.close(); });
// The outpost-closing flag is put back after every test: left set by one that failed part-way, every
// journaled call in the tests after it would be taken as cut off, and they'd fail with it.
afterEach(() => markCampClosing(false));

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

test("a run you stopped stays open for its Resume, but its journal isn't kept for ever: it goes once it has sat untouched for the keeping time, on the outpost's clock", () => {
  const old = new Date(Date.now() - (JOURNAL_KEEP_DAYS + 1) * 86_400_000);
  // One that broke off part-way through its changes is what a reply picks up from, however long after.
  ran("t-brk:scribe", "e1:q1:scribe:1", "e1", push, "pushed").abandon();
  // One you stopped is picked up the same way while it is here…
  ran("t-stp:scribe", "e1:q1:scribe:1", "e1", push, "pushed").abandon(true);
  assert.equal(reused(new OpJournal("t-stp:scribe", "e2:q1:scribe:2", "e1", "e2"), push), "pushed");
  // …and not removed while it's fresh.
  assert.equal(pruneJournals().files, 0);
  utimesSync(journalOf("t-brk:scribe"), old, old);
  utimesSync(journalOf("t-stp:scribe"), old, old);
  assert.equal(pruneJournals().files, 0, "a file's date alone doesn't say the keeping time has passed");
  assert.equal(pruneJournals(Date.now(), upTime() + (JOURNAL_KEEP_DAYS + 1) * 86_400_000).files, 1);
  assert.equal(existsSync(journalOf("t-brk:scribe")), true, "the one that broke off is never removed");
  assert.equal(existsSync(journalOf("t-stp:scribe")), false, "the one you stopped and never resumed is");
  // A journal holding both keeps both: the run that broke off still has something to hand on.
  ran("t-mix:scribe", "e1:q1:scribe:1", "e1", push, "pushed").abandon(true);
  ran("t-mix:scribe", "e1:q2:scribe:2", "e1", tag, "tagged").abandon();
  utimesSync(journalOf("t-mix:scribe"), old, old);
  assert.equal(pruneJournals().files, 0);
});

test("what runs left is let go of: their open runs are ended in every journal of the conversation, and no other's", () => {
  ran("t-go:scribe", "e1:q1:scribe:1", "e1", push, "pushed").abandon(true);
  ran("t-go:artificer", "e1:q2:artificer:1", "e1", tag, "tagged").abandon(true);
  ran("t-go:artificer", "e9:q1:artificer:2", "e9", push, "pushed").abandon(); // another run's, in the same journal
  ran("t-go-too:scribe", "e1:q1:scribe:1", "e1", push, "pushed").abandon(true); // another conversation's
  const going = ran("t-go:scout", "e1:q3:scout:1", "e1", push, "pushed"); // one of its runs is still going
  endRunsOf("t-go", ["e1"]);
  assert.equal(reused(new OpJournal("t-go:scribe", "e2:q1:scribe:2", "e1", "e2"), push), undefined);
  assert.equal(reused(new OpJournal("t-go:artificer", "e2:q2:artificer:3", "e1", "e2"), tag), undefined);
  assert.equal(reused(new OpJournal("t-go:artificer", "e10:q1:artificer:4", "e9", "e10"), push), "pushed", "e9's run is still e9's reply's to pick up");
  assert.equal(reused(new OpJournal("t-go-too:scribe", "e2:q1:scribe:2", "e1", "e2"), push), "pushed");
  going.abandon();
  assert.equal(reused(new OpJournal("t-go:scout", "e2:q3:scout:2", "e1", "e2"), push), "pushed", "a run that was going is left alone");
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

test("F4: a call cut off by your Stop is left without an outcome as well, so its Resume checks it; one that finished before the Stop is on record", async () => {
  const { withExpedition } = await import("./context.service.ts");
  const stop = new AbortController();
  const shell = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: {} } }, run: (input: any) => runShell(input.command, { signal: stop.signal, cwd: process.cwd() }) };
  const first = { command: "touch f4-first.txt && echo made" };
  const long = { command: "touch f4-half.txt && sleep 20 && touch f4-whole.txt" };
  const kinds = (task: string) => readFileSync(journalOf(task), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);

  const j = new OpJournal("t-f4:scribe", "e1:q1:scribe:1", undefined, "e1");
  await withExpedition({ id: "e1", signal: stop.signal }, async () => {
    j.begin();
    const tool = journaled(shell as any, j, () => {});
    assert.equal(await tool.run!(first), "made");
    // You press Stop while the long one is going. The outpost isn't closing.
    const going = tool.run!(long);
    for (let i = 0; i < 200 && !existsSync("f4-half.txt"); i++) await new Promise((ok) => setTimeout(ok, 25));
    stop.abort();
    assert.match(String(await going), /^Stopped by the user\./);
    j.abandon(true);
  });
  assert.equal(campClosing(), false);
  assert.deepEqual(kinds("t-f4:scribe"), ["run_start", "started", "done", "started", "run_stopped"], "the cut-off call has no outcome, and the run is marked as stopped by you");

  // Resume: the finished call is reused, the cut-off one is to be checked, and it isn't run again.
  const notices: string[] = [];
  const next = new OpJournal("t-f4:scribe", "e2:q1:scribe:2", "e1", "e2");
  next.begin();
  const again = journaled(shell as any, next, (t) => notices.push(t));
  assert.match(String(await again.run!(first)), /^\[Recorded result reused[^\n]*\]\nmade$/);
  await assert.rejects(again.run!(long), /its outcome was never recorded/);
  assert.match(notices.at(-1)!, /whether it took effect isn't known/);
  assert.equal(existsSync("f4-whole.txt"), false, "not run again");
  next.end();
});

test("F4: a call whose card your Stop answered never ran, so its Resume asks again instead of holding it back", async () => {
  const { withExpedition } = await import("./context.service.ts");
  const stop = new AbortController();
  let ran = 0, cards = 0;
  // A tool that asks first, as bash does: Stop answers its card "n", and it says it was refused.
  const asks = { def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: {} } },
    run: async (_input: any, ctx: any) => { cards++; if (stop.signal.aborted) { ctx?.refused?.(); return "The user declined to run this command."; } ran++; return "pushed"; } };
  const kinds = (task: string) => readFileSync(journalOf(task), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);

  const j = new OpJournal("t-f4-card:scribe", "e1:q1:scribe:1", undefined, "e1");
  await withExpedition({ id: "e1", signal: stop.signal }, async () => {
    j.begin();
    stop.abort();
    assert.match(String(await journaled(asks as any, j, () => {}).run!(push)), /declined/);
    j.abandon(true);
  });
  assert.deepEqual(kinds("t-f4-card:scribe"), ["run_start", "started", "not_run", "run_stopped"]);
  const counts = j.callCounts();

  const next = new OpJournal("t-f4-card:scribe", "e2:q1:scribe:2", "e1", "e2");
  next.begin();
  next.seedCounts(counts.map(([k]) => [k, 0]));
  const fresh = { ...asks, run: async () => { cards++; ran++; return "pushed"; } };
  assert.equal(await journaled(fresh as any, next, () => {}).run!(push), "pushed");
  assert.deepEqual([cards, ran], [2, 1], "asked again, and run once");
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

test("a wiki append is journaled, so a resumed run doesn't add the entry twice; a replace isn't, since a repeat leaves the same page (O6)", () => {
  const entry = { section: "notes", page: "p", summary: "s", content: "c", sources: ["x"] };
  assert.ok(journals("wiki_write", entry), "append is the default");
  assert.ok(journals("wiki_write", { ...entry, mode: "append" }));
  assert.ok(!journals("wiki_write", { ...entry, mode: "replace" }));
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

// ---------- Under repeated failure ----------
// Every journaled tool, broken off at each point a call can be in, and picked up three times in a
// row: what it changes outside must change at most once, and each run that doesn't redo a call
// says so. The tools are stand-ins: what matters is the name (journals() decides by it) and an
// effect counted outside the run, as a remote would count pushes or comments.
const { JOURNALED } = await import("./oplog.service.ts");
const { writeFileSync, statSync } = await import("node:fs");

// A change for each journaled tool (tickets and calendar journal only their changes).
const CHANGES: Record<string, object> = {
  tickets: { action: "create", title: "Login fails" },
  calendar: { action: "add", summary: "Standup", start: "2026-12-12T09:00" },
  bash: { command: "gh pr create --fill" },
  write_file: { path: "notes.md", content: "hello" },
  edit_file: { path: "notes.md", old_string: "hello", new_string: "hi" },
  post_review: { number: 7, event: "COMMENT", body: "Looks fine" },
  describe_pull_request: { number: 7 },
  jira_write: { action: "comment", key: "MP-558", body: "Done in main" },
  generate_image: { prompt: "a fox", path: "fox.png" },
  browser_click: { ref: "ref_12" },
  browser_type: { ref: "ref_5", text: "hello" },
  browser_key: { key: "Enter" },
  figma_comment: { file: "abc", message: "Spacing is off" },
  bug_report_replay: { id: "r1" },
  wiki_write: { section: "notes", page: "release-steps", summary: "Releases", content: "Tag first.", sources: ["docs/release.md"] },
};
// Where a run breaks off, as a crash leaves it.
const STAGES = ["before started", "after started", "after the effect", "after done"] as const;
type Stage = (typeof STAGES)[number];
type Journal = InstanceType<typeof OpJournal>;

// Something outside the run, made by one tool: it counts its effects, and a call can be held at a
// stage forever (the outpost died there: the promise never settles, nothing more is written).
// journalAs: a tool not in JOURNALED that says what its calls are known by (an MCP connector's).
function outside(name: string, o: { reconcile?: boolean; journalAs?: string } = {}) {
  const s = { effects: 0, hold: null as null | "before" | "after" };
  const never = new Promise<never>(() => {});
  const tool: any = {
    def: { name, description: name, input_schema: { type: "object" as const, properties: {} } },
    run: async () => {
      if (s.hold === "before") return never;
      s.effects++;
      if (s.hold === "after") return never;
      return `${name} made change ${s.effects}`;
    },
  };
  // A tool that can look for its own effect (generate_image looks for the file it would have written).
  if (o.reconcile) tool.reconcile = async () => (s.effects ? { state: "done", result: `${name} made change ${s.effects}` } : { state: "not_done" });
  if (o.journalAs) tool.journalAs = o.journalAs;
  return { s, tool };
}
const tick = () => new Promise((ok) => setImmediate(ok));

// The crew as it's told to act: it makes the call; told the outcome isn't known, it looks (here,
// at the effect count) and makes the call again only if nothing was done. (Told so again, because
// a retry of an earlier run was cut off as well, it looks again.)
async function crewCalls(tool: ReturnType<typeof journaled>, input: object, s: { effects: number }): Promise<string> {
  for (;;) {
    try {
      return String(await tool.run!(input));
    } catch (err: any) {
      if (!/its outcome was never recorded/.test(err.message)) return `failed: ${err.message}`;
      if (s.effects > 0) return "checked: it had taken effect";
    }
  }
}

// One run of the crew member: picks up the run before (if any), makes the call, and breaks off at
// the stage given (or finishes). seed: the call counts its transcript held when it was last saved.
// call: false for a crew member whose restored transcript already has the call's answer, so it
// doesn't ask for it again.
async function oneRun(task: string, n: number, name: string, input: object, out: ReturnType<typeof outside>, stage: Stage | "finish", seed: [string, number][], call = true) {
  const j: Journal = new OpJournal(task, `e${n}:q1:scribe:${n}`, n > 1 ? `e${n - 1}` : undefined, `e${n}`);
  j.begin();
  j.seedCounts(seed);
  const saved = j.callCounts(); // the transcript as saved with the call asked for, before its result
  const notices: string[] = [];
  const tool = journaled(out.tool, j, (t) => notices.push(t));
  if (stage === "before started" || !call) { if (stage === "finish") j.end(); else j.abandon(); return { notices, saved, said: undefined, after: saved }; }
  out.s.hold = stage === "after started" ? "before" : stage === "after the effect" ? "after" : null;
  let said: string | undefined;
  const going = crewCalls(tool, input, out.s).then((t) => { said = t; });
  if (out.s.hold) { for (let i = 0; i < 5; i++) await tick(); } else await going; // held: it never comes back
  out.s.hold = null;
  const after = j.callCounts(); // the transcript as saved once the call's answer is in it
  if (stage === "finish") j.end(); else j.abandon();
  return { notices, saved, said, after };
}

test("the matrix covers every journaled tool", () => {
  assert.deepEqual(Object.keys(CHANGES).sort(), [...JOURNALED].sort(), "a tool added to JOURNALED needs a change here");
  for (const [name, input] of Object.entries(CHANGES)) assert.ok(journals(name, input), name);
});

// answered: whether a run that was handed an answer (reused, or "not run: check first") had its
// transcript saved with that answer in it before it broke off.
async function brokenOff(name: string, input: object, stage: Stage, answered: boolean, o: { reconcile?: boolean; journalAs?: string } = {}) {
  const out = outside(name, o);
  const task = `t-m-${stage.replace(/\s+/g, "-")}-${answered ? "saved" : "lost"}-${name}${o.reconcile ? "-r" : ""}:scribe`;
  let seed: [string, number][] = [];
  let known = false; // a transcript saved with the call's answer in it
  const told: string[] = [];
  // Run 1 breaks off; runs 2 to 4 pick it up and break off at the same point; run 5 finishes.
  for (let n = 1; n <= 4; n++) {
    const r = await oneRun(task, n, name, input, out, stage, seed, !known);
    told.push(...r.notices);
    if (!known) seed = answered && r.said !== undefined ? r.after : r.saved;
    known ||= answered && r.said !== undefined;
  }
  const last = await oneRun(task, 5, name, input, out, "finish", seed, !known);
  told.push(...last.notices);
  return { effects: out.s.effects, told, last };
}

for (const stage of ["before started", "after started", "after done"] as const) {
  test(`every journaled tool broken off ${stage}, three times in a row: the change is made at most once, and what wasn't redone is said`, async () => {
    for (const [name, input] of Object.entries(CHANGES)) {
      // after done: each run breaks off before its transcript is saved with the reused answer, so
      // the next one is asked for the same call again under the same id.
      const { effects, told, last } = await brokenOff(name, input, stage, false);
      assert.equal(effects, 1, `${name} broken off ${stage}: made once, and only once`);
      if (stage === "after done") {
        assert.match(last.said!, /Recorded result reused[\s\S]*made change 1/, `${name}: the last run is handed what was done`);
        assert.equal(told.filter((t) => /isn't run a second time/.test(t)).length, 4, `${name}: each run after the first says it didn't redo it`);
      }
      if (stage === "after started") assert.ok(told.some((t) => /whether it took effect isn't known/.test(t)), `${name}: the run says it held the call back`);
    }
  });
}

test("every journaled tool broken off after its effect, picked up three times, each run saving its answer before it breaks off: made once", async () => {
  for (const [name, input] of Object.entries(CHANGES)) {
    const { effects, told, last } = await brokenOff(name, input, "after the effect", true);
    assert.equal(effects, 1, `${name}: made once`);
    assert.equal(told.filter((t) => /whether it took effect isn't known/.test(t)).length, 1, `${name}: held back and said so`);
    assert.equal(last.said, undefined, "nothing left to call: the transcript has the answer");
  }
});

test("a tool that can look for its own effect settles a call broken off after it, however often the run breaks off", async () => {
  for (const answered of [true, false]) {
    const { effects, told } = await brokenOff("generate_image", CHANGES.generate_image, "after the effect", answered, { reconcile: true });
    assert.equal(effects, 1);
    assert.ok(told.some((t) => /confirmed to have taken effect/.test(t)));
  }
});

// ---------- A call held back, and the runs after it (O2) ----------
// A call with no outcome on record is never run under its own id. What runs is the next call like
// it, and only a crew that was told can make that one: the count that moves past the held-back
// call is saved with the transcript, in the same save as the answer that told it.
test("O2: a call held back by a run that broke off before saving that answer is held back by every run after it, and each is told", async () => {
  for (const [name, input] of Object.entries(CHANGES)) {
    const { effects, told } = await brokenOff(name, input, "after the effect", false);
    assert.equal(effects, 1, `${name}: made once (it was made once more for each such pick-up)`);
    assert.equal(told.filter((t) => /whether it took effect isn't known/.test(t)).length, 4, `${name}: each of the four runs after the first held it back and said so`);
  }
});

// Where a run that picked the task up breaks off, measured from the held-back call.
const POINTS = ["before it asks again", "held back, before that answer is saved", "held back, after that answer is saved",
  "in the next turn, its retry cut off before the effect", "in the next turn, its retry cut off after the effect"] as const;
type Point = (typeof POINTS)[number];
// What a crew member's transcript ends on, which is all it knows when it's restored from it: the
// call asked for and no answer (restored, it reads "Interrupted: make the call again"), the answer
// "not run: check first", or the call's own result.
type Knows = "asked" | "told" | "answered";

// One crew member's task through a line of runs: the call is cut off in run 1 (before or after it
// took effect), then each pick-up breaks off at the point given, and a last run finishes.
// The crew does as it's told. With "check first" as the last word in its transcript it looks, and
// asks again only if the change isn't there. With an unanswered call there, it asks again.
async function heldBackLine(task: string, name: string, input: object, first: "before" | "after", points: Point[]) {
  const out = outside(name);
  let saved: { counts: [string, number][]; knows: Knows } = { counts: [], knows: "asked" };
  let warned = 0, blind = 0, nextHeldSaid = 0;
  const pickUp = async (n: number, point: Point | "first" | "finish") => {
    const j: Journal = new OpJournal(task, `e${n}:q1:scribe:${n}`, n > 1 ? `e${n - 1}` : undefined, `e${n}`);
    j.begin();
    j.seedCounts(saved.counts);
    const tool = journaled(out.tool, j, () => {});
    let knows = saved.knows;
    const save = () => { saved = { counts: j.callCounts(), knows }; };
    const ask = async (): Promise<"warned" | "ran" | "cut"> => {
      let got: "warned" | "ran" | undefined;
      void tool.run!(input).then(() => { got = "ran"; }, (err: any) => {
        assert.match(err.message, /its outcome was never recorded/);
        if (/asked to check once more/.test(err.message)) nextHeldSaid++;
        got = "warned";
      });
      for (let i = 0; i < 5; i++) await tick();
      return got ?? "cut";
    };
    if (point !== "before it asks again") for (;;) {
      if (knows === "answered" || (knows === "told" && out.s.effects > 0)) break; // nothing to redo: it has the result, or it looked and the change is there
      const knowing = knows === "told"; // told, it looked, the change isn't there: it asks again on purpose
      out.s.hold = point === "first" ? first
        : knowing && point === "in the next turn, its retry cut off before the effect" ? "before"
        : knowing && point === "in the next turn, its retry cut off after the effect" ? "after" : null;
      const got = await ask();
      out.s.hold = null;
      if (got !== "warned" && !knowing && n > 1) blind++; // run for a crew whose transcript doesn't say it may already have happened
      if (got === "cut") { saved = { ...saved, knows: "asked" }; break; } // the transcript had the call, not an answer
      if (got === "ran") { knows = "answered"; save(); break; }
      warned++;
      knows = "told";
      if (point === "held back, before that answer is saved") break;
      save();
      if (point === "held back, after that answer is saved") break;
    }
    if (point === "finish") j.end(); else j.abandon();
  };
  await pickUp(1, "first");
  for (const [i, point] of points.entries()) await pickUp(i + 2, point);
  await pickUp(points.length + 2, "finish");
  return { effects: out.s.effects, warned, blind, nextHeldSaid, knows: saved.knows };
}

for (const point of POINTS) {
  test(`O2: every journaled tool cut off, then picked up by three runs that each break off ${point}: the change is made once, never by a crew that wasn't told`, async () => {
    for (const [name, input] of Object.entries(CHANGES)) {
      for (const first of ["before", "after"] as const) {
        const at = `${name}, first cut off ${first} its effect`;
        const r = await heldBackLine(`t-o2-${POINTS.indexOf(point)}-${first}-${name}:scribe`, name, input, first, [point, point, point]);
        assert.equal(r.effects, 1, `${at}: made once`);
        assert.equal(r.blind, 0, `${at}: never run for a crew that hadn't been told`);
        assert.ok(r.warned >= 1, `${at}: held back and said so`);
        if (point === "held back, before that answer is saved") assert.equal(r.warned, 4, `${at}: each run that lost the answer is told again`);
        if (point === "held back, after that answer is saved") assert.equal(r.warned, 1, `${at}: told once, and the transcript kept it`);
        // Cut off before it did anything, the call still gets made in the end, by a crew that was told
        // and looked: the last run has its result, unless what made it was a retry cut off after
        // its effect (then the last run is told, looks, and finds it done).
        if (first === "before") assert.equal(r.knows, point === "in the next turn, its retry cut off after the effect" ? "told" : "answered", `${at}: how the last run ends`);
      }
    }
  });
}

test("O2: the points mixed, in every order of three: the change is still made once", async () => {
  let n = 0;
  for (const a of POINTS) for (const b of POINTS) for (const c of POINTS) for (const first of ["before", "after"] as const) {
    const r = await heldBackLine(`t-o2-mix-${n++}:scribe`, "bash", CHANGES.bash, first, [a, b, c]);
    assert.equal(r.effects, 1, `${first}: ${a} / ${b} / ${c}`);
    assert.equal(r.blind, 0, `${first}: ${a} / ${b} / ${c}`);
  }
});

test("O2: a retry that was cut off as well is held back like the first, and the crew is told one more check is coming", async () => {
  const out = outside("bash");
  const run = (n: number) => {
    const j: Journal = new OpJournal("t-o2-twice:scribe", `e${n}:q1:scribe:${n}`, n > 1 ? `e${n - 1}` : undefined, `e${n}`);
    j.begin();
    return { j, tool: journaled(out.tool, j, () => {}) };
  };
  // Run 1's call is cut off before it does anything. Run 2 is told, asks again, and that one is
  // cut off too; none of run 2's transcript is saved.
  out.s.hold = "before";
  const one = run(1);
  void one.tool.run!(CHANGES.bash);
  for (let i = 0; i < 5; i++) await tick();
  one.j.abandon();
  const two = run(2);
  await assert.rejects(two.tool.run!(CHANGES.bash), /make the same call again and it will run\.$/);
  void two.tool.run!(CHANGES.bash);
  for (let i = 0; i < 5; i++) await tick();
  two.j.abandon();
  out.s.hold = null;
  assert.equal(out.s.effects, 0);
  // Run 3 starts from before both: each is held back in turn, and the third call runs.
  const three = run(3);
  await assert.rejects(three.tool.run!(CHANGES.bash), /a retry of it was cut off as well, so you'll be asked to check once more before it runs\.$/);
  await assert.rejects(three.tool.run!(CHANGES.bash), /make the same call again and it will run\.$/);
  assert.equal(await three.tool.run!(CHANGES.bash), "bash made change 1");
  three.j.end();
});

test("O2: a journal written before, with the old mark that a call was held back, still holds it back", async () => {
  const task = "t-o2-old:scribe";
  const out = outside("bash");
  out.s.effects = 1;
  const op = new OpJournal(task, "x").opId("bash", CHANGES.bash);
  writeFileSync(journalOf(task), [{ kind: "run_start", run: "e1:q1:scribe:1", at: 1, exp: "e1" }, { kind: "started", run: "e1:q1:scribe:1", op, tool: "bash", at: 2 },
    { kind: "surfaced", run: "e1:q1:scribe:1", op, at: 3 }].map((r) => JSON.stringify(r)).join("\n") + "\n");
  const two = new OpJournal(task, "e2:q1:scribe:2", "e1", "e2");
  two.begin();
  await assert.rejects(journaled(out.tool, two, () => {}).run!(CHANGES.bash), /its outcome was never recorded/);
  assert.equal(out.s.effects, 1);
  two.end();
});

// A check (tests, a build, git status) is run afresh after a pick-up, since an old answer would be
// stale. That holds only while every part of the command is one: a push chained after a test is a push.
test("O1: a command with a check in it that also changes something is journaled", () => {
  for (const command of ["npm test && git push origin main", "npm run build && npm publish", "git status && git commit -am wip", "git diff; gh pr create --fill",
    "make test && make deploy", "git push origin main && npm test", "gh pr create --fill; git status"]) {
    assert.equal(journals("bash", { command }), true, command);
  }
});

test("O1: whatever splits a command into parts, a part that changes something makes it journaled", () => {
  const split: Record<string, string[]> = {
    ";": ["npm test; npm publish"],
    "&&": ["npx tsc --noEmit && git push"],
    "||": ["npm test || git push --force"],
    "|": ["git diff | gh pr comment 7 --body-file -"],
    "|&": ["npm test |& gh pr comment 7 --body-file -"],
    "&": ["npm run build & npm publish", "npm publish & npm test"],
    "a newline": ["npm test\ngit push", "git status\n\ngh pr create --fill\n"],
    "a subshell": ["(npm test && git push)", "(cd ui && npm test) && npm publish"],
    "a { } group": ["{ npm test; git push; }"],
    "$( )": ["npm test -- $(gh pr create --fill)", "echo \"$(git push 2>&1)\"; git status", "git log $(curl -s https://example.com/x)"],
    "backticks": ["echo `git push` && npm test", "git status \"`npm publish`\""],
    "<( )": ["git diff <(gh pr create --fill)"],
    "bash -c": ["bash -c 'npm test && npm publish'", "sh -c \"git status; git push\"", "bash -lc 'npm test; git push'"],
    "a script": ["bash deploy.sh && npm test", "./release.sh; git status"],
    "xargs": ["git diff --name-only | xargs git add", "npm test && git ls-files | xargs rm"],
    "env VAR=…": ["env CI=1 npm publish && npm test", "NODE_ENV=production npm publish; npm test", "env -S 'npm publish' && npm test"],
    "sudo": ["npm test && sudo make install", "sudo npm test"],
    "a here-doc": ["npm test && git commit -F - <<'EOF'\nwip\nEOF", "npm test <<EOF\nx\nEOF", "npm test <<< x"],
    "an append": ["npm test >> results.log", "git log -1 &>> CHANGELOG.md", "npm test 2>&1 | tee -a results.log"],
    "a command in a variable": ["npm test && $DEPLOY", "git status; \"$CMD\" --now"],
    "what can't be read": ["npm test && echo \"unfinished", "npm test)", "(npm test", "npm test && ${X:-$(npm publish)}"],
    "git that changes": ["git branch -D old && git status", "git stash && git diff", "git remote add up x && git log", "git reflog expire --all && git status", "git worktree add ../x && git status"],
  };
  for (const [by, commands] of Object.entries(split)) {
    for (const command of commands) assert.equal(journals("bash", { command }), true, `${by}: ${command}`);
  }
});

test("O1: a check piped into something that writes is journaled", () => {
  for (const command of ["npm test 2>&1 | curl -X POST --data-binary @- https://ci.example.com/report", "git diff | gh pr create --fill --body-file -",
    "git log --oneline | gh issue comment 3 --body-file -", "npm test | xargs -I{} gh pr comment 7 --body {}", "git diff | git apply -R"]) {
    assert.equal(journals("bash", { command }), true, command);
  }
});

test("O1: a command made only of checks and what changes nothing is still run afresh, not journaled", () => {
  for (const command of ["npm test", "npm run typecheck", "npx tsc --noEmit", "git status", "git diff --stat", "cargo test", "pytest -q",
    "npm test 2>&1 | tail -40", "npm run typecheck && npm test", "cd ui && npx vitest run", "(cd ui && npm test)", "{ npm test; npm run lint; }",
    "npm test; echo \"exit=$?\"", "npm test || true", "npm test # and then look", "git diff | grep -c '^+'",
    "npm test > \"$OUTPUTS/test.log\" 2>&1; tail -40 \"$OUTPUTS/test.log\"", "npm test 2>&1 | tee test.log", "npm test &>/dev/null; echo $?",
    "CI=1 npm test", "env CI=1 npm test", "time npm test", "bash -c 'npm test && git status'", "npx eslint $(git diff --name-only)",
    "npm test\ngit status", "set -euo pipefail\ncd ui\nnpm run typecheck\nnpx vitest run",
    "git -C ../other status && git -C ../other log -3", "npm --prefix ui run build", "pnpm -C ui test",
    "git branch --show-current && git log -n 5 --oneline", "git rev-parse HEAD && git diff --stat", "git stash list; git status"]) {
    assert.equal(journals("bash", { command }), false, command);
  }
  // With no check in it, a command is journaled as it always was, even if nothing in it changes anything.
  for (const command of ["cd ui && ls", "echo hi | wc -c"]) assert.equal(journals("bash", { command }), true, command);
});

// RUN-5: a check was known by how its name starts, so "build:deploy" passed for "build" and
// "publish-latest.mjs" for a test (it has "test" in it). Such a command wasn't journaled, and a run
// picked up after a crash would send it out again.
test("RUN-5: a script, a target or a file that only starts or sounds like a check is journaled", () => {
  for (const command of [
    // the audit's list
    "npm run build:deploy", "npm run test-and-publish", "npm run build-and-release", "make check-release", "make test-deploy", "node scripts/publish-latest.mjs", "node scripts/checkout-order.js",
    "node scripts/send-test-email.js", "node inspect.js", "pytest --deploy", "node ./latest/post.js", "npm run lint:fix",
    // its neighbours: other names, other package managers, other ways to make a check act
    "npm run test:update", "npm run db:migrate", "npm run build_deploy", "npm run build.deploy", "npm run check:fix", "npm run lint-staged", "npm run testing", "npm run builder", "pnpm build:publish",
    "pnpm run lint:fix", "yarn test:snapshots", "yarn build:release", "bun run build:deploy", "npm run-script build:deploy", "npm --prefix ui run build:deploy", "cd ui && npm run build:deploy",
    "npm run build:deploy 2>&1 | tail -20", "bash -c 'npm run build:deploy'", "npm run build && npm run build:deploy", "make test deploy", "make deploy test", "make check-and-push",
    "node contest.js", "node protest/run.js", "node attest.mjs", "node scripts/spectacle.js", "node scripts/latest.js", "npm test -- -u", "npm test -- --updateSnapshot", "npm run test -- --deploy",
    "npx eslint --fix src", "eslint --fix .", "jest -u", "vitest --update", "go test -update ./...", "node --test --test-update-snapshots",
    // a check the reader can't vouch for: under sudo, by a path, with options it doesn't know, or not known until it runs
    "sudo npm test", "./node_modules/.bin/tsc --noEmit", "/usr/local/bin/npm test", "npm --version false run marker", "npm --frobnicate test", "git -c core.pager=less log", "$RUNNER test",
    "npm run $SCRIPT", "eval npm test", "npm test | xargs -n1 echo",
  ]) assert.equal(journals("bash", { command }), true, command);
  // The checks themselves are still run afresh: whole names, the parts of a project, the plain wrappers.
  for (const command of ["npm run build", "npm run test:unit", "npm run test:e2e", "npm run build:ui", "npm run lint:css", "npm run typecheck:server", "npm t", "pnpm --filter web test", "yarn build",
    "bun run lint", "make test", "make -j4 check lint", "node --test", "node --test src/a.test.ts", "node tests/run.mjs", "node scripts/check.mjs", "go test ./... -run TestX -count=1",
    "cargo build --release", "pytest -q tests/test_deploy.py", "time -p npm test", "nice -n 5 npm test", "timeout 600 npm test", "nohup npm test", "bash -lc 'cd ui && npm test'",
    "CI=1 npm run test:unit 2>&1 | tail -40", "npx tsc --noEmit -p ui", "npx vitest run src/deploy.test.ts"]) assert.equal(journals("bash", { command }), false, command);
});

test("RUN-5: only a real check counts as putting the work to the test", () => {
  for (const command of ["npm test", "cd ui && npm test", "npm run test:unit 2>&1 | tail -40", "bash -c 'npm run typecheck'", "npx tsc --noEmit", "CI=1 timeout 600 pytest -q", "npm test && git push",
    "make test", "node --test"]) assert.equal(verifies(command), true, command);
  for (const command of ["npm run build:deploy", "npm run lint:fix", "npm run test-and-publish", "node scripts/publish-latest.mjs", "node inspect.js", "make check-release", "pytest --deploy",
    "git status", "echo \"npm test\"", "echo npm test", "sudo npm test", "$RUNNER test", "npm --version false run test:deploy", "ls"]) assert.equal(verifies(command), false, command);
});

test("RUN-5 (review): a flag after a script doesn't make it a check, and code on the line is never one", () => {
  for (const command of ["node deploy.js --test", "node scripts/publish.mjs --check", "node -e 'require(\"child_process\").execSync(\"npm publish\")' --test", "node -e \"fs.appendFileSync('log','x')\" --check",
    "node -r ./deploy.js --test", "node --import ./deploy.mjs --test", "node --test deploy.js", "node scripts/publish.js tests/x.js", "node publish.js lint.js",
    "GIT_EXTERNAL_DIFF=./deploy.sh git diff", "GIT_PAGER=./deploy.sh git log", "EDITOR=./deploy.sh npm test",
    // On purpose: a script's name that goes on past a check's with a word that isn't a part of the project or a kind of run.
    "npm run test:watch", "npm run test:run", "npm run test:update", "npm run build:deploy",
    // As before this change: make's checks are test, check and lint, and "make build" is journaled.
    "make build", "make typecheck", "make build test"]) {
    assert.equal(journals("bash", { command }), true, command);
    assert.equal(verifies(command), false, command);
  }
  for (const command of ["node --test", "node --test tests/", "node --import tsx --test src/a.test.ts", "node --test --import tsx", "node tests/run.mjs", "node --check src/x.js", "npm run test:unit", "npm run build:ui"]) {
    assert.equal(journals("bash", { command }), false, command);
    assert.equal(verifies(command), true, command);
  }
});

test("RUN-5 (second review): a check that loads or runs a file of the caller's choosing is journaled", () => {
  for (const command of ["go test -exec ./deploy.sh ./...", "npx mocha --require ./deploy.js", "npx tsx --test --import ./deploy.ts tests/a.test.ts", "node --test --test-reporter ./r.js tests/",
    "node --test --test-reporter=./r.js tests/", "make test SHELL=./x.sh", "make test DEPLOY=1", "NODE_OPTIONS=--require=./deploy.js npm test", "PATH=./evil:$PATH npm test", "env PATH=./evil npm test",
    "node lint/../deploy.js", "node test/../scripts/publish.mjs", "cargo build --config build.rustc-wrapper=./x", "pytest -p deployplugin", "npx jest --globalSetup=./deploy.js", "npm test -- --require ./deploy.js",
    // a name the line gives to something else isn't the check of that name
    "npm() { ./deploy.sh; }; npm test", "alias npm=./deploy.sh\nnpm test",
    // printing a version or writing a config isn't putting the work to the test
    "npx tsc --version", "npx tsc --init"]) {
    assert.equal(journals("bash", { command }), true, command);
    assert.equal(verifies(command), false, command);
  }
  // Still run afresh: a module or a built-in named, a place to look or to write, the plain wrappers, a harmless value in front.
  for (const command of ["go test ./...", "go test -v ./... -run TestX -count=1", "npx tsc --noEmit -p tsconfig.json", "npm test -- --reporter=dot", "npx mocha --require ts-node/register", "node --import tsx --test tests/a.test.ts",
    "npx tsx --test tests/a.test.ts", "npx vitest run --coverage src/x.test.tsx", "pytest -x tests/test_a.py", "make -j4 test", "make -C ui test", "NODE_ENV=test npm test", "timeout 600 npm test", "npm t", "npm run-script build",
    "pnpm --filter web build", "cd ui && npm run build 2>&1 | tail -40"]) {
    assert.equal(journals("bash", { command }), false, command);
    assert.equal(verifies(command), true, command);
  }
});

test("the same call made twice on purpose in one run runs twice; picked up, both are reused in order and a third runs", async () => {
  const out = outside("bash");
  const one = new OpJournal("t-twice-on-purpose:artificer", "e1:q1:artificer:1", undefined, "e1");
  one.begin();
  const tool = journaled(out.tool, one, () => {});
  const deploy = { command: "./deploy.sh staging" };
  assert.equal(await tool.run!(deploy), "bash made change 1");
  assert.equal(await tool.run!(deploy), "bash made change 2", "a second deploy is a second deploy");
  one.abandon(); // broke off before the transcript saved either answer
  const two = new OpJournal("t-twice-on-purpose:artificer", "e2:q1:artificer:2", "e1", "e2");
  two.begin();
  const notes: string[] = [];
  const again = journaled(out.tool, two, (t) => notes.push(t));
  assert.match(String(await again.run!(deploy)), /Recorded result reused[\s\S]*made change 1$/);
  assert.match(String(await again.run!(deploy)), /Recorded result reused[\s\S]*made change 2$/);
  assert.equal(await again.run!(deploy), "bash made change 3", "one more than the run before made");
  assert.equal(notes.length, 2);
  two.end();
});

test("two crew members making the same call each make it; picked up, each gets its own back and neither repeats", async () => {
  const out = outside("bash");
  const push2 = { command: "git push origin feature" };
  for (const who of ["scribe", "artificer"]) {
    const j = new OpJournal(`t-both:${who}`, `e1:q-${who}:${who}:1`, undefined, "e1");
    j.begin();
    await journaled(out.tool, j, () => {}).run!(push2);
    j.abandon();
  }
  assert.equal(out.s.effects, 2, "one each: two crew members, two calls");
  for (const who of ["scribe", "artificer"]) {
    const j = new OpJournal(`t-both:${who}`, `e2:q-${who}:${who}:2`, "e1", "e2");
    j.begin();
    assert.match(String(await journaled(out.tool, j, () => {}).run!(push2)), /Recorded result reused/, who);
    j.end();
  }
  assert.equal(out.s.effects, 2);
});

test("two quests of one crew member make the same call side by side: each picks up its own, neither repeats", async () => {
  const out = outside("bash");
  const pr = { command: "gh pr create --fill" };
  // Same crew member, same expedition, one journal file, the same operation id for both calls.
  const a = new OpJournal("t-side:artificer", "e1:q1:artificer:1", undefined, "e1", { key: "step:1" });
  const b = new OpJournal("t-side:artificer", "e1:q2:artificer:2", undefined, "e1", { key: "step:2" });
  a.begin(); b.begin();
  await journaled(out.tool, a, () => {}).run!(pr);
  out.s.hold = "after"; // b's is cut off after it took effect
  void journaled(out.tool, b, () => {}).run!(pr);
  for (let i = 0; i < 5; i++) await tick();
  out.s.hold = null;
  a.abandon(); b.abandon();
  assert.equal(out.s.effects, 2);
  const a2 = new OpJournal("t-side:artificer", "e2:q1:artificer:1", "e1", "e2", { key: "step:1" });
  a2.begin();
  assert.match(String(await journaled(out.tool, a2, () => {}).run!(pr)), /Recorded result reused[\s\S]*made change 1$/, "a's own, not b's");
  a2.end();
  const b2 = new OpJournal("t-side:artificer", "e2:q2:artificer:2", "e1", "e2", { key: "step:2" });
  b2.begin();
  await assert.rejects(journaled(out.tool, b2, () => {}).run!(pr), /its outcome was never recorded/, "b's is held back, not handed a's result");
  b2.end();
  assert.equal(out.s.effects, 2);
});

test("a journal whose last line was torn by a crash: the torn record is skipped on the safe side, and what's written after it reads back", async () => {
  const task = "t-torn:scribe";
  const out = outside("bash");
  const pr = { command: "gh pr create --fill" };
  // Run 1 made the call, and the crash came as its "done" line was being written: half of it is on
  // disk, with no newline. (Written by hand: this process has never appended to the file, as a
  // process started after the crash hasn't. One that had would have checked its end already.)
  const op = new OpJournal(task, "x").opId("bash", pr);
  out.s.effects = 1;
  const done = JSON.stringify({ kind: "done", run: "e1:q1:scribe:1", op, tool: "bash", at: 3, result: "bash made change 1" });
  writeFileSync(journalOf(task), [{ kind: "run_start", run: "e1:q1:scribe:1", at: 1, exp: "e1" }, { kind: "started", run: "e1:q1:scribe:1", op, tool: "bash", at: 2 }]
    .map((r) => JSON.stringify(r)).join("\n") + "\n" + done.slice(0, 40));
  // Picked up (in a new process: the first write checks for a torn end): the call is started
  // with no outcome, so it's held back, not run again and not taken as done.
  const two = new OpJournal(task, "e2:q1:scribe:2", "e1", "e2");
  two.begin();
  const notes: string[] = [];
  await assert.rejects(journaled(out.tool, two, (t) => notes.push(t)).run!(pr), /its outcome was never recorded/);
  assert.equal(out.s.effects, 1);
  two.abandon();
  // Run 2's lines sit on lines of their own after the torn one, so run 3 still finds them.
  const three = new OpJournal(task, "e3:q1:scribe:3", "e2", "e3");
  assert.deepEqual(three.priorOf(three.opId("bash", pr)), { tool: "bash", started: true });
  const back = readFileSync(journalOf(task), "utf8").split("\n").filter(Boolean);
  assert.equal(back.filter((l) => { try { JSON.parse(l); return false; } catch { return true; } }).length, 1, "only the torn line is unreadable");
});

test("a large journal: a call costs an append, not a read of the file; the file is read whole only as a run starts and ends", async (ctx) => {
  const task = "t-large:artificer";
  const big = "x".repeat(2_000);
  // Three runs that broke off in turn, each with 1,000 finished calls of 2 KB each, carried on.
  for (let n = 1; n <= 3; n++) {
    const j = new OpJournal(task, `e${n}:q1:artificer:${n}`, n > 1 ? `e${n - 1}` : undefined, `e${n}`);
    j.begin();
    for (let i = 0; i < 1_000; i++) { const op = j.opId("bash", { command: `step ${n}.${i}` }); j.started(op, "bash"); j.done(op, "bash", big); }
    j.abandon();
  }
  const size = statSync(journalOf(task)).size;
  assert.ok(size > 10_000_000, `a big journal (${size} bytes)`);
  let t = performance.now();
  const four = new OpJournal(task, "e4:q1:artificer:4", "e3", "e4");
  four.begin();
  const opening = performance.now() - t;
  const out = outside("bash");
  const tool = journaled(out.tool, four, () => {});
  t = performance.now();
  for (let i = 0; i < 200; i++) await tool.run!({ command: `new ${i}` });
  const perCall = (performance.now() - t) / 200;
  t = performance.now();
  four.end();
  const ending = performance.now() - t;
  // Loose: a read of the file on every call would be tens of milliseconds each.
  assert.ok(perCall < 5, `a call took ${perCall.toFixed(2)} ms`);
  ctx.diagnostic(`large journal: ${(size / 1e6).toFixed(1)} MB; picked up in ${opening.toFixed(0)} ms, ${perCall.toFixed(2)} ms a call, ended and compacted in ${ending.toFixed(0)} ms, ${statSync(journalOf(task)).size} bytes after`);
});

test("O3: once a line of runs that broke off in turn ends, nothing of what they did is left in the journal",
  { todo: "O3 in notes/hardening/run-loop/oplog.md: only the run picked up directly is closed, so the runs before it keep their records" }, () => {
    const task = "t-chain-left:artificer";
    for (let n = 1; n <= 3; n++) {
      const j = new OpJournal(task, `e${n}:q1:artificer:${n}`, n > 1 ? `e${n - 1}` : undefined, `e${n}`);
      j.begin();
      const op = j.opId("bash", { command: `step ${n}` }); j.started(op, "bash"); j.done(op, "bash", "ok");
      j.abandon();
    }
    const four = new OpJournal(task, "e4:q1:artificer:4", "e3", "e4");
    four.begin(); four.end();
    const kinds = readFileSync(journalOf(task), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
    assert.deepEqual(kinds.filter((k) => k !== "run_start" && k !== "run_end"), [], "e1's and e2's calls are still there");
  });

test("what a tool found out about a call it couldn't settle is said in the notice and in what the crew is told (F2: a command stopped part-way)", async () => {
  const out = outside("bash", { reconcile: true });
  out.tool.reconcile = async () => ({ state: "unknown", why: "It was stopped part-way through." });
  const task = "t-why:artificer";
  const one = new OpJournal(task, "e1:q1:artificer:1", undefined, "e1");
  one.begin();
  out.s.hold = "after";
  void journaled(out.tool, one, () => {}).run!(push);
  for (let i = 0; i < 5; i++) await tick();
  one.abandon();
  out.s.hold = null;
  const two = new OpJournal(task, "e2:q1:artificer:2", "e1", "e2");
  two.begin();
  const notices: string[] = [];
  const err: Error = await journaled(out.tool, two, (t) => notices.push(t)).run!(push).then(() => assert.fail("held back"), (e) => e);
  // (The grid's stand-in model and its cells match on the first sentence of each: keep them.)
  assert.match(notices[0], /had started before this task was picked up again .* isn't known\. It was stopped part-way through\. It wasn't run again\./);
  assert.match(err.message, /started earlier in this task .* may already have taken effect\. It was stopped part-way through\. Check whether it did/);
  two.abandon();
  // A tool that says nothing more reads as before.
  out.tool.reconcile = async () => ({ state: "unknown" });
  const three = new OpJournal(task, "e3:q1:artificer:3", "e2", "e3");
  three.begin();
  const plain: Error = await journaled(out.tool, three, () => {}).run!(push).then(() => assert.fail("held back"), (e) => e);
  assert.match(plain.message, /may already have taken effect\. Check whether it did/);
  three.end();
});

// ---------- MCP connector tools (O5) ----------
// An MCP tool that isn't known to be read-only says what its calls are known by (Tool.journalAs,
// mcp.service.ts: the server, where it's reached and the tool as it is), and every call of it is
// journaled like the camp's own changes. Its outcome can't be looked up afterwards, so one with no
// outcome on record is held back by the rule O2 set.
const MCP = "mcp__linear__create_issue";
const ISSUE = { title: "Login fails", team: "WEB" };
const AS = `${MCP}#a1b2c3d4e5f60718`;

test("O5: a connector tool that says what it's known by is journaled, every call; one that doesn't is left as it is", async () => {
  const out = outside(MCP, { journalAs: AS });
  const plain = outside("mcp__linear__list_issues");
  const j = new OpJournal("t-mcp:scribe", "e1:q1:scribe:1", undefined, "e1");
  j.begin();
  assert.notEqual(journaled(out.tool, j, () => {}), out.tool, "wrapped");
  assert.equal(journaled(plain.tool, j, () => {}), plain.tool, "a read-only one (no journalAs) runs afresh");
  await journaled(out.tool, j, () => {}).run!({});
  await journaled(out.tool, j, () => {}).run!({ action: "list" }); // no action is a read to the journal: every call is one
  assert.equal(readFileSync(journalOf("t-mcp:scribe"), "utf8").split("\n").filter((l) => /"started"/.test(l)).length, 2);
  j.end();
});

for (const stage of STAGES) {
  test(`O5: a connector change broken off ${stage}, picked up three times in a row: made at most once, and what wasn't redone is said`, async () => {
    for (const answered of stage === "after the effect" ? [true, false] : [false]) {
      const { effects, told, last } = await brokenOff(MCP, ISSUE, stage, answered, { journalAs: AS });
      assert.equal(effects, 1, `${stage}${answered ? ", answer saved" : ""}: made once`);
      if (stage === "after done") assert.match(last.said!, /Recorded result reused[\s\S]*made change 1/);
      if (stage === "after started" || stage === "after the effect") assert.ok(told.some((t) => /whether it took effect isn't known/.test(t)), "held back, and said so");
      if (stage === "after the effect" && !answered) assert.equal(told.filter((t) => /whether it took effect isn't known/.test(t)).length, 4, "each run that lost the answer is told again");
    }
  });
}

test("O5: a call on record for one connector tool doesn't stand for a call to another under the same name (a server renamed, moved, or its tool changed)", async () => {
  const task = "t-mcp-moved:scribe";
  const before = outside(MCP, { journalAs: AS });
  const one = new OpJournal(task, "e1:q1:scribe:1", undefined, "e1");
  one.begin();
  before.s.hold = "after";
  void journaled(before.tool, one, () => {}).run!(ISSUE);
  for (let i = 0; i < 5; i++) await tick();
  one.abandon();
  assert.equal(before.s.effects, 1);
  // The server behind that name is another now: same tool name, same input, known by something else.
  const after = outside(MCP, { journalAs: `${MCP}#ffffffffffffffff` });
  const two = new OpJournal(task, "e2:q1:scribe:2", "e1", "e2");
  two.begin();
  assert.match(String(await journaled(after.tool, two, () => {}).run!(ISSUE)), /made change 1/, "run, not held back by the other tool's call");
  // The same tool as before still is: held back.
  await assert.rejects(journaled(before.tool, two, () => {}).run!(ISSUE), /outcome was never recorded/);
  two.end();
});

// A connector change asks you first. One refused (you said no, nobody was there to ask, or the
// closing answered the card) did nothing: no run is told to look for its effect, and none is handed
// the old refusal as if the call had been made.
function asking(name: string, journalAs?: string) {
  const s = { effects: 0, answer: "y" as "y" | "n", closeWhileAsking: false };
  const tool: any = {
    def: { name, description: name, input_schema: { type: "object" as const, properties: {} } },
    ...(journalAs ? { journalAs } : {}),
    run: async (_input: any, ctx?: { refused?: () => void }) => {
      if (s.closeWhileAsking) markCampClosing(); // the outpost closes while the card waits; the stop answers it "n"
      if (s.answer === "n" || s.closeWhileAsking) { ctx?.refused?.(); return "The user declined this call."; }
      s.effects++;
      return `${name} made change ${s.effects}`;
    },
  };
  return { s, tool };
}
test("O5: a connector change refused before it acted (declined, or its card answered by the closing) is asked again on the pick-up, not held back or reused", async () => {
  for (const how of ["declined", "closing"] as const) {
    const task = `t-mcp-refused-${how}:scribe`;
    const out = asking(MCP, AS);
    const one = new OpJournal(task, "e1:q1:scribe:1", undefined, "e1");
    one.begin();
    if (how === "declined") out.s.answer = "n"; else out.s.closeWhileAsking = true;
    assert.match(String(await journaled(out.tool, one, () => {}).run!(ISSUE)), /declined/);
    const counts = one.callCounts();
    one.abandon();
    markCampClosing(false);
    out.s.answer = "y"; out.s.closeWhileAsking = false;
    // Picked up from a transcript without that answer, so asked under the same operation id: asked, and run.
    const two = new OpJournal(task, "e2:q1:scribe:2", "e1", "e2");
    two.begin();
    two.seedCounts(counts.map(([k]) => [k, 0]));
    const said = String(await journaled(out.tool, two, () => {}).run!(ISSUE));
    assert.match(said, /made change 1/, how);
    assert.doesNotMatch(said, /Recorded result reused|declined/, how);
    two.end();
  }
});


// ---------- Beside a kept run, not after it (the gap review of 12/16/2026) ----------

test("a run that wasn't a message of yours (a job, a trigger, a goal's round, someone stepping in) runs beside what was left to carry on: it overtakes nothing", () => {
  // It broke off, then someone stepped in for a turn with the same crew member, then you replied.
  ran("t-beside:artificer", "e1:q1:artificer:1", "e1", push, "pushed").abandon();
  const stepIn = new OpJournal("t-beside:artificer", "e2:q2:artificer:2", [], "e2", { key: "quest" }, true);
  stepIn.begin(); stepIn.end();
  assert.equal(reused(new OpJournal("t-beside:artificer", "e3:q3:artificer:3", "e1", "e3"), push), "pushed", "the reply still has what the run that broke off did");
  // Still going beside it, or broken off itself: the same.
  ran("t-beside2:artificer", "e1:q1:artificer:1", "e1", push, "pushed").abandon();
  const job = new OpJournal("t-beside2:artificer", "e2:q2:artificer:2", [], "e2", undefined, true);
  job.begin();
  assert.equal(reused(new OpJournal("t-beside2:artificer", "e3:q3:artificer:3", "e1", "e3"), push), "pushed");
  job.abandon();
  assert.equal(reused(new OpJournal("t-beside2:artificer", "e4:q4:artificer:4", "e1", "e4"), push), "pushed");
  // A message of yours that replies to something else still moves the task on.
  ran("t-beside3:artificer", "e1:q1:artificer:1", "e1", push, "pushed").abandon();
  ran("t-beside3:artificer", "e5:q1:artificer:2", "e5", tag, "tagged").end();
  assert.equal(reused(new OpJournal("t-beside3:artificer", "e6:q1:artificer:3", "e1", "e6"), push), undefined);
});

test("a run you stopped is overtaken by nothing: it stays for Resume until it is let go of or carried on", () => {
  ran("t-kept:artificer", "e1:q1:artificer:1", "e1", push, "pushed").abandon(true);
  // A job fires in the conversation and sends the Artificer; then you reply to the job's run.
  const job = new OpJournal("t-kept:artificer", "e2:q1:artificer:2", [], "e2", undefined, true);
  job.begin(); job.end();
  ran("t-kept:artificer", "e3:q1:artificer:3", "e3", tag, "tagged").end();
  assert.equal(reused(new OpJournal("t-kept:artificer", "e4:q1:artificer:4", "e1", "e4"), push), "pushed", "Resume doesn't push again");
  // Let go of (a message of yours replied to it: kept.service.ts), it is over.
  endRunsOf("t-kept", ["e1"]);
  assert.equal(reused(new OpJournal("t-kept:artificer", "e5:q1:artificer:5", "e1", "e5"), push), undefined);
});

// ---------- What a tool says of a failure, and a journal that can't be written ----------
// A tool that answers a failure in words (a post GitHub refused, one that timed out) says what it did
// through ctx.outcome (tools/outcome.ts, notDone and outcomeUnknown): one that did nothing runs again
// when picked up, one whose effect can't be told is held back by O2's rule. And a journal that
// can't take a call's outcome (a full disk) never makes a call that took effect look like a failure.
const { notDone, outcomeUnknown, mayHaveActed } = await import("../../tools/outcome.ts");
const { isLiveRun, restartClockForTests } = await import("./oplog.service.ts");
const { ERRORS_PATH } = await import("../../stores/errlog.store.ts");
const { chmodSync, appendFileSync } = await import("node:fs");
const review = { pr: "42", body: "Links need an expiry." };
// A stand-in post_review: says each time what it's told to, and counts what reached GitHub.
function poster(answers: Array<"posted" | "refused" | "no answer">) {
  const s = { posts: 0, calls: 0 };
  const tool = { def: { name: "post_review", description: "", input_schema: { type: "object" as const } }, run: async (_: unknown, ctx?: any) => {
    const a = answers[s.calls++] ?? "posted";
    if (a === "refused") return notDone(ctx, "Not posted: GitHub refused it. HTTP 422");
    s.posts++; // it went out
    if (a === "no answer") return outcomeUnknown(ctx, "Whether it was posted isn't known: GitHub didn't answer in time.");
    return "Posted on pull request #42.";
  } };
  return { s, tool };
}
const kindsIn = (task: string) => readFileSync(journalOf(task), "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l).kind]; } catch { return ["torn"]; } });

test("a tool that says in words its call did nothing (GitHub refused the post): picked up, the call runs again instead of handing back the refusal", async () => {
  const p = poster(["refused", "posted"]);
  const task = "t-said-refused:warden";
  const one = new OpJournal(task, "e1:q1:warden:1", undefined, "e1");
  one.begin();
  assert.match(String(await journaled(p.tool, one, () => {}).run!(review)), /GitHub refused it/);
  assert.deepEqual(kindsIn(task).slice(-2), ["started", "done"]);
  one.abandon();
  const two = new OpJournal(task, "e2:q1:warden:2", "e1", "e2");
  two.begin();
  const notices: string[] = [];
  const said = String(await journaled(p.tool, two, (t) => notices.push(t)).run!(review));
  assert.match(said, /^Posted/, said);
  assert.equal(p.s.posts, 1);
  assert.match(notices[0], /failed before this task was picked up again/);
  two.end();
});

test("a tool that says it can't tell whether its call took effect (no answer from GitHub): left as started with no outcome, so a pick-up holds it back", async () => {
  const p = poster(["no answer"]);
  const task = "t-said-unknown:warden";
  const one = new OpJournal(task, "e1:q1:warden:1", undefined, "e1");
  one.begin();
  assert.match(String(await journaled(p.tool, one, () => {}).run!(review)), /isn't known/);
  assert.deepEqual(kindsIn(task).slice(-1), ["started"], "no outcome on record");
  one.abandon();
  const two = new OpJournal(task, "e2:q1:warden:2", "e1", "e2");
  two.begin();
  const err: Error = await journaled(p.tool, two, () => {}).run!(review).then(() => assert.fail("held back"), (e) => e);
  assert.match(err.message, /outcome was never recorded/);
  assert.equal(p.s.posts, 1, "not posted a second time");
  two.end();
});

test("a failure's own words decide over failedCleanly: a thrown error the tool says did nothing runs again, one it can't tell about is held back", async () => {
  for (const [said, held] of [["not_done", false], ["unknown", true]] as const) {
    const task = `t-thrown-${said}:warden`;
    let runs = 0;
    const tool = { def: { name: "post_review", description: "", input_schema: { type: "object" as const } }, run: async (_: unknown, ctx?: any) => {
      runs++;
      if (runs === 1) { ctx?.outcome?.(said); throw new Error(said === "unknown" ? "Bad gateway" : "socket hang up"); } // the words alone would say the opposite
      return "Posted.";
    } };
    const one = new OpJournal(task, "e1:q1:warden:1", undefined, "e1");
    one.begin();
    await assert.rejects(journaled(tool, one, () => {}).run!(review));
    one.abandon();
    const two = new OpJournal(task, "e2:q1:warden:2", "e1", "e2");
    two.begin();
    const out = await journaled(tool, two, () => {}).run!(review).then(String, (e: Error) => `held: ${e.message}`);
    assert.equal(out.startsWith("held:"), held, `${said}: ${out}`);
    two.end();
  }
});

test("mayHaveActed: a timeout, a dropped connection or a program killed on its timer may have reached the other end; a refusal or an answer didn't", () => {
  assert.equal(mayHaveActed(Object.assign(new Error("Command failed: gh api"), { killed: true, signal: "SIGTERM" })), true);
  assert.equal(mayHaveActed(Object.assign(new Error("Couldn't reach Figma (TimeoutError)."), { cause: Object.assign(new Error("t"), { name: "TimeoutError" }) })), true);
  assert.equal(mayHaveActed(Object.assign(new Error("Command failed"), { stderr: "read tcp: connection reset by peer" })), true);
  assert.equal(mayHaveActed(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), { code: "ECONNREFUSED" })), false);
  assert.equal(mayHaveActed(Object.assign(new Error("Command failed"), { stderr: "HTTP 422: Unprocessable Entity" })), false);
});

test("the journal can't take a call's outcome (a full disk): the crew is told it took effect, a pick-up holds it back, and the camp's error log has it", async () => {
  const task = "t-full:artificer";
  let pushes = 0;
  const one = new OpJournal(task, "e1:q1:artificer:1", undefined, "e1");
  one.begin();
  // The small "started" line fits; by the time the push is back, nothing more does.
  const bash = { def: { name: "bash", description: "", input_schema: { type: "object" as const } }, run: async () => { pushes++; chmodSync(one.path, 0o400); return "pushed"; } };
  const notices: string[] = [];
  let said: string;
  try { said = String(await journaled(bash, one, (t) => notices.push(t)).run!(push)); }
  finally { chmodSync(one.path, 0o600); }
  assert.match(said, /took effect, but couldn't be recorded .*Don't make it again/s);
  assert.match(said, /pushed$/);
  assert.match(notices[0], /ran .* couldn't be written/);
  assert.deepEqual(kindsIn(task).slice(-1), ["started"], "the started line is what's on record");
  assert.match(readFileSync(ERRORS_PATH, "utf8"), /outcome couldn't be recorded/);
  one.abandon();
  const two = new OpJournal(task, "e2:q1:artificer:2", "e1", "e2");
  two.begin();
  await assert.rejects(journaled(bash, two, () => {}).run!(push), /outcome was never recorded/);
  assert.equal(pushes, 1);
  two.end();
});

test("a journal that can't be written as a run begins: begin() throws and leaves the run not going", () => {
  const task = "t-begin-full:artificer";
  writeFileSync(journalOf(task), "");
  chmodSync(journalOf(task), 0o400);
  const j = new OpJournal(task, "e1:q1:artificer:1", undefined, "e1");
  try { assert.throws(() => j.begin()); } finally { chmodSync(journalOf(task), 0o600); }
  assert.equal(isLiveRun("e1:q1:artificer:1"), false);
});

test("a line torn by an append that failed part-way: the next append in the same process starts on a line of its own", () => {
  const task = "t-torn-here:artificer";
  const j = ran(task, "e1:q1:artificer:1", "e1", push, "pushed"); // this process has written to it: its end was checked then
  appendFileSync(j.path, '{"kind":"done","run":"e1:q1:artif'); // what a full disk let through of the next line
  chmodSync(j.path, 0o400);
  try { assert.throws(() => j.started(j.opId("bash", tag), "bash")); } finally { chmodSync(j.path, 0o600); }
  j.started(j.opId("bash", tag), "bash");
  assert.deepEqual(kindsIn(task), ["run_start", "started", "done", "torn", "started"]);
  j.end();
});

// ---------- The outpost's own clock, over a process's whole time up ----------
const H = 3_600_000;
const clockFile = `${OPS_DIR}/.kept-clock.json`;
const clockUp = () => JSON.parse(readFileSync(clockFile, "utf8")).up as number;
test("an outpost up for a morning each day counts its mornings, from its start, though it sweeps only once a day", () => {
  const day0 = Date.now();
  upTime(day0); // a clock on file
  const first = clockUp();
  for (let day = 1; day <= 6; day++) {
    restartClockForTests(0); // the outpost starts
    upTime(day0 + day * 24 * H, 4 * H); // its one count, four hours on (a sweep as its first run begins, or the timer)
  }
  restartClockForTests();
  const counted = clockUp() - first;
  assert.ok(Math.abs(counted - 24 * H) < 1000, `six mornings of four hours, counted ${counted / H} h`);
});

test("the clock is counted as the outpost closes, up to then", () => {
  new OpJournal("t-clock:artificer", "c1:q1:artificer:1", undefined, "c1").begin(); // a run here: this camp's clock is kept
  writeFileSync(clockFile, JSON.stringify({ up: 0, at: Date.now() - 3 * H, seen: {} }));
  restartClockForTests(performance.now() - 2 * H); // up for two hours
  markCampClosing();
  markCampClosing(false);
  restartClockForTests();
  assert.ok(Math.abs(clockUp() - 2 * H) < 60_000, `counted ${clockUp() / H} h`);
});
