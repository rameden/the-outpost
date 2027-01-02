// End to end against a fake, streaming API: expeditions, the plan gate, parallel quests,
// budgets, Stop, cut-off replies, refusals, and what goes into every prompt.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { enterSandbox } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, systemText, whoAsks, type Reply } from "../helpers/fake-api.ts";

enterSandbox("agent");
let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url; // must be set before src/services/run/agent.service.ts loads

const { runExpedition, runDirect, namedIn } = await import("../../src/services/run/quartermaster.service.ts");
const { namesMember } = await import("../../src/services/crew/crew.service.ts");
const { oneStep } = await import("../../src/services/run/plans.service.ts");
const { preview, toolTab } = await import("../../src/services/run/agent.service.ts");
const { setAsker } = await import("../../src/services/run/ask.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { setBudgetUsd, setAgentSettings, setAdhdReplies } = await import("../../src/services/outposts/settings.service.ts");
const { recentSessions } = await import("../../src/services/memory/memory.service.ts");
const { rl, withoutLeadingSleep, CAMP_ROOT } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });

let asks: { kind: string; body: string }[] = [];
let answer = "";
setAsker(async (q) => { asks.push({ kind: q.kind, body: q.body }); return answer; });
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => { asks = []; answer = ""; events.length = 0; api.seen.length = 0; setBudgetUsd(null); });

// A reply that isn't sent until the file is over: a run that comes back while it's still held
// came back without waiting for it, however slow the machine is. (One that waited would wait for
// good: it's failed after half a minute instead.)
const held: (() => void)[] = [];
after(() => { for (const go of held) go(); });
const heldReply = (r: Reply) => new Promise<Reply>((ok) => held.push(() => ok(r)));
const withoutWaiting = <T>(run: Promise<T>) => Promise.race([run, new Promise<never>((_, no) => setTimeout(() => no(new Error("it waited for the reply")), 30_000).unref())]);

test("plan gate: nothing is dispatched until you approve the plan", async () => {
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scout") return { text: "REPORT: found it." };
    if (isFirstTurn(b)) return { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "go" } }] };
    if (res.includes("Blocked")) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout researches\n2. I sum it up" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "go" } }] };
    return { text: "Done." };
  };
  const r = await runExpedition("Research something");
  assert.equal(r.status, "done");
  assert.deepEqual(asks.map((a) => a.kind), ["plan"]);
  assert.equal(api.seen.filter((s) => s.who === "Scout").length, 1, "the Scout went exactly once, after approval");
});

test("a plan of one step goes ahead without asking, and the feed says what started", async () => {
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scout") return { text: "REPORT: found it." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout researches\n\nAssumes the docs are current." } }] };
    if (res.includes("plan of one step")) return { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "go" } }] };
    return { text: "Done." };
  };
  const r = await runExpedition("Research something small");
  assert.equal(r.status, "done");
  assert.deepEqual(asks, [], "nobody was asked");
  assert.equal(api.seen.filter((s) => s.who === "Scout").length, 1, "the Scout went");
  assert.ok(events.some((e) => e.type === "notice" && e.opens && /One step, so started without asking: Scout researches/.test(e.text)), "said as the run's opening line");
  // One line of text is one step too; anything longer without numbers is a plan to look at.
  assert.equal(oneStep("Artificer changes the colour."), true);
  assert.equal(oneStep("First the Scout looks.\nThen the Scribe writes."), false);
  assert.equal(oneStep("1. One\n2. Two"), false);
});

test("a step with numbered steps of its own under it, or a numbered list beside it, isn't a plan of one step: it waits for your yes", async () => {
  for (const plan of ["1. Scout researches\n   1. Read the docs\n   2. Delete the old notes", "1. Scout researches\n\nOpen questions:\n1. Which docs?\n2. How far back?"]) {
    asks = []; events.length = 0; api.seen.length = 0;
    script = (b) => {
      const who = whoAsks(b), res = lastToolResults(b);
      if (who === "Scout") return { text: "REPORT: found it." };
      if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan } }] };
      if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "go", step: 1 } }] };
      return { text: "Done." };
    };
    const r = await runExpedition("Research something");
    assert.equal(r.status, "done", plan);
    assert.deepEqual(asks.map((a) => a.kind), ["plan"], plan);
    assert.equal(asks[0].body, plan, "the card has the plan as it was written");
    assert.ok(!events.some((e) => e.type === "notice" && /started without asking/.test(e.text)), plan);
    assert.equal(api.seen.filter((s) => s.who === "Scout").length, 1, "the Scout went once, after the yes");
  }
});

test("a small change that is the whole job goes straight out with no plan, and anything more still needs one", async () => {
  const results: string[] = [];
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Artificer") return { text: "REPORT: fixed the typo." };
    if (isFirstTurn(b)) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "Fix the typo in README.md", size: "small" } }] };
    results.push(res);
    if (results.length === 1) return { tools: [{ name: "dispatch", input: { adventurer: "scribe", brief: "Write it up", size: "small" } }] };
    if (results.length === 2) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "And the other one", size: "small", follows: 1 } }] };
    return { text: "Done." };
  };
  const r = await runExpedition("Fix the typo in the README");
  assert.equal(r.status, "done");
  assert.deepEqual(asks, [], "nobody was asked");
  assert.ok(!events.some((e) => e.type === "plan"), "no plan was drawn up");
  assert.ok(events.some((e) => e.type === "notice" && e.opens && /A small change, so no plan: sent straight to Artificer\./.test(e.text)));
  assert.deepEqual(events.filter((e) => e.type === "dispatch").map((e) => [e.who, e.step]), [["Artificer", 1], ["Artificer", 1]], "it stands as step 1, and a fix to it is step 1 again");
  assert.match(results[0], /^Artificer's report:/);
  assert.match(results[1], /^Blocked: submit your plan with submit_plan/, "a second piece of work needs a plan");
  assert.match(results[2], /^Artificer's report:/);
  assert.equal(api.seen.filter((s) => s.who === "Scribe").length, 0);
});

test("a small change still waits for a plan when it leaves out the member the user named", async () => {
  let blocked = "";
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Artificer") return { text: "REPORT: done." };
    if (isFirstTurn(b)) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "Fix the typo", size: "small" } }] };
    if (!blocked) { blocked = res; return { text: "I'll plan it." }; }
    return { text: "Done." };
  };
  await runExpedition("Can our @scribe fix the typo in the README?");
  assert.match(blocked, /^Blocked: submit your plan with submit_plan/);
  assert.equal(api.seen.filter((s) => s.who === "Artificer").length, 0);
});

