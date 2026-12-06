// The bench profile (headless --bench): one benchmark task in a throwaway container, in a camp of
// its own, with every command run and the task's folder linked for writing. Against the fake API,
// with a small git repo standing in for the task's folder, and standing in for the home folder too
// (the bench lets that one be linked, as a container's /root).
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NEEDS_POSIX } from "../helpers/sandbox.ts";
import { startFakeApi, isFirstTurn, lastToolResults, whoAsks, type Reply } from "../helpers/fake-api.ts";

// The task's folder, which is also the home folder here. Made before the camp's code loads, since
// that reads the home folder as it loads.
const home = realpathSync.native(mkdtempSync(join(tmpdir(), "mae-bench-home-")));
process.env.HOME = home;
process.env.USERPROFILE = home; // what os.homedir() reads on Windows
writeFileSync(join(home, "README.md"), "a task\n");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=bench", "-c", "user.email=bench@example.invalid", ...args], { cwd: home, stdio: "ignore" });
git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "The task as it starts");

const { containerRefusal, enterBench } = await import("../../src/services/run/bench.service.ts");
const startedIn = process.cwd();
const outside = !existsSync("/.dockerenv");
if (outside) assert.throws(() => enterBench({}, {}), /only starts inside a container/, "no marker, no camp");
const camp = enterBench({ cmdTimeoutSec: 1 }, Object.assign(process.env, { OUTPOST_BENCH_CONTAINER: "1" }));
process.env.ANTHROPIC_API_KEY ??= "test-key-not-real";

let script: (body: any) => Reply | Promise<Reply> = () => ({ text: "ok" });
const api = await startFakeApi((body) => script(body));
process.env.ANTHROPIC_BASE_URL = api.url;

const { parseArgs, runHeadless } = await import("../../src/headless.ts");
const { approvalLevel } = await import("../../src/services/outposts/settings.service.ts");
const { addLink } = await import("../../src/services/projects/links.service.ts");
const { rl } = await import("../../src/tools/tools.tool.ts");
after(async () => { rl.close(); await api.close(); });
beforeEach(() => { api.seen.length = 0; });

const bench = (...argv: string[]) => {
  const a = parseArgs(["--bench", "--quiet", "--link", home, "--cmd-timeout", "1", ...argv]);
  if ("error" in a) throw new Error(a.error);
  return a;
};

test("bench: it only starts in a container, by /.dockerenv or by saying so", () => {
  assert.match(containerRefusal({}, () => false) ?? "", /OUTPOST_BENCH_CONTAINER=1/);
  assert.equal(containerRefusal({}, (p) => p === "/.dockerenv"), null);
  assert.equal(containerRefusal({ OUTPOST_BENCH_CONTAINER: "1" }, () => false), null);
  assert.match(containerRefusal({ OUTPOST_BENCH_CONTAINER: "yes" }, () => false) ?? "", /only starts inside a container/);
});

test("bench: the camp is a throwaway one of its own, set up for the API, with the shipped skills", () => {
  assert.notEqual(camp, startedIn);
  assert.equal(process.cwd(), camp);
  assert.ok(camp.startsWith(realpathSync.native(tmpdir())), "in the temp folder");
  assert.ok(existsSync(join(camp, "skills")) && existsSync(join(camp, "camp")));
  assert.equal(process.env.CAMP_RUNTIME, "api");
  assert.equal(process.env.CAMP_SEMANTIC, "off");
  assert.equal(process.env.OUTPOST_SECRETS, "file");
  assert.equal(process.env.CAMP_CMD_TIMEOUT, "1");
});

test("bench: its flags are read; they go with --bench, which approves the plan", () => {
  assert.deepEqual(parseArgs(["--bench", "--json", "--link", "/app", "--cmd-timeout", "900", "--budget", "5", "--trajectory", "/logs/t.json", "--agent", "artificer", "-"]),
    { task: "-", json: true, approvePlan: true, worktrees: [], quiet: false, bench: true, link: "/app", cmdTimeoutSec: 900, budgetUsd: 5, trajectory: "/logs/t.json", agent: "artificer" });
  assert.deepEqual(parseArgs(["--link", "/app", "x"]), { error: "--link goes with --bench." });
  assert.deepEqual(parseArgs(["--budget", "2", "x"]), { error: "--budget goes with --bench." });
  assert.deepEqual(parseArgs(["--bench", "--cmd-timeout", "soon", "x"]), { error: "--cmd-timeout needs a number above 0." });
  assert.deepEqual(parseArgs(["--bench", "--worktree", "web", "x"]), { error: "--bench works in the --link folder itself, not in a --worktree." });
});

