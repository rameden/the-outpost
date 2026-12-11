// A card nobody answers lapses after a day (A5), from end to end on the API loop: an expedition on
// the queue has its plan approved and step 1 done, then step 2's command card is left alone. A day
// on, by the wall clock, the card comes down as lapsed, the run ends there waiting on you, its place
// goes to the run waiting behind it, and what it had done is kept. Resume carries it on: step 1
// isn't sent again, and the command whose card lapsed is on record as not run, so it's asked for
// afresh rather than held back as one that may have taken effect.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("card-lapse");
process.env.OUTPOST_STEP_SETTLE_MS = "40";
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before agent.service.ts loads

const { runExpedition } = await import("../../src/services/run/quartermaster.service.ts");
const { askOnThePage, openAsks, answerAsk, CARD_LIMIT_MS } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { enqueue, runningWork, queuedWork } = await import("../../src/services/run/queue.service.ts");
const { setParallelLimit } = await import("../../src/services/outposts/settings.service.ts");
const { replyingTo } = await import("../../src/services/run/kept.service.ts");
const { stoppedByYou } = await import("../../src/stores/runchain.store.ts");
const { RUNS_DIR, runsSettled } = await import("../../src/stores/runstore.store.ts");
const { OPS_DIR } = await import("../../src/services/run/oplog.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { mock.timers.reset(); rl.close(); await api.close(); });

askOnThePage(); // as mission control asks: each card waits on the page
const events: any[] = [];
onEvent((e) => events.push(e));
// You approve every plan as it stands, a moment after its card goes up. A command card is yours to
// answer as each part of the test says (shellAnswer), or to leave alone (null).
let shellAnswer: string | null = null;
onEvent((e: any) => {
  if (e.type !== "ask") return;
  if (e.kind === "plan") setImmediate(() => answerAsk(e.id, ""));
  else if (e.kind === "shell" && shellAnswer !== null) { const said = shellAnswer; setImmediate(() => answerAsk(e.id, said)); }
});
const soon = () => new Promise((r) => setTimeout(r, 5));
async function until<T>(what: string, check: () => T, ms = 20_000): Promise<NonNullable<T>> {
  for (let waited = 0; waited < ms; waited += 5) { const got = check(); if (got) return got; await soon(); }
  throw new Error(`timed out waiting for ${what}`);
}

const PLAN = "1. Scout looks it up\n2. (after 1) Artificer makes the file";
// The Quartermaster's turns, one after another; then "Done."
function quartermaster(turns: (() => Reply)[]) {
  const answers: string[] = [];
  let i = 0;
  return { answers, reply: (b: any): Reply => { if (!isFirstTurn(b)) answers.push(lastToolResults(b)); return turns[i++]?.() ?? { text: "Done." }; } };
}
const went = (who: string) => api.seen.filter((s) => s.who === who && isFirstTurn(s.body)).length;
const COMMAND = { command: "touch lapse-made.txt", unsandboxed: true }; // (unsandboxed: it waits on its card)
// The Artificer runs the command, and says so once it has its result.
const artificer = (b: any): Reply => (/lapse-made|exit code|\(no output\)|ran/i.test(lastToolResults(b)) && !isFirstTurn(b) && !/not run|declined|Interrupted/i.test(lastToolResults(b))
  ? { text: "Artificer: made it." }
  : { tools: [{ name: "bash", input: COMMAND }] });
const journalOf = (who: string) => readdirSync(OPS_DIR).filter((n) => n.endsWith(`_${who}.jsonl`))
  .flatMap((n) => readFileSync(`${OPS_DIR}/${n}`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));

test("a card left a day lapses, its run ends waiting on you and gives up its place, and Resume carries on from what it had done", async () => {
  setParallelLimit(1);
  const qm = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "make the file", step: 2 } }] }),
  ]);
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scout") return { text: "Scout: found it." };
    if (who === "Artificer") {
      // From here the wall clock is node's mock, so the command's card is on it.
      if (isFirstTurn(b)) mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.now() });
      return artificer(b);
    }
    return qm.reply(b);
  };
  let result: any;
  const first = enqueue({ label: "expedition", run: async (signal, id) => (result = await runExpedition("Look it up, then make the file", { id, signal })) });
  const started: string[] = [];
  enqueue({ label: "next", run: async () => { started.push("next"); } });

  const card = await until("the command's card", () => openAsks().find((q) => q.kind === "shell"));
  assert.deepEqual([[...runningWork().keys()], queuedWork().length, started], [[first.id], 1, []], "the next run waits for its place");
  assert.equal(went("Scout"), 1);

  // A day on, by the wall clock, and the minute's look that finds it.
  mock.timers.setTime(Date.now() + CARD_LIMIT_MS);
  mock.timers.tick(60_000);
  await until("the run's end", () => !runningWork().has(first.id));
  mock.timers.reset();

  const answered = events.find((e) => e.type === "answered" && e.id === card.id);
  assert.deepEqual([answered?.answer, answered?.why], ["n", "lapsed"], "the card says it lapsed, not that you said no");
  assert.equal(openAsks().length, 0, "and it's down");
  assert.equal(result.status, "stopped", "the run ended there: the Resume the page shows a stopped run");
  assert.ok(events.some((e) => e.type === "notice" && e.expeditionId === first.id && /lapsed/.test(e.text) && /waiting on you/.test(e.text)), "and its page says it's waiting on you");
  assert.equal(api.seen.filter((s) => s.who === "Artificer").length, 1, "the Artificer wasn't given the no to carry on with");
  assert.equal(existsSync("lapse-made.txt"), false);
  await until("the next run", () => started.length > 0);
  assert.deepEqual(started, ["next"], "its place went to the run waiting behind it");

  // What it kept: a break's. Its plan board with step 1 done, its transcripts, and the command on record as not run.
  await runsSettled();
  const thread = readdirSync(RUNS_DIR).find((n) => n.endsWith("_plan-board.json"))!.replace(/_plan-board\.json$/, "");
  assert.deepEqual(JSON.parse(readFileSync(`${RUNS_DIR}/${thread}_plan-board.json`, "utf8")).done.map((d: any) => d.n), [1]);
  assert.ok(existsSync(`${RUNS_DIR}/${thread}_quartermaster.json`), "the Quartermaster's transcript is kept");
  assert.deepEqual(journalOf("artificer").filter((r) => r.tool === "bash").map((r) => r.kind), ["started", "not_run"], "the command never ran");
  assert.equal(stoppedByYou(thread, first.id), false, "it isn't a run you stopped");
  assert.deepEqual(replyingTo(thread, first.id), { picksUp: true, resumed: false }, "so a reply picks it up as well as Resume");

  // Resume. You answer the command's card this time.
  events.length = 0; api.seen.length = 0; shellAnswer = "y";
  const again = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }, { name: "dispatch", input: { adventurer: "artificer", brief: "make the file", step: 2 } }] }),
  ]);
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scout") return { text: "Scout: found it again." };
    if (who === "Artificer") return artificer(b);
    return again.reply(b);
  };
  const resumed = await runExpedition("Pick up where this left off and finish the job.", { id: "lapse-resume", replyTo: first.id, resume: true });
  assert.equal(resumed.status, "done");
  assert.equal(went("Scout"), 0, "step 1 isn't sent a second time");
  assert.match(again.answers.join("\n"), /Not sent: step 1 of the plan finished before this expedition was picked up again/);
  assert.equal(events.filter((e) => e.type === "ask" && e.kind === "shell").length, 1, "the command is asked for afresh");
  assert.ok(!events.some((e) => e.type === "notice" && /had started before this task was picked up again/.test(e.text)), "not held back as one that may have run");
  assert.equal(existsSync("lapse-made.txt"), true, "and runs once you say yes");
});