// ---------- Someone asked for by name ----------
test("a member named mid-message is who the Quartermaster is told to send, and a plan without them waits for your yes", async () => {
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Warden") return { text: "REPORT: reviewed." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Warden audits pull request 42" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "warden", brief: "go" } }] };
    return { text: "Done." };
  };
  answer = "y";
  await runExpedition("Can we have our @wizard take a look at pull request 42?");
  const qm = api.seen.find((s) => whoAsks(s.body) === "Quartermaster")!;
  assert.match(systemText(qm.body), /## Who the user asked for\nThe user named Wizard in their message: they want Wizard on this\./);
  assert.deepEqual(asks.map((a) => a.kind), ["plan"], "one step, but it leaves out who they asked for: held");
  assert.ok(events.some((e) => e.type === "notice" && /You asked for Wizard, and this plan doesn't have them in it, so it waits for your yes\./.test(e.text)));
  assert.ok(!events.some((e) => e.type === "notice" && /started without asking/.test(e.text)));
});

test("a plan of one step with the named member in it goes ahead without asking", async () => {
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Wizard") return { text: "REPORT: looked." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Wizard audits pull request 42" } }] };
    if (res.includes("plan of one step")) return { tools: [{ name: "dispatch", input: { adventurer: "wizard", brief: "go" } }] };
    return { text: "Done." };
  };
  await runExpedition("Can we have our @wizard take a look at pull request 42?");
  assert.deepEqual(asks, []);
  assert.equal(api.seen.filter((s) => s.who === "Wizard").length, 1);
});

test("the member you named turning it down is put to you, not sent on to whoever they name", async () => {
  const went: string[] = [], told: string[] = [];
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Wizard") { went.push(who); return { text: "That's the Warden's job." }; }
    if (who === "Warden") { went.push(who); return { text: "REPORT: reviewed." }; }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Wizard audits pull request 42" } }] };
    if (res.includes("plan of one step")) return { tools: [{ name: "dispatch", input: { adventurer: "wizard", brief: "go" } }] };
    if (res.includes("turned this down")) told.push(res);
    return { text: "Done." };
  };
  await runExpedition("Can we have our @wizard take a look at pull request 42?");
  assert.deepEqual(went, ["Wizard"], "only the Wizard went");
  assert.match(told[0], /The user asked for Wizard by name, so don't send it to Warden on your own\. Ask the user \(ask_user\)/);
});

test("who a message names, and whether a plan has them in it", () => {
  assert.deepEqual(namedIn("Can we have our @wizard look at this?"), { id: "wizard", name: "Wizard" });
  assert.equal(namedIn("@quartermaster, what's next?"), undefined, "the planner is nobody in particular");
  assert.equal(namedIn("mail ana@scribe.io about it"), undefined);
  const pilot = { id: "wizard", name: "Test Pilot" }; // as the Starship has them: a name of two words
  for (const plan of ["1. Test Pilot audits it", "1. @testpilot audits it", "1. wizard audits it", "1. TEST PILOT: audit"]) assert.equal(namesMember(plan, pilot), true, plan);
  for (const plan of ["1. Security Chief audits it", "1. Pilot a prototype", "1. Testpilots audit"]) assert.equal(namesMember(plan, pilot), false, plan);
});

// Proves two runs were out at the same time by the order things happen in, not by the clock: a
// slow CI runner stretches any number of milliseconds. The script calls asked(name) when a run's
// request arrives, and that reply is held until two different names are waiting on one.
// Side by side, the second asks while the first is still out, and that lets both replies go.
// One after the other, the second can't ask until the first is answered, so nothing lets the
// first reply go: the hold gives up after a long wait, the runs finish, and `together` is false.
function holdUntilBothAsk(giveUpMs = 10_000) {
  const out = new Set<string>(); // who has asked and not been answered yet
  let together = false;
  let letGo!: () => void;
  const held = new Promise<void>((ok) => (letGo = ok));
  const giveUp = setTimeout(letGo, giveUpMs);
  return {
    asked: async (name: string) => {
      out.add(name);
      if (out.size === 2) { together = true; letGo(); }
      await held;
      out.delete(name);
    },
    done: () => { clearTimeout(giveUp); letGo(); }, // the runs are over, however they ended
    together: () => together,
  };
}

test("parallel: two dispatches in one turn run at the same time", async () => {
  const hold = holdUntilBothAsk();
  script = async (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scout" || who === "Scribe") { await hold.asked(who); return { text: `${who} report` }; }
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "both at once" } }] };
    if (res.includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "scout", brief: "a" } },
      { name: "dispatch", input: { adventurer: "scribe", brief: "b" } },
    ] };
    return { text: "Both back." };
  };
  const r = await runExpedition("Do two things").finally(hold.done);
  assert.equal(r.status, "done");
  const crew = api.seen.filter((s) => s.who === "Scout" || s.who === "Scribe");
  assert.deepEqual(crew.map((s) => s.who).sort(), ["Scout", "Scribe"], "each went once");
  assert.ok(hold.together(), "the second quest set out only after the first was back: they ran one after the other");
  const questIds = new Set(events.filter((e) => e.type === "dispatch").map((e) => e.questId));
  assert.equal(questIds.size, 2, "each quest has its own id");
});

test("budget: an expedition stops once it has spent its budget", async () => {
  setBudgetUsd(1);
  // 2M input tokens on Sonnet 5.5 = $4, over the $1 budget, and it asks to dispatch.
  script = (b) => whoAsks(b) === "Scout" ? { text: "should not run" } : { text: "Big quest.", tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "x" } }], usage: { input_tokens: 2_000_000, output_tokens: 10 } };
  answer = "";
  const r = await runExpedition("Expensive");
  assert.equal(r.status, "over_budget");
  assert.equal(api.seen.filter((s) => s.who === "Scout").length, 0);
});

test("stop: cancels a running quest", async () => {
  // Stopped once the request has reached the API, not after a set time: stopped while it's still on
  // its way, it can land after this test is over and take the next test's first reply.
  const controller = new AbortController();
  script = () => {
    setTimeout(() => controller.abort(), 50);
    return heldReply({ text: "slow reply" });
  };
  const r = await withoutWaiting(runDirect("scout", "take your time", "direct", undefined, controller.signal));
  assert.equal(r?.status, "stopped", "stopped without waiting for the reply");
});

