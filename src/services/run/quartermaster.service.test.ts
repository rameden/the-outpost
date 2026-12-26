// A plan revised while one of its steps is still out (the run-loop review's SP-3). The step's quest
// was sent under the board that stood then; the revision stands a new one. What the quest comes
// back with lands on the board that stands, as long as the revision kept that step (same number,
// same words): a step after it sees it done, the board on disk has it, and a run that picks this
// one up doesn't send it again. A step the revision reworded or dropped finishes without coming back.
// Below those: what a run picked up after a break still has of the one that broke off (SP-4), and
// a run you stopped (F4): Resume carries on from what it kept, a new message starts clean.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, readdirSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, systemText, whoAsks, type Reply } from "../../../tests/helpers/fake-api.ts";

enterSandbox("quartermaster");
process.env.OUTPOST_STEP_SETTLE_MS = "40"; // how long a step waits for the rest of its turn's dispatches before it's refused
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before agent.service.ts loads

const { runExpedition, runChat, runDirect, quartermasterSpec } = await import("./quartermaster.service.ts");
const { withExpedition } = await import("./context.service.ts");
const { setAsker } = await import("./ask.service.ts");
const { onEvent } = await import("./events.service.ts");
const { setRetryWaitsForTests } = await import("./retry.service.ts");
const { RUNS_DIR, runsSettled } = await import("../../stores/runstore.store.ts");
const { rl } = await import("../../tools/tools.tool.ts");

const asked: any[] = []; // every card that went up
setAsker(async (q) => { asked.push(q); return ""; }); // every plan is approved as it stands
setRetryWaitsForTests([]); // a reply that fails here fails for good
const events: any[] = [];
onEvent((e) => events.push(e));
after(async () => { setRetryWaitsForTests(null); rl.close(); await api.close(); });
beforeEach(() => { events.length = 0; api.seen.length = 0; asked.length = 0; });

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
// Stop, as the queue presses it (queue.service.ts, stopWork): said to be yours, then the run's signal aborted.
const { youStopped } = await import("./kept.service.ts");
const stopNow = (c: AbortController) => { youStopped(c.signal); c.abort(); };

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
  assert.deepEqual(boardOn("pick-a")?.done, [{ n: 1, who: "Scout", report: "Scout: found it.", work: { status: "done", places: [] } }], "the board left behind has step 1 done, with where its work is: it changed no folder");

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

// ---------- What a run picked up after a break still has of the one that broke off (SP-4) ----------
// The run breaks off (its own turn fails) after a step came back done, and a reply picks it up. That
// step's quest ended on its own terms, so its saved transcript (runstore) went with it: what a fix
// that follows it goes back with has to come from somewhere that outlives the run.

