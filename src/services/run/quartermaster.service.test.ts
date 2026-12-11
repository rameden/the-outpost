// A plan revised while one of its steps is still out (the run-loop review's SP-3). The step's quest
// was sent under the board that stood then; the revision stands a new one. What the quest comes
// back with lands on the board that stands, as long as the revision kept that step (same number,
// same words): a step after it sees it done, the board on disk has it, and a run that picks this
// one up doesn't send it again. A step the revision reworded or dropped finishes without coming back.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";

enterSandbox("quartermaster");
process.env.OUTPOST_STEP_SETTLE_MS = "40"; // how long a step waits for the rest of its turn's dispatches before it's refused
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before agent.service.ts loads

const { runExpedition, quartermasterSpec } = await import("./quartermaster.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { setAsker } = await import("./ask.service.ts");
const { onEvent } = await import("./events.service.ts");
const { setRetryWaitsForTests } = await import("./retry.service.ts");
const { RUNS_DIR, runsSettled } = await import("../../stores/runstore.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");

setAsker(async () => ""); // every plan is approved as it stands
setRetryWaitsForTests([]); // a reply that fails here fails for good
const events: any[] = [];
onEvent((e) => events.push(e));
after(async () => { setRetryWaitsForTests(null); rl.close(); await api.close(); });
beforeEach(() => { events.length = 0; api.seen.length = 0; });

const went = (who: string) => api.seen.filter((s) => s.who === who && isFirstTurn(s.body)).length;
const boardOn = (thread: string) => {
  const path = `${RUNS_DIR}/${thread}_plan-board.json`;
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
};
// Resolves when a plan of that many steps goes out to the page: the revision has stood.
const planOf = (steps: number) => new Promise<void>((ok) => { const off = onEvent((e: any) => { if (e.type === "plan" && e.steps.length === steps) { off(); ok(); } }); });

// The Quartermaster's turns, one after another. Each is given what the last turn's tools returned.
function quartermaster(turns: ((res: string) => Reply)[]) {
  const answers: string[] = [];
  let i = 0;
  return {
    answers,
    reply: (b: any): Reply => {
      if (!isFirstTurn(b)) answers.push(lastToolResults(b));
      const next = turns[i++];
      return next ? next(lastToolResults(b)) : { text: "Done." };
    },
  };
}

const PLAN = "1. Scout looks it up\n2. (after 1) Scribe writes it up";

test("a step kept by the revision: what it comes back with is on the plan that stands, so a step after it goes", async () => {
  const revised = planOf(3);
  let boardWhenBack: any = null;
  const qm = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    // The plan is revised and step 1 sent in one turn. The dispatch starts first (calls that run
    // side by side start before the turn's serial calls), so it goes out under the plan as it was.
    () => ({ tools: [
      { name: "submit_plan", input: { plan: `${PLAN}\n3. (after 1) Warden reads it` } },
      { name: "dispatch", input: { adventurer: "scout", brief: "look", step: 1 } },
    ] }),
    () => { boardWhenBack = boardOn("kept-1"); return { tools: [{ name: "dispatch", input: { adventurer: "warden", brief: "read", step: 3 } }] }; },
  ]);
  script = async (b) => {
    const who = whoAsks(b);
    if (who === "Scout") { await revised; return { text: "Scout: found it." }; } // back only once the revision stands
    if (who === "Warden") return { text: "Warden: read it." };
    return qm.reply(b);
  };
  assert.equal((await runExpedition("Look it up, then change the plan", { id: "kept-1" })).status, "done");
  assert.match(qm.answers[1], /approved the plan/);
  assert.match(qm.answers[1], /Scout's report:\nScout: found it\./);
  assert.deepEqual(boardWhenBack?.done.map((d: any) => d.n), [1], "the board on disk has step 1 done under the revised plan");
  assert.equal(boardWhenBack?.steps.length, 3, "and it is the revised plan");
  assert.match(qm.answers[2], /Warden's report:\nWarden: read it\./, "step 3, after step 1, goes");
  assert.equal(went("Warden"), 1);
});

test("a step kept by the revision isn't sent again by the run that picks this one up after a break", async () => {
  const revised = planOf(3);
  const first = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [
      { name: "submit_plan", input: { plan: `${PLAN}\n3. (after 1) Warden reads it` } },
      { name: "dispatch", input: { adventurer: "scout", brief: "look", step: 1 } },
    ] }),
    () => ({ status: 400 }), // the Quartermaster's own turn fails: the run breaks off with the plan standing
  ]);
  script = async (b) => {
    if (whoAsks(b) === "Scout") { await revised; return { text: "Scout: found it." }; }
    return first.reply(b);
  };
  await assert.rejects(runExpedition("Look it up, then change the plan", { id: "pick-a" }));
  await runsSettled();
  assert.deepEqual(boardOn("pick-a")?.done, [{ n: 1, who: "Scout", report: "Scout: found it." }], "the board left behind has step 1 done");

  events.length = 0; api.seen.length = 0;
  const again = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: `${PLAN}\n3. (after 1) Warden reads it` } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look", step: 1 } }, { name: "dispatch", input: { adventurer: "warden", brief: "read", step: 3 } }] }),
  ]);
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scout") return { text: "Scout: found it again." };
    if (who === "Warden") return { text: "Warden: read it." };
    return again.reply(b);
  };
  assert.equal((await runExpedition("Carry on", { id: "pick-b", replyTo: "pick-a" })).status, "done");
  assert.equal(went("Scout"), 0, "step 1 isn't sent a second time");
  const both = again.answers.find((a) => /Warden's report/.test(a)) ?? "";
  assert.match(both, /Not sent: step 1 of the plan finished before this expedition was picked up again \(Scout\)/);
  assert.match(both, /Warden's report:\nWarden: read it\./, "and step 3, after it, goes");
});