test("cut-off replies: tool calls in a truncated reply are never run", async () => {
  let calls = 0;
  script = () => (++calls === 1
    ? { tools: [{ name: "write_file", input: { path: "half-written.txt", content: "trunc" } }], stop: "max_tokens" }
    : { text: "Retried and finished." });
  const r = await runDirect("artificer", "write a file");
  assert.equal(r?.status, "done");
  assert.ok(!existsSync("half-written.txt"));
  assert.match(lastToolResults(api.seen[1].body), /hit the output token limit/);
});

test("refusals stop the run without running tools", async () => {
  script = () => ({ tools: [{ name: "write_file", input: { path: "nope.txt", content: "x" } }], stop: "refusal" });
  const r = await runDirect("scribe", "something");
  assert.equal(r?.status, "refused");
  assert.ok(!existsSync("nope.txt"));
});

test("a file written whole is announced to the feed, once it's there; a refused write and an edit are not", async () => {
  let turn = 0;
  const out = "camp/agents/scribe/outputs/brief.md";
  script = () => {
    turn++;
    if (turn === 1) return { tools: [{ name: "write_file", input: { path: out, content: "# Brief\n" } }] };
    if (turn === 2) return { tools: [{ name: "write_file", input: { path: out, content: "# Brief\nMore.\n" } }] };
    if (turn === 3) return { tools: [{ name: "write_file", input: { path: "camp/settings.json", content: "{}" } }, { name: "edit_file", input: { path: out, old_string: "More.", new_string: "Most." } }] };
    return { text: "Wrote the brief." };
  };
  const r = await runDirect("scribe", "write a brief");
  assert.equal(r?.status, "done");
  const files = events.filter((e) => e.type === "file").map((e) => ({ who: e.who, path: e.path, change: e.change, bytes: e.bytes }));
  assert.deepEqual(files, [
    { who: "Scribe", path: out, change: "created", bytes: 8 },
    { who: "Scribe", path: out, change: "updated", bytes: 14 },
  ]);
  // It comes after the tool call it belongs to, so the page can put the card where that call was.
  const order = events.filter((e) => e.type === "tool" || e.type === "file").map((e) => e.type);
  assert.deepEqual(order.slice(0, 4), ["tool", "file", "tool", "file"]);
});

test("a picture a command makes is announced to the feed: a new one, and one taken again, but not one left as it was", async () => {
  const dir = "camp/agents/artificer/outputs";
  const shot = (name: string, bytes: string) => `mkdir -p ${dir}/shots && printf '${bytes}' > ${dir}/shots/${name}`;
  let turn = 0;
  script = () => {
    turn++;
    if (turn === 1) return { tools: [{ name: "bash", input: { command: shot("home.png", "one") } }] };
    if (turn === 2) return { tools: [{ name: "bash", input: { command: `${shot("home.png", "second")} && echo notes > ${dir}/notes.txt` } }] };
    if (turn === 3) return { tools: [{ name: "bash", input: { command: "ls camp" } }] };
    return { text: "Took the screenshots." };
  };
  answer = "y"; // (the commands are approved as they're asked)
  const r = await runDirect("artificer", "take a screenshot");
  assert.equal(r?.status, "done");
  const files = events.filter((e) => e.type === "file").map((e) => ({ who: e.who, path: e.path, change: e.change, bytes: e.bytes }));
  assert.deepEqual(files, [
    { who: "Artificer", path: `${dir}/shots/home.png`, change: "created", bytes: 3 },
    { who: "Artificer", path: `${dir}/shots/home.png`, change: "updated", bytes: 6 },
  ]);
});

test("pictures a checkout or an unpack brings in aren't announced, but one the command names still is", async () => {
  const dir = "camp/agents/artificer/outputs";
  // (made without spelling out their names, as a clone makes them)
  const pngs = (folder: string, n: number) => `x=png; for i in $(seq 1 ${n}); do printf "p$i" > ${folder}/p$i.$x; done`;
  let turn = 0;
  script = () => {
    turn++;
    // A checkout (a folder that holds .git) with its own pictures in it.
    if (turn === 1) return { tools: [{ name: "bash", input: { command: `mkdir -p ${dir}/repo/.git ${dir}/repo/docs && ${pngs(`${dir}/repo/docs`, 3)}` } }] };
    // More new pictures than a command may show, none of them named: an unpack.
    if (turn === 2) return { tools: [{ name: "bash", input: { command: `mkdir -p ${dir}/kit && ${pngs(`${dir}/kit`, 8)}` } }] };
    // A screenshot taken into the checkout, named by the command.
    if (turn === 3) return { tools: [{ name: "bash", input: { command: `printf 'shot' > ${dir}/repo/docs/home.png` } }] };
    return { text: "Done." };
  };
  answer = "y";
  const r = await runDirect("artificer", "check out the repo and take a screenshot");
  assert.equal(r?.status, "done");
  const files = events.filter((e) => e.type === "file").map((e) => ({ path: e.path, change: e.change }));
  assert.deepEqual(files, [{ path: `${dir}/repo/docs/home.png`, change: "created" }]);
});

test("each run links to its transcript in the quest log", async () => {
  script = () => ({ text: "Here's my report." });
  const r = await runDirect("scout", "quick question");
  assert.ok(r?.session && existsSync(r.session), "the transcript file exists");
  const { recentQuests } = await import("../../src/stores/questlog.store.ts");
  assert.equal(recentQuests(1)[0].session, r!.session);
});