test("a fix that follows a step finished before the break goes back with that step's transcript", async () => {
  const sentBack = (b: any) => /Outpost note: you finished this work/.test(JSON.stringify(b.messages.at(-1).content));
  const first = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
    () => ({ status: 400 }), // the Quartermaster's own turn fails: the run breaks off with step 1 done
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it in the changelog." } : first.reply(b));
  await assert.rejects(runExpedition("Look it up, then write it up", { id: "follows-a" }));
  await runsSettled();
  assert.deepEqual(boardOn("follows-a")?.done.map((d: any) => d.n), [1]);

  events.length = 0; api.seen.length = 0;
  const again = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "the version is wrong: look again", follows: 1 } }] }),
  ]);
  let kept: any;
  script = (b) => {
    if (whoAsks(b) !== "Scout") return again.reply(b);
    kept = boardOn("follows-a"); // as this run left it, were it to break off too
    return { text: sentBack(b) ? "Scout: fixed the version." : "Scout: started over." };
  };
  assert.equal((await runExpedition("Carry on", { id: "follows-b", replyTo: "follows-a" })).status, "done");
  assert.equal(kept?.run, "follows-b");
  assert.deepEqual(kept?.sessions?.map((s: any) => [s.n, s.who]), [[1, "scout"]], "the pick-up keeps where the transcript is, for the run after it");
  const scout = api.seen.filter((s) => s.who === "Scout").map((s) => s.body.messages);
  assert.equal(scout.length, 1);
  assert.equal(scout[0].length, 3, "the brief, the report, and why it's back");
  assert.match(JSON.stringify(scout[0][0].content), /look it up/, "starting from the brief it was first given");
  assert.match(JSON.stringify(scout[0][1].content), /Scout: found it in the changelog\./, "its own report is still there");
  assert.match(JSON.stringify(scout[0][2].content), /you finished this work[\s\S]*the version is wrong: look again/);
  assert.ok(events.some((e) => e.type === "notice" && /^Scout picks step 1's work back up/.test(e.text)));
  assert.match(again.answers.join("\n"), /Scout's report:\nScout: fixed the version\./);
});

test("the member the user named is still the one they asked for after the run is picked up", async () => {
  const first = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: "1. Wizard audits pull request 42\n2. (after 1) Scribe writes it up" } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "wizard", brief: "audit it", step: 1 } }] }),
    () => ({ status: 400 }),
  ]);
  script = (b) => (whoAsks(b) === "Wizard" ? { text: "Wizard: audited." } : first.reply(b));
  await assert.rejects(runExpedition("Can we have our @wizard audit pull request 42?", { id: "named-a" }));
  await runsSettled();

  events.length = 0; api.seen.length = 0;
  const again = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: "1. Wizard audits pull request 42\n2. (after 1) Scribe writes it up" } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "wizard", brief: "look at the tests too", follows: 1 } }] }),
  ]);
  let kept: any;
  script = (b) => {
    if (whoAsks(b) !== "Wizard") return again.reply(b);
    kept = boardOn("named-a");
    return { text: "That's the Warden's job." };
  };
  assert.equal((await runExpedition("Carry on", { id: "named-b", replyTo: "named-a" })).status, "done");
  assert.deepEqual(kept?.named, { id: "wizard", name: "Wizard" }, "and keeps it for the run after it");
  const qm = api.seen.find((s) => s.who === "Quartermaster")!;
  assert.match(systemText(qm.body), /## Who the user asked for\nThe user named Wizard in their message/, "the Quartermaster is still told who was asked for");
  assert.match(again.answers.join("\n"), /The user asked for Wizard by name, so don't send it to Warden on your own\. Ask the user/,
    "their turning it down goes to the user, not on to the Warden");
});

