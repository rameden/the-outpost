// The journal of what a task changed (oplog.service.ts) with the saved transcript (runstore.store.ts)
// through runAgent, against a fake API: a task broken off more than once, at the points where the
// two are out of step, must not make a change twice.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, type Reply } from "../helpers/fake-api.ts";

enterSandbox("oplog-repeats");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const { runAgent } = await import("../../src/services/run/agent.service.ts");
const { setRetryWaitsForTests } = await import("../../src/services/run/retry.service.ts");
const { withExpedition } = await import("../../src/services/run/context.service.ts");
const { markCampClosing } = await import("../../src/services/run/oplog.service.ts");
const { runsSettled } = await import("../../src/stores/runstore.store.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { markCampClosing(false); rl.close(); await api.close(); });
beforeEach(() => { api.seen.length = 0; setRetryWaitsForTests([]); });

const shellTool = (run: (input: any) => Promise<string> | string) => ({ def: { name: "bash", description: "run", input_schema: { type: "object" as const, properties: { command: { type: "string" } } } }, run: async (input: any) => run(input) });
const specWith = (tools: any[]) => ({ id: "scribe" as const, name: "Scribe", emoji: "📜", role: "test", persona: "test", tools, skillDirs: [] });
const sent = (i: number) => JSON.stringify(api.seen[i]?.body.messages ?? []);

// gh pr create opens a pull request, and the outpost closes as it comes back when `closes` is set.
// "npm test" is long: the outpost closes during it. (A check isn't journaled, so it runs each time.)
function remote() {
  const opened: string[] = [];
  const state = { opened, closes: false };
  const shell = shellTool(async ({ command }) => {
    if (command === "npm test") { markCampClosing(); return "Stopped by the user."; }
    opened.push(command);
    if (state.closes) markCampClosing();
    return `opened #${opened.length}`;
  });
  return { state, shell };
}
const pr = { name: "bash", input: { command: "gh pr create --fill" } };
const long = { name: "bash", input: { command: "npm test" } };
// One run of the Scribe in a conversation, replying to the run before it. replies: what the model
// says, turn by turn; past the last of them the API fails, which is where the run breaks off.
function runsIn(thread: string, shell: any) {
  let n = 0;
  const start = (replies: Reply[], orElse: Reply) => {
    let turn = 0;
    script = () => replies[turn++] ?? orElse;
    api.seen.length = 0;
    n++;
    return withExpedition({ id: `${thread}-${n}`, thread, ...(n > 1 ? { replyTo: `${thread}-${n - 1}` } : {}) }, () => runAgent(specWith([shell]) as any, n > 1 ? "carry on" : "Open the pull request", { plain: true }));
  };
  return {
    brokeOff: async (replies: Reply[]) => {
      await assert.rejects(start(replies, { status: 400 }));
      await runsSettled();
      markCampClosing(false);
    },
    finished: async (replies: Reply[]) => assert.equal((await start(replies, { text: "done" })).status, "done"),
  };
}
const WARNING = /outcome was never recorded/;

test("O2: a call cut off after it took effect isn't made again, however often the pick-up breaks off before the crew's transcript has been told", async () => {
  const { state, shell } = remote();
  const { brokeOff, finished } = runsIn("t-o2", shell);

  // Run 1: opens the pull request; the outpost closes as the call comes back, so it's on record as started only.
  state.closes = true;
  await brokeOff([{ tools: [pr] }]);
  state.closes = false;
  assert.deepEqual(state.opened, ["gh pr create --fill"]);

  // Three pick-ups that break off before they ask for anything.
  for (let i = 0; i < 3; i++) {
    await brokeOff([]);
    assert.doesNotMatch(sent(0), WARNING);
  }
  // Three that ask for it again with npm test beside it. It's held back ("check first"), and the
  // outpost closes during npm test, before the turn's answers are saved: each of them, and the run
  // after, carries on from a transcript that ends on calls answered "Interrupted".
  for (let i = 0; i < 3; i++) {
    await brokeOff([{ tools: [pr, long] }]);
    assert.doesNotMatch(sent(0), WARNING, "the warning isn't in what this run was sent: the run before never saved it");
    assert.match(sent(0), /Interrupted/);
    assert.equal(state.opened.length, 1, `pick-up ${i + 1}: held back`);
  }
  // The run after them asks again too. It's told, not handed a second pull request.
  await finished([{ tools: [pr] }, { text: "It's open already." }]);
  assert.doesNotMatch(sent(0), WARNING);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), WARNING, "told again");
  assert.equal(state.opened.length, 1, "the pull request was opened once");
});

test("O2: once the crew's transcript has been told, asking again runs the call, once; a retry cut off in its turn is held back the same way", async () => {
  const { state, shell } = remote();
  const { brokeOff, finished } = runsIn("t-o2-told", shell);
  state.closes = true;
  await brokeOff([{ tools: [pr] }]);
  state.closes = false;

  // The pick-up is told, and that answer is saved; then it breaks off, and so do the two runs after it.
  await brokeOff([{ tools: [pr] }]);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), WARNING);
  for (let i = 0; i < 2; i++) {
    await brokeOff([]);
    assert.match(sent(0), WARNING, "restored with the answer in it");
  }
  assert.equal(state.opened.length, 1);

  // The next run has "check first" in front of it and asks again all the same: that's its call to
  // make, and it runs. The outpost closes as it comes back.
  state.closes = true;
  await brokeOff([{ tools: [pr] }]);
  state.closes = false;
  assert.match(sent(0), WARNING);
  assert.equal(state.opened.length, 2, "asked for again by a crew that was told: run");

  // That one has no outcome on record either. Two pick-ups lose the answer, and a third finishes: none opens a third.
  for (let i = 0; i < 2; i++) {
    await brokeOff([{ tools: [pr, long] }]);
    assert.equal(state.opened.length, 2, `pick-up ${i + 1}: held back`);
  }
  await finished([{ tools: [pr] }, { text: "It's open." }]);
  assert.match(JSON.stringify(api.seen[1]?.body.messages.at(-1)), WARNING, "told about the retry");
  assert.equal(state.opened.length, 2);
});