test("every prompt: identity, crew, memory, recent sessions; streamed with context editing", async () => {
  script = () => ({ text: "I'm the Scribe." });
  await runDirect("scribe", "Who are you?");
  await runDirect("writer", "And what did I just ask?");
  const second = api.seen.at(-1)!;
  const system = second.body.system.map((b: any) => b.text).join("\n\n") as string;
  // Three blocks, each a cache breakpoint: what stays the same between runs, what's steady for
  // this crew member and project, then what moves with the task.
  assert.equal(second.body.system.length, 3);
  assert.match(second.body.system[0].text, /You are the Scribe[\s\S]*## Using what you remember\n[^\n]*say which in one line[^\n]*follow the user and the docs[\s\S]*## Your skills/, "how to use memory: once, in the cached part");
  assert.doesNotMatch(second.body.system[0].text, /## Your memory|Who are you\?/, "nothing that changes between runs sits in the cached part");
  assert.equal(second.body.system[0].text, api.seen.at(-2)!.body.system[0].text, "the fixed part is byte-for-byte the same as the run before, so it's read from the cache");
  assert.ok(second.body.system.every((b: any) => b.cache_control?.type === "ephemeral"));
  assert.match(system, /You are the Scribe/);
  assert.match(system, /## Your crew/);
  // It's told which model it's running on and which ones the camp can run, so a model you name is never news to it.
  // Models block is last in the moving part so an Auto route switch only invalidates that trailing piece.
  assert.equal(second.body.system[1].text, api.seen.at(-2)!.body.system[1].text, "so is the steady part");
  assert.doesNotMatch(second.body.system[1].text, /## Your memory|## The models here/, "memory and models move");
  assert.match(second.body.system[2].text, new RegExp(`## The models here\\nYou are running on Claude [\\w. ]+ \\(${second.body.model}\\)\\. The Claude models this camp can run: Claude Fable 5\\.2 \\(claude-fable-5-2\\), `));
  assert.match(second.body.system[2].text, /## The models here[\s\S]*$/, "models trail the rest of the moving block");
  assert.match(system, /whether or not you've heard of them/);
  assert.match(system, /## Your memory/);
  assert.match(system, /Who are you\?/, "the previous session is in the prompt");
  assert.equal(second.body.stream, true);
  assert.ok(second.body.context_management, "context editing is on");
  assert.equal(second.body.context_management.edits[0].clear_at_least?.value, 20_000, "clears enough to avoid cache thrash");
  assert.ok(!second.body.context_management.edits[0].exclude_tools?.includes("dispatch"), "old dispatch reports may be cleared");
  assert.match(String(second.headers["anthropic-beta"]), /context-management/);
  assert.ok(recentSessions("scribe").length >= 2);
});

test("ADHD-style replies: on, every prompt carries the rules in its moving part; off, none does", async () => {
  script = () => ({ text: "Done." });
  await runDirect("scribe", "Tidy the notes.");
  const before = api.seen.at(-1)!.body.system;
  assert.doesNotMatch(before.map((b: any) => b.text).join("\n\n"), /ADHD-style replies are on/);
  setAdhdReplies(true);
  try {
    await runDirect("scribe", "Tidy the notes again.");
    const on = api.seen.at(-1)!.body.system;
    assert.match(on[1].text, /## How to write to the person \(ADHD-style replies are on\)[\s\S]*Lead with the result or the next action/);
    assert.equal(on[0].text, before[0].text, "switching it leaves the cached part as it was");
    assert.equal(events.filter((e) => e.type === "expedition_start").at(-1)?.adhd, true, "the run's start says so, for the page's badge");
  } finally { setAdhdReplies(false); }
  await runDirect("scribe", "Once more.");
  assert.doesNotMatch(api.seen.at(-1)!.body.system[1].text, /ADHD-style replies are on/);
  assert.equal(events.filter((e) => e.type === "expedition_start").at(-1)?.adhd, undefined);
});

// The first thing the user asked in this conversation (to tell concurrent expeditions apart).
const firstAsk = (b: any): string => {
  const c = b.messages[0].content;
  return typeof c === "string" ? c : c.map((x: any) => x.text ?? "").join("");
};

test("several expeditions at once: they overlap and keep their events apart", async () => {
  const hold = holdUntilBothAsk();
  script = async (b) => {
    const which = /Alpha/.test(firstAsk(b)) ? "Alpha" : "Beta";
    await hold.asked(which);
    return { text: `${whoAsks(b)} on ${which}` };
  };
  const [a, d] = await Promise.all([
    runExpedition("Alpha", { id: "exp-alpha" }),
    runDirect("scout", "Beta", "direct", undefined, undefined, "exp-beta"),
  ]).finally(hold.done);
  assert.equal(a.status, "done");
  assert.equal(d?.status, "done");
  assert.ok(hold.together(), "one run was answered before the other had asked: they ran one after the other");
  const texts = events.filter((e) => e.type === "text");
  assert.ok(texts.length >= 2);
  for (const e of texts) assert.equal(e.expeditionId, /Alpha/.test(e.text) ? "exp-alpha" : "exp-beta", `"${e.text}" is tagged with its own expedition`);
  assert.equal(events.find((e) => e.type === "dispatch")?.expeditionId, "exp-beta");
});

test("a scheduled job's unattended mode stays with the job, not the expedition beside it", async () => {
  script = (b) => {
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. one step\n2. another" } }], delayMs: 150 };
    return { text: "Done." };
  };
  const [job, mine] = await Promise.all([
    runExpedition("Job task", { id: "exp-job", unattended: true, job: "nightly" }),
    runExpedition("My task", { id: "exp-mine" }),
  ]);
  assert.equal(job.status, "done");
  assert.equal(mine.status, "done");
  const planAsks = events.filter((e) => e.type === "ask" && e.kind === "plan");
  assert.deepEqual(planAsks.map((e) => e.expeditionId), ["exp-mine"], "only your own expedition waits for your OK on its plan");
});

test("turn limit: your setting caps each allowance, and after the last one the note says how to continue", async () => {
  setAgentSettings("scout", { maxTurns: 5 });
  try {
    script = () => ({ text: "Still looking.", tools: [{ name: "list_dir", input: { path: "." } }] });
    const r = await runDirect("scout", "Keep going forever");
    assert.equal(r?.status, "out_of_turns");
    assert.equal(api.seen.filter((s) => s.who === "Scout").length, 15, "5 turns, then 2 more allowances of 5");
    assert.equal(r!.turns, 15);
    assert.match(r!.text, /used all 15 turns \(5, then 2 more allowances of 5 in the same run\).*Send Scout back to continue, or raise the turn limit/);
    assert.match(r!.text, /Handoff for whoever continues/);
    const notices = events.filter((e) => e.type === "notice" && /carrying on/.test(e.text)).map((e) => e.text);
    assert.deepEqual(notices, ["Scout used its 5 turns and is carrying on, 1 of 2.", "Scout used its 5 turns and is carrying on, 2 of 2."]);
    assert.equal(events.filter((e) => e.type === "return").length, 1, "one return for the whole run");
  } finally {
    setAgentSettings("scout", { maxTurns: null });
  }
});

test("roster: the Quartermaster is told each crew member's real model, effort, turns and tools", async () => {
  setAgentSettings("artificer", { model: "claude-opus-5-5", effort: "low", maxTurns: 77 });
  try {
    let tools: any[] = [];
    script = (b) => { if (whoAsks(b) === "Quartermaster") tools = b.tools ?? []; return { text: "Nothing to do." }; };
    await runExpedition("Just say hi");
    const roster = tools.find((t) => t.name === "dispatch")?.description ?? "";
    const artificer = roster.split("\n- ").find((l: string) => l.startsWith("Artificer (🔨, id: artificer)")) ?? "";
    assert.match(artificer, /Setup: runs on Claude Opus 5\.5, low effort; 77 turns per run; tools: [^;]*\bedit_file\b[^;]*\bbash\b/);
    assert.match(roster, /scout[^\n]*\n  Setup: [^\n]*turns per run; tools: [^;]*web_search/, "everyone gets a setup line");
  } finally {
    setAgentSettings("artificer", { model: null, effort: null, maxTurns: null });
  }
});

test("steering: what you say mid-run reaches the agent on its next step", async () => {
  const { newSteering, steer } = await import("../../src/services/run/context.service.ts");
  const steering = newSteering();
  const bodies: any[] = [];
  script = (b) => {
    bodies.push(b);
    if (bodies.length === 1) { steer(steering, "Only look in the docs folder"); return { tools: [{ name: "list_dir", input: { path: "." } }] }; }
    if (bodies.length === 2) { steer(steering, "And keep it to one paragraph"); return { text: "Draft done." }; }
    return { text: "One paragraph, from docs." };
  };
  const r = await runDirect("scout", "Summarize the project", "direct", undefined, undefined, undefined, undefined, { steering });
  assert.equal(r?.status, "done");
  assert.equal(r?.text, "One paragraph, from docs.", "a message that arrives as it finishes gets one more turn");
  assert.match(JSON.stringify(bodies[1].messages.at(-1)), /The user sent this while you were working[^"]*Only look in the docs folder/);
  assert.match(JSON.stringify(bodies[2].messages.at(-1)), /And keep it to one paragraph/);
});

test("stop: the report says what the run had done, so a resumed run doesn't start over", async () => {
  const controller = new AbortController();
  let calls = 0;
  script = () => {
    if (++calls === 1) return { text: "Looking.", tools: [{ name: "list_dir", input: { path: "." } }] };
    setTimeout(() => controller.abort(), 50);
    return { text: "slow reply", delayMs: 3000 };
  };
  const r = await runDirect("scout", "Look around", "direct", undefined, controller.signal);
  assert.equal(r?.status, "stopped");
  assert.match(r!.text, /\[Stopped by the user\.\][\s\S]*Handoff for whoever continues[\s\S]*Its last steps:\n- list_dir/);
});

test("out of turns: the agent is warned near the limit, and the report carries a handoff", async () => {
  setAgentSettings("scout", { maxTurns: 6 });
  try {
    const bodies: any[] = [];
    script = (b) => { bodies.push(b); return { text: "Looking.", tools: [{ name: "list_dir", input: { path: "." } }] }; };
    const r = await runDirect("scout", "Keep going");
    assert.equal(r?.status, "out_of_turns");
    assert.equal(bodies.length, 18);
    // No wrap-up while it still has allowances left: it's told to carry on instead.
    assert.doesNotMatch(JSON.stringify(bodies.slice(0, 12).map((b) => b.messages.at(-1))), /turns left|your last turn/);
    assert.match(JSON.stringify(bodies[6].messages.at(-1)), /you have 6 more to carry on \(1 of 2\)/);
    assert.match(JSON.stringify(bodies[12].messages.at(-1)), /\(2 of 2\)[^\]]*This is the last allowance/);
    assert.match(JSON.stringify(bodies[15].messages.at(-1)), /you have 3 turns left/);
    assert.match(JSON.stringify(bodies[17].messages.at(-1)), /this is your last turn/);
    assert.match(r!.text, /Handoff for whoever continues[\s\S]*Its last steps:\n- list_dir/);
  } finally {
    setAgentSettings("scout", { maxTurns: null });
  }
});

test("out of turns: the run carries on with its messages intact and finishes, as one run", async () => {
  setAgentSettings("scout", { maxTurns: 5 });
  try {
    const bodies: any[] = [];
    script = (b) => { bodies.push(b); return bodies.length < 8 ? { text: "Looking.", tools: [{ name: "list_dir", input: { path: "." } }] } : { text: "Found it." }; };
    const r = await runDirect("scout", "Find the thing");
    assert.equal(r?.status, "done");
    assert.equal(r?.text, "Found it.");
    assert.equal(r?.turns, 8, "turns summed across allowances");
    assert.equal(bodies.length, 8);
    assert.ok(bodies[5].messages.length > bodies[4].messages.length, "the conversation goes on, not a fresh brief");
    assert.equal(JSON.stringify(bodies[5].messages[0]), JSON.stringify(bodies[0].messages[0]), "same first message");
    assert.match(JSON.stringify(bodies[5].messages.at(-1)), /tool_result[\s\S]*you used this run's 5 turns without finishing/);
    assert.deepEqual(events.filter((e) => e.type === "notice" && /carrying on/.test(e.text)).map((e) => e.text), ["Scout used its 5 turns and is carrying on, 1 of 2."]);
    assert.equal(events.filter((e) => e.type === "return").length, 1);
    const { recentQuests } = await import("../../src/stores/questlog.store.ts");
    const q = recentQuests(1)[0];
    assert.equal(q.turns, 8, "one quest-log record with every turn");
    assert.equal(q.session, r!.session);
  } finally {
    setAgentSettings("scout", { maxTurns: null });
  }
});

test("out of turns: Stop during an extension stops the run at once", async () => {
  setAgentSettings("scout", { maxTurns: 5 });
  try {
    const controller = new AbortController();
    let n = 0;
    script = () => {
      n++;
      if (n === 7) { setTimeout(() => controller.abort(), 100); return heldReply({ text: "slow", tools: [{ name: "list_dir", input: { path: "." } }] }); }
      return { text: "Looking.", tools: [{ name: "list_dir", input: { path: "." } }] };
    };
    const r = await withoutWaiting(runDirect("scout", "Keep going", "direct", undefined, controller.signal));
    assert.equal(r?.status, "stopped", "stopped without waiting for the reply");
    assert.equal(n, 7, "no turn after Stop");
    assert.equal(events.filter((e) => e.type === "notice" && /carrying on, 1 of 2/.test(e.text)).length, 1, "it was in its first extension");
  } finally {
    setAgentSettings("scout", { maxTurns: null });
  }
});

test("out of turns: the Quartermaster's own run carries on too, so a long build isn't cut off half-way through its plan", async () => {
  setAgentSettings("quartermaster", { maxTurns: 5 });
  try {
    let asked = 0;
    script = (b) => {
      if (whoAsks(b) === "Scout") return { text: "Looked." };
      return ++asked < 8 ? { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: `look around, part ${asked}` } }] } : { text: "All built." };
    };
    const r = await runExpedition("Build the whole thing", { id: "exp-long-build" });
    assert.equal(r?.status, "done");
    assert.equal(r?.text, "All built.");
    assert.equal(asked, 8, "its 5 turns, then 3 more in the same run");
    assert.deepEqual(events.filter((e) => e.type === "notice" && /carrying on/.test(e.text)).map((e) => e.text), ["Quartermaster used its 5 turns and is carrying on, 1 of 2."]);
  } finally {
    setAgentSettings("quartermaster", { maxTurns: null });
  }
});

test("out of turns: a scheduled job's crew don't carry on; they stop at the limit as before", async () => {
  setAgentSettings("scout", { maxTurns: 5 });
  try {
    script = (b) => {
      if (whoAsks(b) === "Scout") return { text: "Looking.", tools: [{ name: "list_dir", input: { path: "." } }] };
      if (isFirstTurn(b)) return { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "look around" } }] };
      return { text: "Done." };
    };
    await runExpedition("Nightly look", { id: "exp-nightly", unattended: true, job: "nightly" });
    assert.equal(api.seen.filter((s) => s.who === "Scout").length, 5, "exactly its 5 turns");
    assert.equal(events.filter((e) => e.type === "notice" && /carrying on/.test(e.text)).length, 0);
    const back = events.filter((e) => e.type === "return" && e.who === "Scout");
    assert.deepEqual(back.map((e) => e.status), ["out_of_turns"]);
  } finally {
    setAgentSettings("scout", { maxTurns: null });
  }
});

test("an approved plan goes out as its numbered steps, and each dispatch says which step it carries out", async () => {
  const { planSteps } = await import("../../src/services/run/plans.service.ts");
  assert.deepEqual(planSteps("Here's the plan:\n1. Artificer, backend: add thread links\n   Done = specs and build.\n2) Artificer, Studio UI\n\n3. I read the diffs\n\nAssumptions you can correct now:\n- Expiry is 30 days\n3. a repeat is ignored"), [
    { n: 1, text: "Artificer, backend: add thread links Done = specs and build." }, { n: 2, text: "Artificer, Studio UI" }, { n: 3, text: "I read the diffs" }]);
  assert.deepEqual(planSteps("Just ask the Scout and report back."), []);
  // A step says what it waits for with "(after …)", at the start of its line or the end of it. The marker comes off the text.
  assert.deepEqual(planSteps("1. Scout reads the code\n2. Artificer builds it\n3. (after 1, 2) Scribe writes the summary\n4. (After step 3): Warden reviews\n5. I wrap up (after steps 3 and 4)."), [
    { n: 1, text: "Scout reads the code" }, { n: 2, text: "Artificer builds it" }, { n: 3, text: "Scribe writes the summary", after: [1, 2] },
    { n: 4, text: "Warden reviews", after: [3] }, { n: 5, text: "I wrap up", after: [3, 4] }]);
  // Only steps listed above it count: not itself, not a later step, not one that isn't there. One named twice counts once.
  assert.deepEqual(planSteps("1. (after 1) First\n2. (after 3, 9) Second\n3. (after 2, 1, 2) Third\n   and its second line"), [
    { n: 1, text: "First" }, { n: 2, text: "Second" }, { n: 3, text: "Third and its second line", after: [1, 2] }]);
  // "after" in the middle of a step is just a word, and a line that is nothing but a marker keeps it as its text.
  assert.deepEqual(planSteps("1. Read it\n2. Tidy up (after 1) the notes\n3. (after 1)"), [
    { n: 1, text: "Read it" }, { n: 2, text: "Tidy up (after 1) the notes" }, { n: 3, text: "(after 1)" }]);

  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Scout" || who === "Scribe") return { text: `${who} report` };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. Scout looks it up\n2. Scribe writes it up\n3. I check both" } }] };
    if (res.includes("approved the plan")) return { tools: [
      { name: "dispatch", input: { adventurer: "scout", brief: "Look it up", step: 1 } },
      { name: "dispatch", input: { adventurer: "scribe", brief: "Write it up", step: 2 } },
      { name: "dispatch", input: { adventurer: "scout", brief: "No step given" } },
      { name: "dispatch", input: { adventurer: "scout", brief: "A step that isn't a number", step: "two" } },
    ] };
    return { text: "All back." };
  };
  await runExpedition("Research and write");
  const plan = events.find((e) => e.type === "plan");
  assert.deepEqual(plan.steps, [{ n: 1, text: "Scout looks it up" }, { n: 2, text: "Scribe writes it up" }, { n: 3, text: "I check both" }]);
  assert.ok(plan.expeditionId, "it belongs to its run");
  assert.ok(events.findIndex((e) => e.type === "answered") < events.indexOf(plan), "it's sent once you've approved, not before");
  assert.deepEqual(events.filter((e) => e.type === "dispatch").map((e) => [e.who, e.brief, e.step]), [
    ["Scout", "Look it up", 1], ["Scribe", "Write it up", 2], ["Scout", "No step given", undefined], ["Scout", "A step that isn't a number", undefined]]);
  // The Quartermaster is told to number its dispatches, in its rules and again on approval.
  const qm = api.seen.filter((x) => x.who === "Quartermaster");
  assert.match(qm[0].body.system.map((x: any) => x.text).join("\n"), /Give each dispatch the number of the plan step it carries out \(step\)/);
  assert.match(JSON.stringify(qm[1].body.messages.at(-1)), /Give each dispatch the number of the plan step it carries out/);

  // A plan that isn't a numbered list is approved as before, with no list to keep.
  events.length = 0;
  script = (b) => (whoAsks(b) === "Scout" ? { text: "report" } : isFirstTurn(b) ? { tools: [{ name: "submit_plan", input: { plan: "Ask the Scout, then report." } }] }
    : lastToolResults(b).includes("approved the plan") ? { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "Go" } }] } : { text: "Done." });
  await runExpedition("Something small");
  assert.equal(events.some((e) => e.type === "plan"), false);
  // A plan you stopped never becomes a list.
  events.length = 0; answer = "n";
  script = (b) => (isFirstTurn(b) ? { tools: [{ name: "submit_plan", input: { plan: "1. One\n2. Two" } }] } : { text: "Stopped." });
  await runExpedition("Stop me");
  assert.equal(events.some((e) => e.type === "plan"), false);
});