// The first run of each of the two below: @scout named, step 1 done by the Scout, then the break.
async function brokeOffAfterStep1(id: string) {
  const first = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
    () => ({ status: 400 }),
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it." } : first.reply(b));
  await assert.rejects(runExpedition("Can our @scout look it up, then write it up?", { id }));
  await runsSettled();
  events.length = 0; api.seen.length = 0;
}
async function pickUpWithFix(id: string, replyTo: string) {
  const again = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look again", follows: 1 } }] }),
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: looked again." } : again.reply(b));
  assert.equal((await runExpedition("Carry on", { id, replyTo })).status, "done");
  return {
    scout: api.seen.filter((s) => s.who === "Scout").map((s) => s.body.messages.length),
    system: systemText(api.seen.find((s) => s.who === "Quartermaster")!.body),
    backWith: events.some((e) => e.type === "notice" && /^Scout picks step 1's work back up/.test(e.text)),
  };
}

test("a board saved before these were kept is picked up as it always was: the fix starts cold, and nobody is taken as named", async () => {
  await brokeOffAfterStep1("older-a");
  const path = `${RUNS_DIR}/older-a_plan-board.json`;
  const { sessions, named, ...older } = JSON.parse(readFileSync(path, "utf8"));
  assert.ok(sessions?.length && named, "this run kept both");
  writeFileSync(path, JSON.stringify(older));
  const r = await pickUpWithFix("older-b", "older-a");
  assert.deepEqual(r.scout, [1], "the brief alone, as before");
  assert.equal(r.backWith, false);
  assert.doesNotMatch(r.system, /## Who the user asked for/);
});

test("a step's transcript that is no longer where it was kept: the fix starts cold instead of failing", async () => {
  await brokeOffAfterStep1("gone-a");
  const board = boardOn("gone-a");
  rmSync(board.sessions[0].file);
  const r = await pickUpWithFix("gone-b", "gone-a");
  assert.deepEqual(r.scout, [1]);
  assert.equal(r.backWith, false, "nobody is told it went back with what isn't there");
  assert.match(r.system, /## Who the user asked for\nThe user named Scout/);
});

// ---------- A run you stopped (F4) ----------
// The plan is approved, step 1 comes back, and Stop lands while the Quartermaster's next reply is on its way.
async function stoppedAfterStep1(id: string) {
  const c = new AbortController();
  const qm = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
    () => { stopNow(c); return { delayMs: 40, text: "never heard" }; },
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it." } : qm.reply(b));
  assert.equal((await runExpedition("Look it up and write it up", { id, signal: c.signal })).status, "stopped");
  await runsSettled();
  events.length = 0; api.seen.length = 0; asked.length = 0;
}
const keptFor = (thread: string) => readdirSync(RUNS_DIR).filter((n) => n.startsWith(`${thread}_`) && n.endsWith(".json")).sort();
const firstSent = (who: string) => JSON.stringify(api.seen.find((s) => s.who === who)?.body.messages ?? []);
const RESTORED = /Outpost note: this task broke off part-way/;

test("a run you stopped keeps its plan, and Resume carries on under it: no plan again, no card, the finished step isn't sent again", async () => {
  await stoppedAfterStep1("stop-a");
  assert.deepEqual(boardOn("stop-a")?.done, [{ n: 1, who: "Scout", report: "Scout: found it.", work: { status: "done", places: [] } }], "the board is kept, step 1 done");
  assert.equal(boardOn("stop-a")?.approved, true, "as a plan you approved");
  assert.ok(keptFor("stop-a").includes("stop-a_quartermaster.json"), "and so is the Quartermaster's transcript");

  // Resume. This Quartermaster asks for both steps: step 1 is answered with its record.
  const again = quartermaster([
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }, { name: "dispatch", input: { adventurer: "scribe", brief: "write it up", step: 2 } }] }),
  ]);
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scout") return { text: "Scout: found it again." };
    if (who === "Scribe") return { text: "Scribe: written." };
    return again.reply(b);
  };
  assert.equal((await runExpedition("Pick up where this left off and finish the job.", { id: "stop-b", replyTo: "stop-a", resume: true })).status, "done");
  assert.match(firstSent("Quartermaster"), /approved the plan[\s\S]*Scout: found it\.[\s\S]*Outpost note: this task broke off part-way/, "the Quartermaster carries on from its own transcript");
  assert.equal(asked.filter((q) => q.kind === "plan").length, 0, "nobody is asked to approve the plan again");
  assert.doesNotMatch(again.answers.join("\n"), /Blocked: submit your plan/, "and a dispatch isn't held for one");
  assert.equal(went("Scout"), 0, "step 1 isn't sent a second time");
  // (answers[0] is what its restored transcript ended on; answers[1] is what this run's first turn got back.)
  assert.match(again.answers[1], /Not sent: step 1 of the plan finished before this expedition was picked up again \(Scout\)/);
  assert.match(again.answers[1], /Scribe's report:\nScribe: written\./, "and step 2, after it, goes");
  assert.deepEqual(events.find((e) => e.type === "plan")?.done, [1], "the plan's list goes out as it stands, step 1 done");
  await runsSettled();
  assert.deepEqual(keptFor("stop-a"), [], "over now: nothing of either run is kept");
});

test("the plan you approved, submitted again word for word after Resume, isn't asked about twice; a different one is", async () => {
  await stoppedAfterStep1("same-a");
  const again = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "submit_plan", input: { plan: `${PLAN}\n3. (after 2) Warden reads it` } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "write it up", step: 2 } }] }),
  ]);
  script = (b) => (whoAsks(b) === "Scribe" ? { text: "Scribe: written." } : again.reply(b));
  assert.equal((await runExpedition("Pick up where this left off and finish the job.", { id: "same-b", replyTo: "same-a", resume: true })).status, "done");
  assert.match(again.answers[1], /This plan already stands: the user approved it/);
  assert.match(again.answers[2], /The user approved the plan/);
  assert.deepEqual(asked.filter((q) => q.kind === "plan").map((q) => q.body), [`${PLAN}\n3. (after 2) Warden reads it`], "only the plan that changed went on a card");
  assert.match(again.answers[3], /Scribe's report/);
});

