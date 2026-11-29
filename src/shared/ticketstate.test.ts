// Where a ticket stands, said honestly (ticketstate.ts, and the brief that uses it): how long it's
// been quiet, whether it's waiting on someone else, and whether a conversation here names it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("ticketstate");
const TS = await import("./ticketstate.ts");
const B = await import("../services/reports/brief.service.ts");
const { rl } = await import("../tools/tools.tool.ts");
after(() => rl.close());

const now = new Date("2026-11-13T08:00:00.000Z");

test("a ticket that isn't done and hasn't changed in a month or more is called quiet, in plain words", () => {
  assert.equal(TS.quietFor("2026-11-01T08:00:00.000Z", false, now), null, "twelve days: just changed lately");
  assert.equal(TS.quietFor("2026-10-14T09:00:00.000Z", false, now), null, "a day short of the threshold");
  assert.equal(TS.quietFor("2026-10-13T08:00:00.000Z", false, now), "quiet for a month");
  assert.equal(TS.quietFor("2026-06-02T08:00:00.000Z", false, now), "quiet for 5 months");
  assert.equal(TS.quietFor("2025-10-01T08:00:00.000Z", false, now), "quiet for a year");
  assert.equal(TS.quietFor("2023-01-01T08:00:00.000Z", false, now), "quiet for 3 years");
  assert.equal(TS.quietFor("2026-01-01T08:00:00.000Z", true, now), null, "a done ticket has nothing to move");
  assert.equal(TS.quietFor(null, false, now), null);
  assert.equal(TS.quietFor("not a date", false, now), null);
});

test("statuses that mean someone else has it are told apart from ones that are yours to move", () => {
  for (const s of ["Code Review", "In Review", "QA Testing", "QA", "Testing", "Deployment Ready", "Ready to Deploy", "Ready for Release", "Awaiting Approval", "Blocked", "UAT"])
    assert.ok(TS.waitsOnOthers(s), `${s} waits on others`);
  for (const s of ["In Progress", "To Do", "Selected for Development", "Backlog", "Doing", null])
    assert.ok(!TS.waitsOnOthers(s), `${s} is yours`);
});

test("a key is named only as a whole key, whatever its case", () => {
  assert.ok(TS.namesKey("Work on MP-544: add a button", "MP-544"));
  assert.ok(TS.namesKey("fix mp-544 please", "MP-544"));
  assert.ok(TS.namesKey("(MP-544)", "MP-544"));
  assert.ok(!TS.namesKey("MP-5440 is another one", "MP-544"));
  assert.ok(!TS.namesKey("XMP-544 is another project", "MP-544"));
  assert.ok(!TS.namesKey("MP-54 is shorter", "MP-544"));
  assert.ok(!TS.namesKey(undefined, "MP-544"));
});

// ---------- The brief ----------
let n = 0;
function turn(thread: string, when: string, task: string, more: Record<string, unknown> = {}) {
  appendFileSync("camp/threads.jsonl", JSON.stringify({ thread, expedition: `run-${++n}`, agent: "quartermaster", direct: false, time: when, task, reply: "Done.", status: "done", ...more }) + "\n");
}
// A conversation about MP-544 that wasn't started from it: it names the key in its first request.
turn("talked", "2026-11-10T09:00:00.000Z", "Can you look into mp-544? The open button does nothing");
for (let i = 0; i < 19; i++) turn("talked", `2026-11-10T1${i % 10}:00:00.000Z`, "and now this");
// One named in a later request only: that's not what the conversation is about.
turn("later", "2026-11-10T09:00:00.000Z", "Tidy the README");
turn("later", "2026-11-10T10:00:00.000Z", "oh and MP-602 too");
// One started from a ticket: that's still how it's linked, ahead of one that only names it.
turn("started", "2026-11-09T09:00:00.000Z", "Work on MP-603", { jira: "MP-603" });
turn("named", "2026-11-11T09:00:00.000Z", "MP-603 again");

const ticket = (key: string, status: string, group: string, updated = "2026-11-12T08:00:00.000Z") =>
  ({ key, summary: `Summary of ${key}`, status, type: "Story", updated, url: `https://x.atlassian.net/browse/${key}`, group, priority: null, assignee: "me", labels: [], project: "MP", epic: null }) as any;

test("the brief counts only tickets you can move as ones you're in the middle of; the rest wait on others", () => {
  const b = B.gatherBrief({ now, pulls: { fetched: "", login: "", pulls: [] }, tickets: [
    ticket("MP-544", "To Do", "todo"),
    ticket("MP-601", "In Progress", "doing", "2026-03-01T08:00:00.000Z"),
    ticket("MP-602", "To Do", "todo"),
    ticket("MP-603", "In Progress", "doing"),
    ticket("MP-700", "Code Review", "doing"),
    ticket("MP-701", "QA Testing", "doing", "2026-04-01T08:00:00.000Z"),
    ticket("MP-702", "Deployment Ready", "doing"),
    ticket("MP-703", "Done", "done"),
  ] });
  assert.deepEqual(b.tickets.map((l) => [l.title.split(" ")[0], l.says, l.conversation, l.act?.do]), [
    ["MP-601", "In Progress · nothing here has picked it up", undefined, "start"],
    ["MP-603", "In Progress · a conversation here is working on it", "started", undefined],
    ["MP-544", "To Do · a conversation here is working on it", "talked", undefined],
  ], "named in a conversation's first request counts; starting from a ticket still wins");
  assert.deepEqual(b.others.map((l) => [l.title.split(" ")[0], l.says, l.act]), [
    ["MP-700", "Code Review · with someone else", undefined],
    ["MP-701", "QA Testing · with someone else", undefined],
    ["MP-702", "Deployment Ready · with someone else", undefined],
  ]);
  assert.deepEqual(b.next.map((l) => l.title.split(" ")[0]), ["MP-602"], "named only in a later request: still upcoming");
  assert.equal(b.tickets[0].changed, "2026-03-01T08:00:00.000Z");

  const text = B.briefText(b);
  assert.match(text, /\*\*Your tickets \(3\)\*\*\n- \[MP-601 [^\n]+: In Progress · nothing here has picked it up · quiet for 8 months\n/);
  assert.match(text, /\*\*Waiting on others \(3\)\*\*\n- \[MP-700 [^\n]+: Code Review · with someone else\n- \[MP-701 [^\n]+: QA Testing · with someone else · quiet for 7 months\n/);
  assert.equal(B.briefLine(b), "Nothing waiting on you, 3 tickets under way, 3 waiting on others, 1 upcoming.");
});