test("a plan approved to start later sends nobody, is kept with the conversation, and starts already approved", async () => {
  const { allTurns } = await import("../../src/stores/threads.store.ts");
  const plan = "1. Scout looks it up\n2. I write it up";
  answer = "later";
  script = (b) => {
    const res = lastToolResults(b);
    if (whoAsks(b) === "Scout") return { text: "report" };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan } }] };
    if (res.includes("start it later")) return { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "go anyway" } }] }; // a disobedient model
    return { text: "The plan is ready." };
  };
  await runExpedition("Research it", { id: "held-1" });
  assert.equal(api.seen.filter((s) => s.who === "Scout").length, 0, "nobody left camp");
  assert.match(String(lastToolResults(api.seen.filter((s) => s.who === "Quartermaster").at(-1)!.body)), /Blocked: the user approved the plan to start later/);
  assert.equal(events.some((e) => e.type === "plan"), false, "no list to fill in yet");
  const asked = events.find((e) => e.type === "ask");
  assert.deepEqual(allTurns().find((t) => t.expedition === "held-1")?.parked, { text: plan, ask: asked.id });
  const { heldPlans } = await import("../../src/services/run/quartermaster.service.ts");
  assert.deepEqual(heldPlans().map((h) => [h.ask, h.conversation, h.steps, h.plan]), [[asked.id, "held-1", 2, plan]], "Home lists it, ready to start");

  // Started later: no second approval, the steps go out as the list, and the plan is in the brief.
  events.length = 0; asks = []; api.seen.length = 0;
  script = (b) => (whoAsks(b) === "Scout" ? { text: "report" }
    : isFirstTurn(b) ? { tools: [{ name: "dispatch", input: { adventurer: "scout", brief: "Look it up", step: 1 } }] } : { text: "Done." });
  const r = await runExpedition("Start the plan.", { id: "held-2", replyTo: "held-1", approvedPlan: { text: plan, ask: asked.id } });
  assert.equal(r.status, "done");
  assert.deepEqual(asks, [], "it isn't asked about again");
  assert.equal(api.seen.filter((s) => s.who === "Scout").length, 1);
  assert.deepEqual(events.find((e) => e.type === "plan")?.steps, [{ n: 1, text: "Scout looks it up" }, { n: 2, text: "I write it up" }]);
  const system = api.seen.find((s) => s.who === "Quartermaster")!.body.system.map((x: any) => x.text).join("\n");
  assert.match(system, /## The approved plan, starting now[\s\S]*Scout looks it up/);
  const started = allTurns().find((t) => t.expedition === "held-2");
  assert.equal(started?.started, asked.id);
  assert.equal(started?.thread, "held-1", "it carries on the conversation it was planned in");
  assert.deepEqual(heldPlans(), [], "once started, it's no longer waiting");
});