test("Stop landing on a plan card isn't the plan turned down: the plan the run was under is kept as approved for Resume", async () => {
  // Step 1 is back and the Quartermaster puts a changed plan to you. Stop answers its card with a
  // no, as it does every waiting card.
  const c = new AbortController();
  const CHANGED = `${PLAN}\n3. (after 2) Warden reads it`;
  setAsker(async (q) => { asked.push(q); if (q.body === CHANGED) { stopNow(c); return "n"; } return ""; });
  try {
    const qm = quartermaster([
      () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
      () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
      () => ({ tools: [{ name: "submit_plan", input: { plan: CHANGED } }] }),
      () => ({ text: "never heard" }),
    ]);
    script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it." } : qm.reply(b));
    assert.equal((await runExpedition("Look it up and write it up", { id: "card-a", signal: c.signal })).status, "stopped");
  } finally { setAsker(async (q) => { asked.push(q); return ""; }); }
  await runsSettled();
  const board = boardOn("card-a");
  assert.equal(board?.approved, true, "still the plan you approved");
  assert.equal(board?.steps.length, 2, "and still the plan as it stood, not the one Stop cut short");
  assert.deepEqual(board?.done.map((d: any) => d.n), [1]);
});

test("a new message after a run you stopped starts clean: nothing of the stopped run reaches it, and what was kept is let go", async () => {
  await stoppedAfterStep1("clean-a");
  assert.ok(keptFor("clean-a").length >= 3, "kept until then: the board, the transcript, the mark that you stopped it");
  let keptAtStart: string[] = [];
  const next = quartermaster([
    () => { keptAtStart = keptFor("clean-a"); return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "write it up", step: 2 } }] }; },
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it afresh." } : next.reply(b));
  assert.equal((await runExpedition("Never mind that. Look it up from scratch.", { id: "clean-b", replyTo: "clean-a" })).status, "done");
  assert.doesNotMatch(firstSent("Quartermaster"), RESTORED, "no transcript is restored to it");
  assert.equal(api.seen.find((s) => s.who === "Quartermaster")!.body.messages.length, 1, "it starts from the message alone");
  assert.deepEqual(keptAtStart.filter((n) => !/^clean-a_(quartermaster|carried-on)\.json$/.test(n)), [], "the stopped run's board is gone before it does anything");
  assert.match(next.answers[0], /Blocked: submit your plan/, "the stopped run's approval doesn't carry over");
  assert.equal(asked.filter((q) => q.kind === "plan").length, 1, "its own plan is asked about");
  assert.equal(went("Scout"), 1, "and step 1 is sent: it isn't taken as done");
  // Resume on the stopped run after that finds nothing to carry on either.
  events.length = 0; api.seen.length = 0;
  script = () => ({ text: "Nothing to pick up." });
  await runExpedition("Pick up where this left off and finish the job.", { id: "clean-c", replyTo: "clean-a", resume: true });
  assert.doesNotMatch(firstSent("Quartermaster"), RESTORED);
});

