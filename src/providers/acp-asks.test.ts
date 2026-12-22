// A card belongs to the call that raised it, on an ACP runner: when the runner crashes, ends its
// turn, moves on from a call it gave up on, or is stopped while a camp tool waits on your answer,
// the card comes down, and a yes that comes after runs nothing. A call it gave up on and asks
// again keeps its card: the second asking waits for the first, and the yes reaches it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dir, fake, logged, setCampProgressForTests, start, tool, sleep } from "../../tests/helpers/acp-runner.ts";

const { ask, askOnThePage, openAsks, answerAsk, wasWithdrawn } = await import("../services/run/ask.service.ts");
const { withExpedition } = await import("../services/run/context.service.ts");
const { onEvent } = await import("../services/run/events.service.ts");

askOnThePage();
const events: any[] = [];
onEvent((e) => events.push(e));
const ran: string[] = [];
const bash = tool("bash", async ({ command }: any) => ((await ask({ kind: "shell", title: "Run it?", body: command })) === "y" ? (ran.push(command), `ran ${command}`) : "declined"));
const until = async (what: () => boolean) => { for (let i = 0; i < 3000 && !what(); i++) await sleep(10); assert.ok(what()); };
// The runner goes on past its first asking once this file is there, and it's put there as the card
// goes up: how long the runner and its bridge take to start decides nothing.
const UP = join(dir, "card-up");
onEvent((e) => { if (e.type === "ask") writeFileSync(UP, ""); });
const cardFor = (command: string) => events.find((e) => e.type === "ask" && e.body === command);
function go(steps: any[], http: boolean, signal?: AbortSignal, progress = false) {
  ran.length = 0; events.length = 0; rmSync(UP, { force: true });
  fake({ http, progress, steps });
  const p = withExpedition({ id: `acp-${Math.random()}`, signal }, () => start({ tools: [bash], signal }).p);
  let status = "running";
  p.then((r) => { status = r.status; }, (e) => { status = `failed: ${e.message}`; });
  return { p, status: () => status };
}
// The card for that command is down, said "no", and a yes for it now runs nothing.
async function withdrawn(command: string) {
  const card = cardFor(command);
  assert.ok(card, `a card went up for ${command}`);
  await until(() => events.some((e) => e.type === "answered" && e.id === card.id));
  assert.equal(events.find((e) => e.type === "answered" && e.id === card.id).answer, "n");
  assert.ok(!openAsks().some((q) => q.id === card.id), "it isn't on the page");
  assert.equal(answerAsk(card.id, "y"), false, "a yes after it finds nothing waiting");
  assert.equal(wasWithdrawn(card.id), true);
  await sleep(20);
  assert.ok(!ran.includes(command), `${command} didn't run`);
}
// The runner sends `touch c` and doesn't wait for its answer: what comes next is up to the test.
const asked = (command = "touch c") => ({ script: [["ask", "k", "bash", { command }], ["wait", UP]] });
const dropped = (command = "touch c") => ({ script: [["ask", "k", "bash", { command }], ["wait", UP], ["drop", "k"], ["wait", 100]] });

for (const http of [true, false]) {
  const by = http ? "over HTTP" : "through the stdio bridge";

  test(`the runner crashes while its card waits (${by}): the run fails, and the card comes down`, async () => {
    const r = go([asked(), { crash: true }], http);
    await assert.rejects(r.p, /exit code 3/);
    await withdrawn("touch c");
    assert.deepEqual(openAsks(), []);
  });

  test(`the runner gives up on the call and ends its turn (${by}): the run is done, and the card comes down`, async () => {
    const r = go([dropped(), { say: "It timed out." }], http);
    assert.equal((await r.p).status, "done");
    await withdrawn("touch c");
    assert.deepEqual(openAsks(), []);
  });

  test(`the runner gives up on the call and moves on to another (${by}): the first card comes down, and the next one is asked`, async () => {
    const r = go([dropped(), { tool: { name: "bash", args: { command: "touch d" } } }], http);
    await until(() => !!cardFor("touch d"));
    await withdrawn("touch c");
    assert.deepEqual(openAsks().map((q) => q.body), ["touch d"], "the run isn't held by a card nobody waits on");
    assert.equal(answerAsk(cardFor("touch d").id, "y"), true);
    const res = await r.p;
    assert.equal(res.status, "done");
    assert.deepEqual(ran, ["touch d"]);
    assert.match(res.text, /\[bash said: ran touch d\]/);
  });

  test(`the runner gives up on the call and asks it again (${by}): the card stays, and the yes reaches the second asking`, async () => {
    const r = go([{ tool: { name: "bash", args: { command: "deploy" } }, giveUp: UP }, { say: " Done." }], http, undefined, true);
    // The camp tells each asking it holds that it's still going: once the second is told, it waits on the first.
    setCampProgressForTests(20);
    await until(() => JSON.stringify(logged()).includes("p-t2"));
    assert.equal(r.status(), "running");
    assert.deepEqual(openAsks().map((q) => q.body), ["deploy"], "one card, still up");
    assert.equal(answerAsk(openAsks()[0].id, "y"), true);
    const res = await r.p;
    assert.equal(res.status, "done");
    assert.deepEqual(ran, ["deploy"], "run once");
    assert.match(res.text, /\[bash said: ran deploy\] Done\./);
  });
}

test("Stop while a card waits on a runner: the card comes down and the run is stopped", async () => {
  const stop = new AbortController();
  const r = go([asked(), { wait: 5000 }], true, stop.signal);
  await until(() => openAsks().length === 1);
  stop.abort();
  assert.equal((await r.p).status, "stopped");
  await withdrawn("touch c");
  assert.deepEqual(openAsks(), []);
});

// A5: a card nobody answers lapses after a day, by the wall clock (node's mock here), and ends its
// run on the queue there: the runner's turn is stopped, as Stop stops it, and the card says it lapsed.
test("a card on a runner that nobody answers lapses: it comes down as lapsed, and the run is ended there", async () => {
  const { mock } = await import("node:test");
  const { CARD_LIMIT_MS } = await import("../services/run/ask.service.ts");
  const { enqueue } = await import("../services/run/queue.service.ts");
  mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
  try {
    let p!: Promise<{ status: string }>;
    ran.length = 0; events.length = 0; rmSync(UP, { force: true });
    fake({ http: true, steps: [asked(), { wait: 5000 }] });
    enqueue({ label: "acp-lapse", run: (signal, id) => (p = withExpedition({ id, signal }, () => start({ tools: [bash], signal }).p)) });
    await until(() => openAsks().length === 1);
    mock.timers.setTime(Date.now() + CARD_LIMIT_MS);
    mock.timers.tick(60_000);
    assert.equal((await p).status, "stopped");
    await withdrawn("touch c");
    assert.equal(events.find((e) => e.type === "answered" && e.id === cardFor("touch c").id).why, "lapsed");
    assert.deepEqual(openAsks(), []);
  } finally { mock.timers.reset(); }
});