test("a plan approved later in a conversation that has one waiting asks if it replaces it, and can", async () => {
  const { heldPlans } = await import("../../src/services/run/quartermaster.service.ts");
  const { setPlanAside } = await import("../../src/stores/threads.store.ts");
  let seenWaiting: unknown;
  setAsker(async (q) => { asks.push({ kind: q.kind, body: q.body }); seenWaiting = q.waiting; return answer; });
  const planning = (plan: string) => (b: any) => (isFirstTurn(b) ? { tools: [{ name: "submit_plan", input: { plan } }] } : { text: "The plan is ready." });
  try {
    answer = "later";
    script = planning("1. Scout looks\n2. I write");
    await runExpedition("Research it", { id: "swap-1" });
    assert.equal(seenWaiting, undefined, "nothing was waiting the first time");
    const first = heldPlans().find((h) => h.conversation === "swap-1")!;

    // Revised in the same conversation: the card is told about the waiting plan, and replaces it.
    events.length = 0;
    answer = "later+replace";
    script = planning("1. Scout looks harder\n2. I write");
    await runExpedition("Change step 1", { id: "swap-2", replyTo: "swap-1" });
    assert.deepEqual(seenWaiting, [{ ask: first.ask, held: first.held }]);
    assert.deepEqual(events.filter((e) => e.type === "plan_aside").map((e) => [e.ask, typeof e.by]), [[first.ask, "string"]]);
    const now = heldPlans().filter((h) => h.conversation === "swap-1");
    assert.deepEqual(now.map((h) => h.plan), ["1. Scout looks harder\n2. I write"], "only the revised plan waits");
    assert.equal(api.seen.filter((s) => s.who === "Scout").length, 0, "still nobody left camp");

    // Removed from Home: it stops waiting, and can't be set aside twice.
    assert.ok(setPlanAside(now[0].ask));
    assert.equal(setPlanAside(now[0].ask), undefined);
    assert.deepEqual(heldPlans().filter((h) => h.conversation === "swap-1"), []);
  } finally {
    setAsker(async (q) => { asks.push({ kind: q.kind, body: q.body }); return answer; });
  }
});