test("bench: only a bench run links the home folder", () => {
  assert.throws(() => addLink(home, "write"), /can't be linked/);
});

test("bench, solo: the Artificer's commands run without asking, in the linked folder, each stopped at --cmd-timeout; the trajectory is written", { skip: NEEDS_POSIX }, async () => {
  const trajectory = join(home, "..", `${home.split("/").pop()}-trajectory.json`);
  script = (b) => {
    if (b.messages.length === 1) return { tools: [{ name: "bash", input: { command: `cd ${home} && echo built > made.txt` } }] };
    if (b.messages.length === 3) return { tools: [{ name: "bash", input: { command: "echo waiting && sleep 5 && echo never" } }] };
    return { text: "REPORT: built it." };
  };
  const r = await runHeadless({ ...bench("--agent", "artificer", "--trajectory", trajectory), task: "Build it." });
  assert.equal(r.status, "done");
  assert.equal(approvalLevel(), "god");
  assert.deepEqual(r.declined, [], "nothing waited for approval");
  assert.equal(readFileSync(join(home, "made.txt"), "utf8"), "built\n", "the command ran, in the task's folder");
  assert.ok(api.seen.every((s) => s.who === "Artificer"), "the Artificer alone");
  assert.match(JSON.stringify(api.seen[0].body.messages[0].content), /linked as links\//, "it was told where it works");
  assert.match(JSON.stringify(api.seen[2].body.messages.at(-1).content), /Stopped after 1s/);

  const t = JSON.parse(readFileSync(trajectory, "utf8"));
  assert.equal(t.schema_version, "ATIF-v1.8");
  assert.equal(t.session_id, r.id);
  assert.equal(t.agent.name, "outpost");
  assert.deepEqual(t.steps.map((s: any) => s.step_id), t.steps.map((_: unknown, i: number) => i + 1));
  const agentSteps = t.steps.filter((s: any) => s.source === "agent");
  assert.equal(agentSteps.length, 3);
  assert.deepEqual(agentSteps.map((s: any) => s.tool_calls?.[0]?.function_name ?? null), ["bash", "bash", null]);
  assert.equal(agentSteps[0].observation.results[0].source_call_id, agentSteps[0].tool_calls[0].tool_call_id);
  assert.match(agentSteps[1].observation.results[0].content, /Stopped after 1s/);
  assert.equal(agentSteps[2].message, "REPORT: built it.");
  assert.ok(agentSteps.every((s: any) => typeof s.metrics?.prompt_tokens === "number"));
  assert.equal(t.final_metrics.total_steps, t.steps.length);
  assert.ok(t.steps.some((s: any) => s.source === "user" && /Build it\./.test(s.message)));
});

test("bench, full crew: the plan is approved, the crew member sent runs its command, and it's in the trajectory as a subagent's", { skip: NEEDS_POSIX }, async () => {
  const trajectory = join(home, "..", `${home.split("/").pop()}-crew.json`);
  script = (b) => {
    const who = whoAsks(b), res = lastToolResults(b);
    if (who === "Artificer") return isFirstTurn(b) ? { tools: [{ name: "bash", input: { command: `cd ${home} && echo crew > crew.txt` } }] } : { text: "REPORT: wrote it." };
    if (isFirstTurn(b)) return { tools: [{ name: "submit_plan", input: { plan: "1. The Artificer writes it\n2. I report" } }] };
    if (res.includes("approved the plan")) return { tools: [{ name: "dispatch", input: { adventurer: "artificer", brief: "write crew.txt" } }] };
    if (res.includes("REPORT")) return { text: "All done." };
    return { text: "Stopped at the plan." };
  };
  const r = await runHeadless({ ...bench("--trajectory", trajectory), task: "Write it." });
  assert.equal(r.status, "done");
  assert.equal(r.text, "All done.");
  assert.deepEqual(r.declined, []);
  assert.equal(readFileSync(join(home, "crew.txt"), "utf8"), "crew\n");
  const t = JSON.parse(readFileSync(trajectory, "utf8"));
  assert.equal(t.extra.crew_member, "quartermaster");
  assert.ok(t.subagent_trajectories?.some((s: any) => s.extra.crew_member === "artificer" && s.steps.some((x: any) => x.tool_calls?.[0]?.function_name === "bash")));
});

test("bench: --model puts the whole crew on that model (what Harbor's -m names)", async () => {
  const { agentSettings, setAgentSettings } = await import("../../src/services/outposts/settings.service.ts");
  const { CREW_IDS } = await import("../../src/services/crew/crew.service.ts");
  assert.equal(bench("--model", "claude-haiku-5-5").model, "claude-haiku-5-5");
  assert.deepEqual(parseArgs(["--model", "claude-haiku-5-5", "x"]), { error: "--model goes with --bench." });
  script = () => ({ text: "REPORT: done." });
  try {
    const r = await runHeadless({ ...bench("--agent", "artificer", "--model", "claude-haiku-5-5"), task: "Say done." });
    assert.equal(r.status, "done");
    assert.ok(CREW_IDS.every((id) => agentSettings(id).model === "claude-haiku-5-5"));
    assert.equal(api.seen[0].body.model, "claude-haiku-5-5");
  } finally { for (const id of CREW_IDS) setAgentSettings(id, { model: null }); }
});