test("Stop, and the outpost closes while the run winds down: it is still the run you stopped, so a new message starts clean and Resume alone would carry it on", async () => {
  const { markCampClosing, OPS_DIR } = await import("./oplog.service.ts");
  const { stoppedByYou } = await import("../../stores/runchain.store.ts");
  const c = new AbortController();
  const qm = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
    // Stop is pressed (queue.service.ts, stopWork, says whose doing it is), and before the run has
    // come back the outpost starts to close.
    () => { youStopped(c.signal); c.abort(); markCampClosing(); return { delayMs: 40, text: "never heard" }; },
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it." } : qm.reply(b));
  try {
    assert.equal((await runExpedition("Look it up and write it up", { id: "wind-a", signal: c.signal })).status, "stopped");
  } finally { markCampClosing(false); }
  await runsSettled();
  assert.equal(stoppedByYou("wind-a", "wind-a"), true, "marked as stopped by you, not left as a break");
  const kinds = readFileSync(`${OPS_DIR}/wind-a_quartermaster.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).kind);
  assert.equal(kinds.at(-1), "run_stopped", "and so is its journal, which then isn't kept for ever");
  assert.equal(boardOn("wind-a")?.approved, true);

  events.length = 0; api.seen.length = 0; asked.length = 0;
  const next = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it afresh." } : next.reply(b));
  assert.equal((await runExpedition("Never mind that. Look it up from scratch.", { id: "wind-b", replyTo: "wind-a" })).status, "done");
  assert.doesNotMatch(firstSent("Quartermaster"), RESTORED, "no transcript is restored to it");
  assert.equal(asked.filter((q) => q.kind === "plan").length, 1, "its own plan is asked about");
  assert.equal(went("Scout"), 1, "and step 1 is sent: it isn't taken as done");
  await runsSettled();
  assert.deepEqual(keptFor("wind-a"), [], "what the stopped run left is let go");
});

test("a run you stopped that had itself picked up a run that broke off: a new message lets go of both", async () => {
  // late-a breaks off after step 1; late-b picks it up and is stopped before it sends anyone.
  await brokeOffAfterStep1("late-a");
  const c = new AbortController();
  script = (b) => { if (whoAsks(b) === "Quartermaster") { stopNow(c); return { delayMs: 40, text: "never heard" }; } return { text: "ok" }; };
  assert.equal((await runExpedition("Carry on", { id: "late-b", replyTo: "late-a", signal: c.signal })).status, "stopped");
  await runsSettled();
  assert.equal(boardOn("late-a")?.run, "late-b", "the board is the stopped run's now");
  api.seen.length = 0;
  script = () => ({ text: "Started over." });
  assert.equal((await runExpedition("Start over", { id: "late-c", replyTo: "late-b" })).status, "done");
  assert.doesNotMatch(firstSent("Quartermaster"), RESTORED);
  await runsSettled();
  assert.deepEqual(keptFor("late-a"), []);
});

test("a plain chat you stopped: Resume gets its transcript back, a new message doesn't", async () => {
  const stopped = async (id: string) => {
    const c = new AbortController();
    script = () => { stopNow(c); return { delayMs: 40, text: "never heard" }; };
    assert.equal((await runChat("What's the tallest mountain?", { id, signal: c.signal })).status, "stopped");
    await runsSettled();
    api.seen.length = 0;
    script = () => ({ text: "Everest." });
  };
  await stopped("chat-a");
  assert.equal((await runChat("Pick up where this left off and finish the job.", { id: "chat-b", replyTo: "chat-a", resume: true })).status, "done");
  assert.match(JSON.stringify(api.seen[0].body.messages), /tallest mountain[\s\S]*Outpost note: this task broke off part-way/);
  await stopped("chat-c");
  assert.equal((await runChat("And the deepest lake?", { id: "chat-d", replyTo: "chat-c" })).status, "done");
  assert.doesNotMatch(JSON.stringify(api.seen[0].body.messages), RESTORED);
  await runsSettled();
  assert.deepEqual([...keptFor("chat-a"), ...keptFor("chat-c")], []);
});

// ---------- Beside a kept run, not after it (the gap review of 12/16/2026) ----------

test("a job that fires in the conversation after a run you stopped works beside it: Resume still gets the Quartermaster's transcript and the plan, and the finished step isn't sent again", async () => {
  await stoppedAfterStep1("beside-a");
  const before = keptFor("beside-a");
  // The job's run: the same Quartermaster, in the same conversation, started by nobody typing.
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: nothing new." } : { text: "Nightly check: nothing to do." });
  assert.equal((await runExpedition("The nightly check", { id: "beside-job", replyTo: "beside-a", by: "job:nightly", unattended: true })).status, "done");
  assert.doesNotMatch(firstSent("Quartermaster"), RESTORED, "it takes nothing up");
  await runsSettled();
  assert.deepEqual(keptFor("beside-a"), before, "and leaves what the stopped run kept as it was");
  events.length = 0; api.seen.length = 0; asked.length = 0;

  const again = quartermaster([
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }, { name: "dispatch", input: { adventurer: "scribe", brief: "write it up", step: 2 } }] }),
  ]);
  script = (b) => {
    const who = whoAsks(b);
    if (who === "Scout") return { text: "Scout: found it again." };
    if (who === "Scribe") return { text: "Scribe: written." };
    return again.reply(b);
  };
  assert.equal((await runExpedition("Pick up where this left off and finish the job.", { id: "beside-b", replyTo: "beside-a", resume: true })).status, "done");
  assert.match(firstSent("Quartermaster"), /approved the plan[\s\S]*Scout: found it\.[\s\S]*Outpost note: this task broke off part-way/, "the Quartermaster carries on from the stopped run's transcript, not the job's");
  assert.doesNotMatch(firstSent("Quartermaster"), /nightly check/i);
  assert.equal(asked.filter((q) => q.kind === "plan").length, 0, "under the plan you approved");
  assert.equal(went("Scout"), 0, "step 1 isn't sent a second time");
  await runsSettled();
  assert.deepEqual(keptFor("beside-a"), [], "over now: nothing is kept");
});

test("you stop a run, a job's turn lands in the conversation, then you send a message: the message starts clean and lets the stopped run go, and Resume on the older turn starts over", async () => {
  await stoppedAfterStep1("then-a");
  script = () => ({ text: "Nightly check: nothing to do." });
  assert.equal((await runExpedition("The nightly check", { id: "then-job", replyTo: "then-a", by: "job:nightly", unattended: true })).status, "done");
  await runsSettled();
  assert.ok(keptFor("then-a").includes("then-a_quartermaster.json"), "kept through the job's turn");
  events.length = 0; api.seen.length = 0; asked.length = 0;

  // Your message goes to the latest turn, which is the job's.
  let keptAtStart: string[] = ["?"];
  const next = quartermaster([
    () => { keptAtStart = keptFor("then-a"); return { tools: [{ name: "submit_plan", input: { plan: PLAN } }] }; },
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up", step: 1 } }] }),
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it afresh." } : next.reply(b));
  assert.equal((await runExpedition("Never mind that. Look it up from scratch.", { id: "then-b", replyTo: "then-job" })).status, "done");
  assert.doesNotMatch(firstSent("Quartermaster"), RESTORED, "no transcript is restored to it");
  assert.deepEqual(keptAtStart.filter((n) => !/^then-a_(quartermaster|carried-on)\.json$/.test(n)), [], "what the stopped run kept is gone before it does anything");
  assert.equal(asked.filter((q) => q.kind === "plan").length, 1, "its own plan is asked about");
  assert.equal(went("Scout"), 1, "and step 1 is sent: it isn't taken as done");
  await runsSettled();
  assert.deepEqual(keptFor("then-a"), [], "nothing of the stopped run is left");

  // Resume is still on the older turn in the page. Pressed now, it has nothing to carry on.
  events.length = 0; api.seen.length = 0; asked.length = 0;
  script = () => ({ text: "Nothing to pick up." });
  await runExpedition("Pick up where this left off and finish the job.", { id: "then-c", replyTo: "then-a", resume: true });
  assert.doesNotMatch(firstSent("Quartermaster"), RESTORED);
  assert.equal(api.seen.find((s) => s.who === "Quartermaster")!.body.messages.length, 1, "it starts from the message alone");
});

test("a goal's round in a plain chat after a run you stopped lets nothing go: Resume still gets the chat's transcript back", async () => {
  const c = new AbortController();
  script = () => { stopNow(c); return { delayMs: 40, text: "never heard" }; };
  assert.equal((await runChat("What's the tallest mountain?", { id: "goal-a", signal: c.signal })).status, "stopped");
  await runsSettled();
  const before = keptFor("goal-a");
  api.seen.length = 0;
  script = () => ({ text: "Still working on it." });
  assert.equal((await runChat("Keep going towards the goal.", { id: "goal-round", replyTo: "goal-a", by: "goal" })).status, "done");
  assert.doesNotMatch(JSON.stringify(api.seen[0].body.messages), RESTORED, "the round starts clean");
  await runsSettled();
  assert.deepEqual(keptFor("goal-a"), before, "and what the stopped chat kept is as it was");
  api.seen.length = 0;
  script = () => ({ text: "Everest." });
  assert.equal((await runChat("Pick up where this left off and finish the job.", { id: "goal-b", replyTo: "goal-a", resume: true })).status, "done");
  assert.match(JSON.stringify(api.seen[0].body.messages), /tallest mountain[\s\S]*Outpost note: this task broke off part-way/);
  assert.doesNotMatch(JSON.stringify(api.seen[0].body.messages), /Keep going towards the goal/);
});

test("someone stepping in after a run that broke off takes nothing up: the same crew member's quest is still the reply's to carry on, transcript and all", async () => {
  const { markCampClosing } = await import("./oplog.service.ts");
  const c = new AbortController();
  const qm = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up" } }] }),
  ]);
  // The outpost closes while the Scout is out on a quest sent without a plan step: the same kind
  // of work as a turn of the Scout's own, so it is what someone stepping in could be handed.
  script = (b) => { if (whoAsks(b) !== "Scout") return qm.reply(b); markCampClosing(); c.abort(); return { delayMs: 40, text: "never heard" }; };
  try {
    assert.equal((await runExpedition("Have the scout look it up", { id: "step-a", signal: c.signal })).status, "stopped");
  } finally { markCampClosing(false); }
  await runsSettled();
  assert.ok(keptFor("step-a").includes("step-a_scout.json"), "the Scout's transcript is kept for whatever replies");
  events.length = 0; api.seen.length = 0;

  // You ask the Scout for a second opinion in that conversation: one turn, beside the run that broke off.
  script = () => ({ text: "Scout: looks fine to me." });
  const said = await runDirect("scout", "A second opinion on this?", "direct", undefined, undefined, "step-in", "step-a", { aside: true });
  assert.equal(said?.status, "done");
  assert.doesNotMatch(firstSent("Scout"), RESTORED, "the quest's transcript isn't handed to it");
  assert.match(systemText(api.seen.find((s) => s.who === "Scout")!.body), /The conversation you're stepping into[\s\S]*Have the scout look it up[\s\S]*dispatch \{"adventurer":"scout","brief":"look it up"\}/,
    "it still answers with the run that broke off in view: the conversation, with what that run had done");
  await runsSettled();
  assert.ok(keptFor("step-a").includes("step-a_scout.json"), "and is still there when it has finished");
  events.length = 0; api.seen.length = 0;

  // The reply carries the run on: the Scout's quest gets its own transcript back.
  const again = quartermaster([
    () => ({ tools: [{ name: "submit_plan", input: { plan: PLAN } }] }),
    () => ({ tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look it up" } }] }),
  ]);
  script = (b) => (whoAsks(b) === "Scout" ? { text: "Scout: found it." } : again.reply(b));
  assert.equal((await runExpedition("Carry on", { id: "step-b", replyTo: "step-a" })).status, "done");
  assert.match(firstSent("Scout"), RESTORED, "the quest carries on from where it broke off");
});

// What a plan's card is given beside its steps (forecast.service.ts): a time for each step that is
// the Engineer's, from the quest log, and nothing else. The plan is asked about either way.
test("a plan's card carries what each of the Artificer's steps usually takes, and no other step's", async () => {
  const qm = quartermasterSpec();
  const call = (name: string, input: object) => qm.tools.find((t) => "name" in t.def && t.def.name === name)!.run!(input);
  const BUILD = "1. Scout looks it up\n2. (after 1) Artificer builds it\n3. (after 2) Scribe writes it up";
  const cards = () => asked.filter((q) => q.kind === "plan");
  await withExpedition({ id: "times-none" }, async () => { assert.match(String(await call("submit_plan", { plan: BUILD })), /approved the plan/); });
  assert.equal("estimates" in cards()[0], false, "too little history: the card has no times, and the plan was still put to you");

  const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  const quest = (who: string, i: number) => JSON.stringify({ time: new Date(Date.parse("2026-11-01T09:00:00.000Z") + i * 3_600_000).toISOString(), kind: "quest", character: who, task: "t", result: "r", status: "done", model: "claude-opus-5-5", turns: 1, seconds: 240, usage, costUsd: 0.5 }) + "\n";
  appendFileSync("camp/quest-log.jsonl", Array.from({ length: 8 }, (_, i) => quest("Artificer", i) + quest("Scout", i)).join(""));
  asked.length = 0; events.length = 0;
  await withExpedition({ id: "times-some" }, async () => { assert.match(String(await call("submit_plan", { plan: BUILD })), /approved the plan/); });
  const four = { mid: 240, low: 240, high: 240 };
  assert.deepEqual(cards()[0].estimates.map((e: any) => [e.n, e.seconds]), [[2, four]], "the Artificer's step alone: the Scout has as much history and no time");
  assert.deepEqual(events.find((e) => e.type === "ask" && e.kind === "plan").estimates, cards()[0].estimates, "and it goes out to the page with the card");

  asked.length = 0;
  await withExpedition({ id: "times-other" }, async () => { assert.match(String(await call("submit_plan", { plan: PLAN })), /approved the plan/); });
  assert.equal("estimates" in cards()[0], false, "a plan with no step of theirs has none");
});