test("a shell command is shown as the command, with the outpost's folder left out", () => {
  assert.equal(preview({ command: `ls ${CAMP_ROOT}/camp\nnpm test`, cwd: "links/app" }, "bash"), "ls camp ⏎ npm test  (in links/app)");
  assert.equal(preview({ command: "ls" }, "mcp__camp__bash"), "ls");
  assert.equal(preview({ path: `${CAMP_ROOT}/a.md` }, "read_file"), '{"path":"a.md"}');
});

test("a browser tool's event says which tab: the crew member's own, once they have one, and no other tool's does", () => {
  const pages = (id: string) => (id === "pilot" ? { id: "TAB1" } : undefined);
  assert.deepEqual(toolTab("browser_read", "pilot", pages), { tab: "TAB1" });
  assert.deepEqual(toolTab("mcp__camp__browser_click", "pilot", pages), { tab: "TAB1" });
  assert.deepEqual(toolTab("browser_open", "scout", pages), {}, "no tab yet");
  assert.deepEqual(toolTab("read_file", "pilot", pages), {});
  assert.deepEqual(toolTab("my_browser_thing", "pilot", pages), {});
  assert.deepEqual(toolTab("browser_read", "pilot"), {}, "asked of the browser itself, which has no tabs here");
});

test("a command loses the sleep it begins with, and only that one", () => {
  assert.deepEqual(withoutLeadingSleep("sleep 5; curl localhost:3000"), { command: "curl localhost:3000", skipped: 5 });
  assert.deepEqual(withoutLeadingSleep("sleep 2 && sleep 1m && ls"), { command: "ls", skipped: 62 });
  assert.deepEqual(withoutLeadingSleep("sleep 30"), { command: "", skipped: 30 });
  assert.deepEqual(withoutLeadingSleep("sleep 0.5; ls"), { command: "sleep 0.5; ls", skipped: 0 });
  assert.deepEqual(withoutLeadingSleep("npm start & sleep 3; curl x"), { command: "npm start & sleep 3; curl x", skipped: 0 });
});

