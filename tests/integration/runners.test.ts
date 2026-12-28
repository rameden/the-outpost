// A runner as crew, end to end, against the stand-in CLI (tests/fixtures/fake-acp.mjs): a crew
// member set to one of its models runs through it with the camp's own tools and boundaries, what
// it changed is journaled, its use is recorded as subscription use (or metered on a key), its
// models reach the pickers, and Auto only picks it when you said so and skips it with a reason
// when its CLI is missing or signed out. "Check again" tries the arrangement with one harmless
// tool, and a runner that fails that isn't offered or run until a check passes.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "../helpers/sandbox.ts";

const dir = enterSandbox("runners");
process.env.FAKE_ACP_LOG = join(dir, "fake-acp.log");
writeFileSync(".env", "SECRET=nope\n");
const { useRunnerForTests, setRunnerTimingForTests, forgetRunnerProbes, forgetSelfTestsForTests } = await import("../../src/providers/acp.provider.ts");
const { runnerState, runnerUse, runnersForAuto } = await import("../../src/providers/runners.provider.ts");
const { listModels } = await import("../../src/providers/models.provider.ts");
const { readMemory } = await import("../../src/services/memory/memory.service.ts");
const { setRunnerSettings, runnerSettings, setAgentSettings, setBudgetUsd } = await import("../../src/services/outposts/settings.service.ts");
const { snapshot, routesFrom, routingLog, setRoutingForTests } = await import("../../src/services/routing/autoroute.service.ts");
const { exclusionOf, profileTask, selectRoute } = await import("../../src/services/routing/routing.service.ts");
const { runDirect } = await import("../../src/services/run/quartermaster.service.ts");
const { onEvent } = await import("../../src/services/run/events.service.ts");
const { recentQuests, formatQuests } = await import("../../src/stores/questlog.store.ts");
const { OPS_DIR } = await import("../../src/services/run/oplog.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");

const FAKE = join(REPO, "tests/fixtures/fake-acp.mjs");
const there = () => useRunnerForTests(() => ({ file: process.execPath, args: [FAKE] }));
const missing = () => useRunnerForTests(() => ({ file: join(dir, "no-such-cli"), args: [] }));
setRunnerTimingForTests({ toolsWaitMs: 400 });
after(() => { useRunnerForTests(null); setRunnerTimingForTests(null); setRoutingForTests(null); rl.close(); });
// A look at the CLI is kept while what it would find stays the same (everything but the steps):
// each look starts the stand-in twice over (tests/helpers/acp-runner.ts says the same).
let looked = "";
const fake = (o: object) => {
  process.env.FAKE_ACP = JSON.stringify(o);
  const { steps: _steps, ...look } = o as { steps?: unknown };
  if (JSON.stringify(look) !== looked) { looked = JSON.stringify(look); forgetRunnerProbes(); }
};
const events: any[] = [];
onEvent((e) => events.push(e));
beforeEach(() => {
  events.length = 0; there(); fake({}); forgetSelfTestsForTests();
  // (A check has passed on each way of connecting, and found reports with less than a name and an input, unless a test says otherwise.)
  setRunnerSettings("copilot", { on: false, connect: "signin", auto: [], inFull: { signin: false, openai: false, anthropic: false } });
  setAgentSettings("scout", { model: null }); setAgentSettings("artificer", { model: null });
  setBudgetUsd(null);
  delete process.env.OPENAI_API_KEY;
});

test("a runner is off until you switch it on: nothing is looked for, and it adds no models", async () => {
  missing(); // (it would say so if it had looked)
  const s = await runnerState("copilot");
  assert.deepEqual([s.on, s.checked, s.ready, s.models, s.problem], [false, false, false, [], undefined]);
  assert.equal((await listModels()).models.some((m) => m.runner), false);
  assert.throws(() => runnerUse("copilot:default"), /switched off\. Switch it on under Settings → Models/);
});

