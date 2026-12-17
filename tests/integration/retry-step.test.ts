// A plan step that came back unfinished, sent again from its row on the page while the run goes on
// (quartermaster.service.ts, retryStep): the same crew member goes back out with the same brief, the
// Quartermaster waits for it instead of finishing, and its report reaches him alone. Against a fake API.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("retry-step");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const { runExpedition, retryStep } = await import("../../src/services/run/quartermaster.service.ts");
const { newSteering } = await import("../../src/services/run/context.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

setAsker(async () => ""); // the plan is approved as it stands
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: () => boolean) => { for (let i = 0; i < 1000 && !what(); i++) await sleep(10); return what(); };
const gate = () => { let open!: () => void; const p = new Promise<void>((ok) => (open = ok)); return { p, open }; };
const said = (b: any) => JSON.stringify(b.messages);

test("a failed step sent again from the page: it goes back out, and the Quartermaster waits for its report before he finishes", async () => {
  const scribe = gate(), scoutAgain = gate();
  let scouts = 0, failing = true, qmTurns = 0, qmLast = "", scoutBriefs: string[] = [], scribeSaw = "";
  script = async (b) => {
    const who = whoAsks(b);
    if (who === "Scout") {
      scouts++;
      scoutBriefs.push(said(b));
      if (failing) return { text: "…", stop: null }; // until it is sent again, it fails (a reply that names no reason ends the run as failed)
      await scoutAgain.p;
      return { text: "Scout: the answer is 42." };
    }
    if (who === "Scribe") { scribeSaw = said(b); await scribe.p; return { text: "Scribe: written." }; }
    qmTurns++;
    qmLast = said(b);
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks it up\n2. Scribe writes it up" } }] };
    if (lastToolResults(b).includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "scout", brief: "look up the answer", step: 1 } },
      { name: "dispatch", input: { adventurer: "scribe", brief: "write it up", step: 2 } },
    ] };
    return { text: "All done." };
  };
  const steering = newSteering();
  const going = runExpedition("Look it up and write it up", { id: "run-retry", steering });

  // Step 1 came back with an error while step 2 is still out: it's sent again from the page.
  // (It stops failing in the same breath as it's sent again, so only the first time fails.)
  let sentAgain = false;
  await until(() => { if (!sentAgain) { failing = false; sentAgain = retryStep("run-retry", 1).ok; failing = !sentAgain; } return sentAgain; });
  assert.ok(sentAgain, "step 1 could be sent again once it failed");
  const firstTime = scouts;
  assert.equal(retryStep("run-retry", 1).ok, false, "not twice while it's out");
  assert.equal(retryStep("run-retry", 2).ok, false, "step 2 is still out: nothing to send again");
  assert.ok(await until(() => scouts === firstTime + 1));
  assert.match(scoutBriefs.at(-1)!, /look up the answer/, "the same brief");

  // Step 2 comes back and the Quartermaster would finish, but the step sent again is still out.
  scribe.open();
  await sleep(300);
  const turnsBefore = qmTurns;
  scoutAgain.open();
  const r = await going;
  assert.equal(r.status, "done");
  assert.ok(qmTurns > turnsBefore, "he took another turn once the step sent again was back");
  assert.match(qmLast, /sent it again from its row on the page/);
  assert.match(qmLast, /the answer is 42/, "with its report");
  assert.doesNotMatch(scribeSaw, /sent it again/, "the report was said to the Quartermaster alone");
  assert.equal(retryStep("run-retry", 1).ok, false, "the run is over: a reply carries it on instead");
});
