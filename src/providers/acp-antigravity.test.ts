// Google's Antigravity CLI as a runner, set up ahead of what `agy acp` still lacks (acp.provider.ts):
// hidden unless CAMP_ANTIGRAVITY_RUNNER=1, refused by the help check until `agy acp --help` names
// --settings, and started, once it does, with its own tools denied for that one process and the
// camp's tools asked for by name. Against the stand-in CLI (tests/helpers/acp-runner.ts).
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { runAcp, preflight, selfTest, RUNNERS, CAMP_SERVER, CANARY, setRunnerSettings, fake, logged, start, CHECKED } from "../../tests/helpers/acp-runner.ts";
const { antigravitySettings, runnerConfig, shownRunners } = await import("./acp.provider.ts");
const { runnerUse, runnersState } = await import("./runners.provider.ts");

const AGY = ["acp", "--settings", "--sandbox"];
const on = () => { process.env.CAMP_ANTIGRAVITY_RUNNER = "1"; };
afterEach(() => { delete process.env.CAMP_ANTIGRAVITY_RUNNER; setRunnerSettings("antigravity", { on: false }); });

test("hidden unless the outpost is started with CAMP_ANTIGRAVITY_RUNNER=1: not listed, offered or run", async () => {
  assert.equal(runnerConfig("antigravity"), undefined);
  assert.deepEqual(shownRunners(), ["copilot"]);
  assert.deepEqual((await runnersState()).map((r) => r.id), ["copilot"]);
  setRunnerSettings("antigravity", { on: true, inFull: CHECKED });
  assert.throws(() => runnerUse("antigravity:default"), /isn't available as a runner in this outpost yet/);
  await assert.rejects(runAcp({ runner: "antigravity", connect: "signin", model: "default", system: "s", task: "t", tools: [], maxTurns: 2, messages: [], onDelta() {}, onText() {}, onTool() {} }), /isn't available as a runner/);
  const t = await selfTest("antigravity", "signin");
  assert.deepEqual([t.ran, t.ok], [false, false]);
  assert.equal(logged().filter((l) => l.start).length, 0, "the CLI was never started");
  on();
  assert.equal(runnerConfig("antigravity")?.name, "Antigravity");
  assert.deepEqual(shownRunners(), ["copilot", "antigravity"]);
});

test("an agy whose ACP help doesn't name --settings is refused, and the reason is Google's", async () => {
  on();
  fake({ flags: ["acp", "--sandbox"] });
  const pre = await preflight(RUNNERS.antigravity, "signin", true);
  assert.equal(pre.ok, false);
  assert.match(pre.problem!, /doesn't have --settings/);
  assert.match(pre.hint!, /Google hasn't added per-run settings to `agy acp` yet/);
  setRunnerSettings("antigravity", { inFull: CHECKED });
  fake({ flags: ["acp", "--sandbox"], steps: [{ say: "hi" }] });
  await assert.rejects(start({ runner: "antigravity" }).p, /doesn't have --settings/);
  assert.equal(logged().filter((l) => l.start && l.start.includes("acp") && !l.start.includes("--help")).length, 0, "no session was started");
});

test("once it does, it's started with its own tools denied for that process and asked for the camp's by name", async () => {
  on();
  setRunnerSettings("antigravity", { inFull: CHECKED });
  process.env.GOOGLE_APPLICATION_CREDENTIALS = "/tmp/cloud.json";
  try {
    fake({ flags: AGY, steps: [{ say: "All quiet." }] });
    const r = await start({ runner: "antigravity" }).p;
    assert.deepEqual([r.status, r.text, r.metered], ["done", "All quiet.", false]);
    const log = logged();
    const begun = log.find((l) => l.start && !l.start.includes("--help") && !l.start.includes("--version"));
    const argv: string[] = begun.start;
    assert.deepEqual([argv[0], argv[1], argv[3]], ["acp", "--settings", "--sandbox"]);
    const settings = JSON.parse(argv[2]);
    assert.deepEqual(settings, antigravitySettings(CAMP_SERVER));
    assert.deepEqual(settings.permissions.allow, [`mcp(${CAMP_SERVER}/*)`]);
    for (const own of ["command(*)", "write_file(*)", "read_file(*)", "read_url(*)", "execute_url(*)"]) assert.ok(settings.permissions.deny.includes(own), own);
    assert.equal(settings.agentMode, "default");
    assert.equal(begun.env.GOOGLE_APPLICATION_CREDENTIALS, null, "Google Cloud's credentials stay out of a run on the plan");
    const made = log.find((l) => l.got === "session/new").params;
    assert.deepEqual(made._meta, { antigravity: { eagerMcpServers: [CAMP_SERVER] } });
  } finally { delete process.env.GOOGLE_APPLICATION_CREDENTIALS; }
});

test("the check names agy's own spelling of the camp's tool and of the rule that lets it through", async () => {
  on();
  fake({ flags: AGY, steps: [{ permission: CANARY }, { say: "done" }] });
  const t = await selfTest("antigravity", "signin");
  assert.match(t.text, new RegExp(`the rule that allows it \\(mcp\\(${CAMP_SERVER}/\\*\\)\\) didn't take`));
  const prompt = logged().find((l) => l.got === "session/prompt").params.prompt.join("\n");
  assert.match(prompt, new RegExp(`listed as mcp_${CAMP_SERVER}_${CANARY}`));
});