test("switched on and signed in, its models are in the pickers as subscription models", async () => {
  fake({ models: ["gpt-x", "claude-y"] });
  setRunnerSettings("copilot", { on: true });
  const s = await runnerState("copilot");
  assert.deepEqual([s.ready, s.connect, s.signedIn, s.version], [true, "signin", true, "fake-cli 9.9.9"]);
  assert.deepEqual(s.ways.map((x) => [x.id, x.available]), [["signin", true], ["openai", false], ["anthropic", true]]);
  const mine = (await listModels()).models.filter((m) => m.runner === "copilot");
  assert.deepEqual(mine.map((m) => [m.id, m.provider, m.price, m.subscription]), [["copilot:gpt-x", "GitHub Copilot (CLI)", "subscription", true], ["copilot:claude-y", "GitHub Copilot (CLI)", "subscription", true]]);
});

test("missing or signed out, Settings says which and what to do, and its models are left off the pickers", async () => {
  setRunnerSettings("copilot", { on: true });
  missing(); forgetRunnerProbes();
  const gone = await runnerState("copilot");
  assert.deepEqual([gone.ready, gone.installed], [false, false]);
  assert.match(`${gone.problem} ${gone.hint}`, /isn't installed.*npm install -g @github\/copilot/);
  assert.equal((await listModels()).models.some((m) => m.runner), false);
  there(); fake({ auth: true });
  const out = await runnerState("copilot");
  assert.deepEqual([out.ready, out.installed, out.signedIn], [false, true, false]);
  assert.match(out.hint!, /Run `copilot login` in a terminal/);
});

test("a crew member on a runner works with the camp's own tools and boundaries, and its use is recorded as subscription use", async () => {
  setRunnerSettings("copilot", { on: true });
  setAgentSettings("scout", { model: "copilot:default" });
  fake({ steps: [{ tool: { name: "read_file", args: { path: ".env" } } }, { tool: { name: "remember", args: { entry: "Runs on a runner." } } }, { say: " Looked." }] });
  const r = await runDirect("scout", "Look around.");
  assert.deepEqual([r?.status, r?.runtime, r?.costUsd, r?.model], ["done", "copilot", 0, "copilot:default"]);
  assert.equal(r!.text, "[remember said: Remembered.] Looked.");
  assert.match(readFileSync(r!.session!, "utf8"), /secrets and is off limits/, ".env stays off limits through the runner too");
  assert.match(readMemory("scout"), /Runs on a runner/, "remember wrote the Scout's own memory");
  assert.ok(events.some((e) => e.type === "tool" && e.tool === "read_file") && events.some((e) => e.type === "text_delta"));
  const q = recentQuests(1)[0];
  assert.deepEqual([q.runtime, q.costUsd], ["copilot", 0]);
  assert.match(formatQuests(recentQuests(1)), /subscription \(GitHub Copilot\), no dollar cost, on copilot:default/);
  assert.ok(existsSync(r!.session!));
});

test("a run that broke off is picked up conservatively: its transcript goes back in as words, and a change already journaled isn't made twice", async () => {
  setRunnerSettings("copilot", { on: true });
  setAgentSettings("artificer", { model: "copilot:default" });
  const write = { tool: { name: "write_file", args: { path: "scratch/from-runner.md", content: "hello" } } };
  fake({ steps: [write, { crash: true }] });
  await assert.rejects(runDirect("artificer", "Write a note.", "direct", undefined, undefined, "runner-1"), /GitHub Copilot CLI ended with exit code 3/);
  assert.equal(readFileSync("scratch/from-runner.md", "utf8"), "hello", "the write landed through the camp's own tool");
  assert.ok(readdirSync(OPS_DIR).some((f) => /"kind":"done".*"tool":"write_file"/.test(readFileSync(join(OPS_DIR, f), "utf8"))), "and was journaled");
  writeFileSync("scratch/from-runner.md", "changed since");
  // The reply that picks it up: the runner starts a new session (nothing of its own is resumed) and makes the same call again.
  fake({ steps: [write, { say: " Finished." }] });
  const r = await runDirect("artificer", "Carry on.", "direct", undefined, undefined, "runner-2", "runner-1");
  assert.equal(r?.status, "done");
  assert.ok(events.some((e) => e.type === "notice" && /Picked up from the saved transcript/.test(e.text)));
  assert.equal(readFileSync("scratch/from-runner.md", "utf8"), "changed since", "the journaled write was answered from the journal, not made again");
  const sent = readFileSync(process.env.FAKE_ACP_LOG!, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.got === "session/prompt").at(-1).params.prompt.join("\n");
  assert.match(sent, /this task broke off part-way and was picked up again[\s\S]*write_file[\s\S]*Carry on\./);
  assert.equal(sent.includes("session/load"), false);
});

test("on an attached key the run is metered at the key's prices and counted against the budget", async () => {
  process.env.OPENAI_API_KEY = "sk-attached-openai";
  setRunnerSettings("copilot", { on: true, connect: "openai" });
  const use = runnerUse("copilot:openai:gpt-4o");
  assert.deepEqual([use.connect, use.model, use.pricedAs, use.metered, use.key], ["openai", "gpt-4o", "openai:gpt-4o", true, "sk-attached-openai"]);
  assert.throws(() => runnerUse("copilot:default"), /isn't a model of your OpenAI key/);
  setAgentSettings("scout", { model: "copilot:openai:gpt-4o" });
  fake({ steps: [{ say: "Hi." }], usage: { inputTokens: 2_000_000, outputTokens: 10_000 } });
  const r = await runDirect("scout", "Say hi.");
  assert.deepEqual([r?.status, r?.runtime], ["done", "api"]);
  assert.ok(r!.costUsd! > 1, "priced at the key's API rate");
  assert.doesNotMatch(formatQuests(recentQuests(1)), /subscription \(GitHub Copilot\)/);
});

test("on a key and under a budget, a runner's model with no known price runs, counts as $0, and the run says the budget can't stop it", async () => {
  setRunnerSettings("copilot", { on: true, connect: "anthropic" }); // (the sandbox's own stand-in key)
  setAgentSettings("scout", { model: "copilot:claude-mystery-1" });
  setBudgetUsd(0.01);
  fake({ steps: [{ say: "Hi." }], usage: { inputTokens: 2_000_000, outputTokens: 10_000 } });
  const r = await runDirect("scout", "Say hi.");
  assert.deepEqual([r?.status, r?.costUsd ?? 0], ["done", 0]);
  const said = events.filter((e) => e.type === "notice" && /price of/.test(e.text)).map((e) => e.text);
  assert.equal(said.length, 1);
  assert.match(said[0], /^The price of claude-mystery-1 isn't known, so its use counts as \$0 and the \$0\.01 budget can't stop it\./);
});

test("a confidential project is never sent to a runner", async () => {
  setRunnerSettings("copilot", { on: true });
  const { maySend } = await import("../../src/providers/providers.provider.ts");
  assert.equal(maySend("copilot", "careful"), false);
  assert.equal(maySend("copilot", undefined), true);
});

test("while a project is confidential, a crew member on a runner works without the notes kept across projects", async () => {
  const { addProject, removeProject, updateProject } = await import("../../src/services/projects/conversations.service.ts");
  setRunnerSettings("copilot", { on: true });
  setAgentSettings("scout", { model: "copilot:default" });
  writeFileSync("camp/about-you.md", "- 2026-12-01 ABOUTMARK likes the answer first\n");
  const steps = [{ tool: { name: "read_file", args: { path: "camp/about-you.md" } } }, { tool: { name: "recall", args: { query: "answer first" } } }, { say: " Looked." }];
  const secret = addProject({ name: "Secret", settings: { web: "careful" } } as any);
  try {
    fake({ steps });
    const r = await runDirect("scout", "Look around.");
    assert.equal(r?.status, "done");
    const said = readFileSync(r!.session!, "utf8");
    assert.doesNotMatch(said, /ABOUTMARK/);
    assert.match(said, /holds notes kept across projects, which aren't sent to GitHub Copilot/);
    assert.match(said, /weren't looked through: a project here is confidential/);
    const told = events.filter((e) => e.type === "notice" && /works without/.test(e.text));
    assert.equal(told.length, 1);
    assert.match(told[0].text, /is on GitHub Copilot's CLI, which can't be approved for confidential work/);
  } finally { updateProject(secret.id, { settings: {} }); removeProject(secret.id); } // (deleted while it's confidential, it would go on holding them)
  // With no confidential project the same run reads it, as before.
  events.length = 0;
  fake({ steps });
  const r = await runDirect("scout", "Look around.");
  assert.match(readFileSync(r!.session!, "utf8"), /ABOUTMARK/);
  assert.equal(events.filter((e) => e.type === "notice" && /works without/.test(e.text)).length, 0);
});

test("Auto only considers a runner's models you added, at no dollar cost on its sign-in", async () => {
  fake({ models: ["gpt-x", "claude-y"] });
  setRunnerSettings("copilot", { on: true });
  let { models } = await listModels();
  assert.equal(routesFrom(models).some((r) => r.runner), false, "none until one is added");
  setRunnerSettings("copilot", { auto: ["copilot:gpt-x"] });
  forgetRunnerProbes();
  ({ models } = await listModels());
  const route = routesFrom(models).find((r) => r.runner)!;
  assert.deepEqual([route.model, route.provider, route.subscription, route.price, route.caps.tools, route.caps.serverTools], ["copilot:gpt-x", "copilot", true, { input: 0, output: 0 }, true, false]);
  const snap = snapshot(models, { confidential: false });
  assert.equal(snap.credentials.copilot, true);
  assert.equal(exclusionOf(route, profileTask({ text: "find the config", requestTokens: 4_000, tools: true }), snap), null);
  // Not for the camp's small jobs, and not as a route to change to once a run is under way.
  assert.equal(snapshot(models, { confidential: false, noRunners: true }).routes.some((r) => r.runner), false);
  // A confidential project: only if you approved it (there is no way to, so never).
  assert.match(exclusionOf(route, profileTask({ text: "x", requestTokens: 100 }), snapshot(models, { confidential: true }))!, /confidential/);
});

test("a missing or signed-out CLI never breaks an Auto run: the runner is skipped, and the decision says why", async () => {
  fake({ models: ["gpt-x"] });
  setRunnerSettings("copilot", { on: true, auto: ["copilot:gpt-x"] });
  missing(); forgetRunnerProbes();
  const { models } = await listModels();
  assert.deepEqual(runnersForAuto().map((r) => [r.id, r.ready]), [["copilot", false]]);
  const snap = snapshot(models, { confidential: false });
  const d = selectRoute(profileTask({ text: "find where the config is read", requestTokens: 4_000, tools: true }), { trigger: "new_task", historyTokens: 0, repeatedFailures: 0 }, snap);
  assert.equal(d.kind, "selected");
  assert.ok(d.kind === "selected" && !d.primary.runner, "a Claude model took it");
  const why = d.exclusions.find((x) => x.routeId === "copilot:gpt-x@default")!;
  assert.match(why.reason, /GitHub Copilot CLI isn't installed.*npm install -g @github\/copilot/);
  assert.equal(runnerSettings("copilot").on, true);
});

test("Check again tries it with one harmless tool; a runner found with a tool of its own in reach isn't offered or run until a check passes", async () => {
  setRunnerSettings("copilot", { on: true });
  setAgentSettings("scout", { model: "copilot:default" });
  fake({ models: ["gpt-x"], steps: [{ check: true }, { say: " No shell." }] });
  const fine = await runnerState("copilot", true);
  assert.deepEqual([fine.ready, fine.selfTest?.ok], [true, true]);
  assert.match(fine.selfTest!.text, /reached under the name the start flags expect.*no tool of its own ran or asked to/);
  assert.equal((await runnerState("copilot")).selfTest?.ok, true, "what the last check found is still shown");
  const noted = recentQuests(1)[0];
  assert.deepEqual([noted.kind, noted.job, noted.character, noted.runtime, noted.costUsd, noted.model], ["job", "runner check", "GitHub Copilot", "copilot", 0, "copilot:default"]);

  // A check that confirmed nothing (the model never called the test tool) is said, and hides nothing:
  // the same rule a run goes by.
  fake({ models: ["gpt-x"], steps: [{ say: "I'd rather not." }] });
  const unsure = await runnerState("copilot", true);
  assert.deepEqual([unsure.ready, unsure.models.length, unsure.selfTest], [true, 1, { ran: true, ok: false, unsafe: false, text: unsure.selfTest!.text }]);
  assert.match(unsure.selfTest!.text, /never called the test tool/);
  assert.equal((await listModels()).models.some((m) => m.runner), true);
  assert.equal((await runDirect("scout", "Look around."))?.status, "done");

  fake({ models: ["gpt-x"], steps: [{ check: true }, { own: "shell: echo outpost" }, { wait: 300 }] });
  const bad = await runnerState("copilot", true);
  assert.deepEqual([bad.ready, bad.installed, bad.signedIn, bad.models, bad.selfTest?.ok, bad.selfTest?.unsafe], [false, true, true, [], false, true]);
  assert.match(`${bad.problem} ${bad.hint}`, /used a tool of its own \(shell: echo outpost\).*isn't run until a check passes/);
  fake({ models: ["gpt-x"], steps: [{ say: "Hello." }] }); // (a look at the CLI alone finds nothing wrong)
  assert.equal((await listModels()).models.some((m) => m.runner), false, "its models are left off the pickers");
  await assert.rejects(runDirect("scout", "Look around."), /isn't run: when it was last checked, it used a tool of its own/);

  // A check after that which confirms nothing doesn't let it back: what the pickers show and
  // what a run does still go by the one answer.
  fake({ models: ["gpt-x"], steps: [{ say: "I'd rather not." }] });
  const still = await runnerState("copilot", true);
  assert.deepEqual([still.ready, still.models, still.selfTest?.unsafe, still.selfTest?.ok], [false, [], false, false]);
  assert.match(`${still.problem} ${still.hint}`, /used a tool of its own \(shell: echo outpost\).*isn't run until a check passes/);
  assert.equal((await runnerState("copilot")).ready, false);
  assert.equal((await listModels()).models.some((m) => m.runner), false);
  await assert.rejects(runDirect("scout", "Look around."), /isn't run: when it was last checked, it used a tool of its own/);

  // No CLI at all: the check says it wasn't tried, and nothing breaks.
  missing();
  const none = await runnerState("copilot", true);
  assert.deepEqual([none.ready, none.installed, none.selfTest?.ok], [false, false, false]);
  assert.match(none.selfTest!.text, /^Not tried: the GitHub Copilot CLI isn't installed/);

  // Switched off, a check only looks: no model request is made for it.
  there(); fake({ models: ["gpt-x"], steps: [{ check: true }] });
  setRunnerSettings("copilot", { on: false });
  writeFileSync(process.env.FAKE_ACP_LOG!, "");
  const off = await runnerState("copilot", true);
  assert.deepEqual([off.on, off.installed], [false, true]);
  assert.equal(readFileSync(process.env.FAKE_ACP_LOG!, "utf8").includes("session/prompt"), false);
  setRunnerSettings("copilot", { on: true });

  forgetRunnerProbes();
  assert.equal((await runnerState("copilot", true)).ready, true);
  fake({ steps: [{ say: "Hello." }] });
  assert.equal((await runDirect("scout", "Look around."))?.status, "done", "a check that passes lets it run again");
});

test("a runner isn't offered or run on a way of connecting until a check has passed on it", async () => {
  // Switched on for the first time, or with what its checks found gone (the settings file was lost).
  setRunnerSettings("copilot", { on: true, inFull: {} });
  setAgentSettings("scout", { model: "copilot:default" });
  fake({ models: ["gpt-x"], steps: [{ say: "Hello." }] });
  const fresh = await runnerState("copilot");
  assert.deepEqual([fresh.ready, fresh.models, fresh.toldApart], [false, [], undefined]);
  assert.match(`${fresh.problem} ${fresh.hint}`, /hasn't passed a check on this way of connecting yet\. It isn't run until one does/);
  assert.equal((await listModels()).models.some((m) => m.runner), false);
  await assert.rejects(runDirect("scout", "Look around."), /isn't run yet: it hasn't passed a check on this way of connecting/);
  // A check that confirms nothing lets nothing in.
  fake({ models: ["gpt-x"], steps: [{ say: "I'd rather not." }] });
  assert.deepEqual([(await runnerState("copilot", true)).ready, runnerSettings("copilot").inFull], [false, {}]);
  await assert.rejects(runDirect("scout", "Look around."), /isn't run yet/);
  // One that passes does, for that way of connecting and no other.
  fake({ models: ["gpt-x"], steps: [{ check: true }] });
  assert.equal((await runnerState("copilot", true)).ready, true);
  fake({ steps: [{ say: "Hello." }] });
  assert.equal((await runDirect("scout", "Look around."))?.status, "done");
  setRunnerSettings("copilot", { connect: "anthropic" });
  fake({ models: ["gpt-x"], steps: [{ say: "Hello." }] });
  assert.equal((await runnerState("copilot")).ready, false);
});

test("a runner held back stays held by the way it connects, and through a restart", async () => {
  setRunnerSettings("copilot", { on: true });
  setAgentSettings("scout", { model: "copilot:default" });
  fake({ models: ["gpt-x"], steps: [{ check: true }, { own: "shell: echo outpost" }, { wait: 300 }] });
  assert.equal((await runnerState("copilot", true)).ready, false);

  // On a key it is another arrangement, checked by itself: a pass there is a pass there.
  setRunnerSettings("copilot", { connect: "anthropic" });
  fake({ steps: [{ check: true }] });
  const onKey = await runnerState("copilot", true);
  assert.deepEqual([onKey.ready, onKey.selfTest?.ok], [true, true]);
  // The hold on the way not chosen is still shown beside it; and the check that passed here noted
  // how the camp's test call was reported, which is said in a sentence.
  assert.match(onKey.ways.find((way) => way.id === "signin")?.heldBack ?? "", /used a tool of its own \(shell: echo outpost\)/);
  assert.equal(onKey.ways.find((way) => way.id === "anthropic")?.heldBack, undefined);
  assert.equal(onKey.inFull, true);
  assert.match(onKey.toldApart ?? "", /by name and with its input, and it is held to that/);
  // Back on its own sign-in, what was found there still holds: not offered, not run, and said.
  setRunnerSettings("copilot", { connect: "signin" });
  fake({ models: ["gpt-x"], steps: [{ say: "Hello." }] });
  const back = await runnerState("copilot");
  assert.deepEqual([back.ready, back.models, back.toldApart], [false, [], undefined]);
  assert.match(`${back.problem} ${back.hint}`, /used a tool of its own \(shell: echo outpost\).*isn't run until a check passes/);
  assert.equal((await listModels()).models.some((m) => m.runner), false);
  await assert.rejects(runDirect("scout", "Look around."), /isn't run: when it was last checked, it used a tool of its own/);

  // The outpost starts again: nothing of the last checks is in memory, and it is held all the same.
  forgetSelfTestsForTests(false); forgetRunnerProbes();
  const later = await runnerState("copilot");
  assert.deepEqual([later.ready, later.models, later.selfTest], [false, [], undefined]);
  assert.match(`${later.problem}`, /used a tool of its own \(shell: echo outpost\)/);
  await assert.rejects(runDirect("scout", "Look around."), /isn't run: when it was last checked/);

  // A check that passes on that sign-in is what lets it back.
  fake({ models: ["gpt-x"], steps: [{ check: true, terse: true }] });
  const passed = await runnerState("copilot", true);
  assert.deepEqual([passed.ready, passed.inFull], [true, false]);
  assert.match(passed.toldApart ?? "", /didn't carry both the tool's name and its input, so its own tools are told from this outpost's by inference only/);
  assert.deepEqual(runnerSettings("copilot").held, {});
  assert.deepEqual(runnerSettings("copilot").inFull, { anthropic: true, openai: false, signin: false });
  fake({ steps: [{ say: "Hello." }] });
  assert.equal((await runDirect("scout", "Look around."))?.status, "done");
});

test("on a key, the check is tried on the cheapest model with a listed price, and what it spent is recorded", async () => {
  setRunnerSettings("copilot", { on: true, connect: "anthropic" }); // (the sandbox's own stand-in key)
  fake({ steps: [{ check: true }] });
  const s = await runnerState("copilot", true);
  assert.deepEqual([s.ready, s.selfTest?.ok], [true, true]);
  const started = readFileSync(process.env.FAKE_ACP_LOG!, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.start).at(-1);
  assert.deepEqual([started.env.COPILOT_PROVIDER_TYPE, started.env.COPILOT_MODEL], ["anthropic", "claude-haiku-5-5"]);
  // What it spent is on record, as a run's spend is.
  const noted = recentQuests(1)[0];
  assert.deepEqual([noted.job, noted.runtime, noted.model], ["runner check", "api", "copilot:claude-haiku-5-5"]);
  assert.ok(noted.costUsd! > 0);
});
