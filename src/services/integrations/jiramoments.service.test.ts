// A moment is said on a ticket once: it's noted before the tracker is written to, so a restart
// between the note and the comment can't post the comment a second time, and the note is taken
// back when nothing was written. The same for a Jira ticket and a Linear issue.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("moments");
const m = await import("./jiramoments.service.ts");
const { TRACKERS } = await import("./trackers.service.ts");
const { rl } = await import("../../tools/tools.tool.ts");
after(() => rl.close());
for (const t of TRACKERS) t.saveWriteSettings({ on: true });

const noted = () => Object.keys(JSON.parse(readFileSync(m.MOMENTS_PATH, "utf8")));
const PR = "https://github.com/o/r/pull/1";
// The module as a process started afresh has it: nothing in memory, only what the file says.
const restarted = async (n: number): Promise<typeof m> => import(`${"./jiramoments.service.ts"}?restart=${n}`);

for (const [n, ticket] of [{ jira: "APP-7" }, { linear: "ENG-7" }].entries()) {
  const tracker = Object.keys(ticket)[0], key = Object.values(ticket)[0], talk = `talk-${tracker}`;

  test(`${tracker}: a stop between the comment and its note doesn't post the comment again`, async () => {
    const posted: string[] = [];
    let notedWhenPosting: string[] = [];
    // The comment reaches the tracker, and the process stops before it hears back.
    const never = async (event: string, k: string | undefined) => { posted.push(`${event} ${k}`); notedWhenPosting = noted(); return new Promise<string>(() => {}); };
    void m.pullMerged(talk, ticket, PR, never);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(posted, [`merged ${key}`]);
    assert.ok(notedWhenPosting.includes(`${talk}|merged`), "noted before the tracker was written to");
    const again = await restarted(n);
    assert.notEqual(again, m, "a module of its own, as after a restart");
    const write = async (event: string, k: string | undefined) => { posted.push(`${event} ${k}`); return `Commented on ${k}.`; };
    assert.equal(await again.pullMerged(talk, ticket, PR, write), null);
    assert.deepEqual(posted, [`merged ${key}`], "posted once");
  });

  test(`${tracker}: a moment that wasn't written is taken back, and said the next time`, async () => {
    const other = `${talk}-2`;
    await assert.rejects(m.pullMerged(other, ticket, PR, async () => { throw new Error("the tracker fell over"); }), /fell over/);
    assert.ok(!noted().includes(`${other}|merged`), "the writing threw: not noted");
    assert.equal(await m.pullMerged(other, ticket, PR, async () => null), null);
    assert.ok(!noted().includes(`${other}|merged`), "nothing was tried: not noted");
    assert.equal(await m.pullMerged(other, ticket, PR, async (_e, k) => `Commented on ${k}.`), `Commented on ${key}.`);
    assert.ok(noted().includes(`${other}|merged`));
    // Tried and refused is said too: the line tells you, and it isn't tried on every look after.
    const third = `${talk}-3`;
    assert.match((await m.pullMerged(third, ticket, PR, async (_e, k) => `${tracker} write-back for ${k} didn't go through: no.`)) ?? "", /didn't go through/);
    let calls = 0;
    assert.equal(await m.pullMerged(third, ticket, PR, async () => { calls++; return "x"; }), null);
    assert.equal(calls, 0);
  });
}