test("a step the revision reworded or dropped finishes without coming back onto the plan that stands", async () => {
  for (const [id, revision, after] of [
    ["reword", "1. Scout looks up something else\n2. (after 1) Scribe writes it up", /step 2 of the plan starts after step 1 \(not sent yet\)/],
    ["drop", "2. Scribe writes it up\n3. (after 2) Warden reads it", /step 3 of the plan starts after step 2 \(not sent yet\)/],
  ] as const) {
    events.length = 0; api.seen.length = 0;
    const revised = new Promise<void>((ok) => { let plans = 0; const off = onEvent((e: any) => { if (e.type === "plan" && ++plans === 2) { off(); ok(); } }); });
    let boardWhenBack: any = null;
    const qm = quartermaster([
      () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
      () => ({ tools: [{ name: "submit_plan", input: { plan: revision } }, { name: "dispatch", input: { adventurer: "scout", brief: "look", step: 1 } }] }),
      () => { boardWhenBack = boardOn(id); return { tools: [{ name: "dispatch", input: { adventurer: id === "drop" ? "warden" : "scribe", brief: "next", step: id === "drop" ? 3 : 2 } }] }; },
    ]);
    script = async (b) => {
      const who = whoAsks(b);
      if (who === "Scout") { await revised; return { text: "Scout: found it." }; }
      if (who !== "Quartermaster") return { text: `${who}: done.` };
      return qm.reply(b);
    };
    assert.equal((await runExpedition("Change the plan", { id })).status, "done", id);
    assert.match(qm.answers[1], /Scout's report:\nScout: found it\./, id);
    assert.deepEqual(boardWhenBack?.done, [], `${id}: nothing is done on the plan that stands`);
    assert.deepEqual(boardWhenBack?.steps.map((s: any) => s.n), id === "drop" ? [2, 3] : [1, 2], `${id}: the dropped step doesn't bring itself back`);
    assert.match(qm.answers[2], after, `${id}: the step after it is told plainly`);
  }
});

test("two steps out when the plan is revised: the one it kept is done on the plan that stands, the one it reworded isn't", async () => {
  const PLAN3 = "1. Scout looks it up\n2. Scribe drafts it\n3. (after 1, 2) Warden reads it";
  const revised = new Promise<void>((ok) => { let plans = 0; const off = onEvent((e: any) => { if (e.type === "plan" && ++plans === 2) { off(); ok(); } }); });
  let boardWhenBack: any = null;
  const qm = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN3 } }] }),
    () => ({ tools: [
      { name: "submit_plan", input: { plan: PLAN3.replace("Scribe drafts it", "Scribe drafts it twice over") } },
      { name: "dispatch", input: { adventurer: "scout", brief: "look", step: 1 } },
      { name: "dispatch", input: { adventurer: "scribe", brief: "draft", step: 2 } },
    ] }),
    () => { boardWhenBack = boardOn("two-out"); return { tools: [{ name: "dispatch", input: { adventurer: "warden", brief: "read", step: 3 } }] }; },
  ]);
  script = async (b) => {
    const who = whoAsks(b);
    if (who === "Scout" || who === "Scribe") { await revised; return { text: `${who}: done.` }; }
    if (who === "Warden") return { text: "Warden: read it." };
    return qm.reply(b);
  };
  assert.equal((await runExpedition("Two at once, then change the plan", { id: "two-out" })).status, "done");
  assert.deepEqual(boardWhenBack?.done.map((d: any) => d.n), [1]);
  assert.match(qm.answers[2], /step 3 of the plan starts after step 2 \(not sent yet\)\./, "step 3 waits on step 2 only: step 1 is done");
  assert.equal(went("Warden"), 0);
});

// Through Claude Code, calls reach the camp one by one as the model makes them, so a dispatch can
// arrive after the revision while a step sent before it is still out. Here the tools are called in
// that order directly.
test("a step still out when the plan is revised is still out on the plan that stands: a step after it waits for it", async () => {
  const qm = quartermasterSpec();
  const call = (name: string, input: object) => qm.tools.find((t) => "name" in t.def && t.def.name === name)!.run!(input);
  let letScoutBack!: () => void;
  const scoutHeld = new Promise<void>((ok) => { letScoutBack = ok; });
  script = async (b) => {
    const who = whoAsks(b);
    if (who === "Scout") { await scoutHeld; return { text: "Scout: found it." }; }
    return { text: `${who}: done.` };
  };
  await withExpedition({ id: "one-by-one" }, async () => {
    assert.match(String(await call("submit_plan", { plan: PLAN })), /approved the plan/);
    const scout = call("dispatch", { adventurer: "scout", brief: "look", step: 1 });
    await new Promise((ok) => setTimeout(ok, 50)); // the Scout is out
    assert.match(String(await call("submit_plan", { plan: `${PLAN}\n3. (after 1) Warden reads it` })), /approved the plan/);
    const warden = call("dispatch", { adventurer: "warden", brief: "read", step: 3 });
    await new Promise((ok) => setTimeout(ok, 200)); // well past the settle time: a step not out would be refused by now
    assert.equal(went("Warden"), 0, "the Warden waits for step 1");
    letScoutBack();
    assert.match(String(await scout), /Scout's report:\nScout: found it\./);
    assert.match(String(await warden), /Warden's report:\nWarden: done\./, "and goes once it's back");
  });
  assert.ok(events.some((e) => e.type === "notice" && /Step 3 is ready, and starts by itself once step 1 is back/.test(e.text)));
});