test("the user's rules come ahead of memory, in full and without their why, and the notes make room for them", async () => {
  const { addRule, RULES_PATH } = await import("../../src/stores/rules.store.ts");
  const { addProject } = await import("../../src/services/projects/conversations.service.ts");
  const { writeMemory } = await import("../../src/services/memory/memory.service.ts");
  const { writeFileSync, rmSync } = await import("node:fs");
  const project = addProject("Rules here");
  writeMemory("scout", Array.from({ length: 70 }, (_, i) => `- 2026-11-${String(10 + (i % 18)).padStart(2, "0")} scouting note ${i} ${"y".repeat(80)}`).join("\n"));
  script = () => ({ text: "ok" });
  const systemOf = () => api.seen.at(-1)!.body.system.map((b: any) => b.text).join("\n\n") as string;
  const memoryOf = (s: string) => s.match(/## Your memory[^\n]*\n[\s\S]*?(?=\n## Your recent sessions)/)![0].length;

  rmSync(RULES_PATH, { force: true });
  await runDirect("scout", "Look something up", "direct", undefined, undefined, undefined, undefined, { project: project.id });
  const before = systemOf();
  assert.doesNotMatch(before, /## Rules/, "no rules, no block");

  addRule({ place: "camp", text: "Never push to main", why: "WHY-CAMP: main is protected" });
  addRule({ place: `project:${project.id}`, text: "Run the tests before opening a PR", why: "WHY-PROJECT" });
  const own = Array.from({ length: 10 }, (_, i) => addRule({ place: "agent:scout", text: `Cite a primary source for every claim, rule ${i}`, why: `WHY-AGENT-${i}` }));
  addRule({ place: "agent:scribe", text: "A rule for someone else" });
  await runDirect("scout", "Look something up", "direct", undefined, undefined, undefined, undefined, { project: project.id });
  const system = systemOf();
  const at = (re: RegExp) => { const m = system.search(re); assert.ok(m >= 0, `${re} is in the prompt`); return m; };
  assert.ok(at(/## Rules/) < at(/### Everywhere\n- Never push to main/));
  assert.ok(at(/### Everywhere/) < at(/### For this project\n- Run the tests before opening a PR/));
  assert.ok(at(/### For this project/) < at(/### For you\n- Cite a primary source for every claim, rule 0/));
  assert.ok(at(/### For you/) < at(/## Your memory/), "the rules come ahead of memory");
  for (const r of own) assert.ok(system.includes(`- ${r.text}\n`), `every rule, in full: ${r.text}`);
  assert.doesNotMatch(system, /WHY-|A rule for someone else/);
  const ownSize = own.reduce((n, r) => n + r.text.length + 3, 0);
  assert.ok(memoryOf(system) <= memoryOf(before) - ownSize + 200, `memory shrank by the crew member's rules (${memoryOf(before)} → ${memoryOf(system)}, rules ${ownSize})`);

  rmSync(RULES_PATH, { force: true });
  writeFileSync(RULES_PATH, "{}");
  await runDirect("scout", "Look something up", "direct", undefined, undefined, undefined, undefined, { project: project.id });
  assert.doesNotMatch(systemOf(), /## Rules/, "an empty file is no rules");
});

test("at the end of a run its rules may be checked by the small model, and the run doesn't wait for it", async () => {
  const { addRule, RULES_PATH } = await import("../../src/stores/rules.store.ts");
  const { HEALTH_PATH, healthLines } = await import("../../src/stores/rulehealth.store.ts");
  const { checksSettled } = await import("../../src/services/memory/rulecheck.service.ts");
  const { rmSync } = await import("node:fs");
  rmSync(RULES_PATH, { force: true }); rmSync(HEALTH_PATH, { force: true });
  const rule = addRule({ place: "agent:scout", text: "Cite a primary source for every claim" });
  let checks = 0;
  script = (b) => {
    // The check's reply is slow, so a run that waited for it would come back after its verdicts were written.
    if (typeof b.system === "string" && b.system.includes("standing rules its user set")) { checks++; return { whole: true, delayMs: 1500, text: `<rules_check>\n${rule.id}: held\n</rules_check>` }; }
    return { text: "Found it: the 1998 paper says so." };
  };
  process.env.OUTPOST_RULE_SAMPLE = "1"; // every run is sampled
  try {
    const r = await runDirect("scout", "Look up who first measured it, and cite it");
    assert.equal(r?.status, "done");
    assert.deepEqual(healthLines().filter((l) => l.by === "review"), [], "the run came back before the check had answered");
    await checksSettled();
    assert.equal(checks, 1);
    assert.deepEqual(healthLines().filter((l) => l.by === "review").map((l) => [l.rule, l.agent, l.verdict, typeof l.id]), [[rule.id, "scout", "held", "string"]]);
  } finally {
    process.env.OUTPOST_RULE_SAMPLE = "0";
    rmSync(RULES_PATH, { force: true });
  }
});
