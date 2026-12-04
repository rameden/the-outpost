// The stand-in CLI the ACP tests run (tests/fixtures/fake-acp.mjs), and what they share: a sandboxed
// camp, the camp's tools as a runner is handed them, and a run started on the stand-in. Each test
// file that imports this gets its own (one per file's process), so the files run side by side:
// src/providers/acp.provider.test.ts, acp-retries.test.ts and acp-reports.test.ts.
import { after, beforeEach } from "node:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { enterSandbox, REPO } from "./sandbox.ts";

export { REPO };

export const dir = enterSandbox("acp");
export const LOG = join(dir, "fake-acp.log");
process.env.FAKE_ACP_LOG = LOG;
process.env.OPENAI_API_KEY = "sk-the-camps-own-key";
process.env.GH_TOKEN = "gh-own-token";
export const { runAcp, probeRunner, preflight, runnerModel, runnerStart, selfTest, lastSelfTest, heldBackFor, reportsInFull, forgetSelfTestsForTests, useRunnerForTests, setRunnerTimingForTests, forgetRunnerProbes, RUNNERS, CAMP_SERVER, CANARY } = await import("../../src/../src/providers/acp.provider.ts");
export const { setCampProgressForTests } = await import("../../src/../src/providers/camptools.provider.ts");
export const { setRunnerSettings } = await import("../../src/services/outposts/settings.service.ts");
export const { rl } = await import("../../src/tools/tools.tool.ts");
export type AcpRun = Parameters<typeof runAcp>[0];

export const FAKE = join(REPO, "tests/fixtures/fake-acp.mjs");
useRunnerForTests(() => ({ file: process.execPath, args: [FAKE] }));
setRunnerTimingForTests({ toolsWaitMs: 400 });
after(() => { useRunnerForTests(null); setRunnerTimingForTests(null); setCampProgressForTests(null); rl.close(); });
// What a look at the CLI finds (its --version and --help, its account) is set by everything here
// but the steps, so a look is kept while that stays the same: each look starts the stand-in twice
// over, and a run that looked again every time spent most of its time starting node.
let looked = "";
export const fake = (o: object) => {
  process.env.FAKE_ACP = JSON.stringify(o);
  const { steps: _steps, ...look } = o as { steps?: unknown };
  if (JSON.stringify(look) !== looked) { looked = JSON.stringify(look); forgetRunnerProbes(); }
};
// (A runner isn't run before a check has passed on the way it connects: here one has, and found
// reports that carry less than the tool's name and its input, unless a test says otherwise.)
export const CHECKED = { signin: false, openai: false, anthropic: false };
beforeEach(() => { rmSync(LOG, { force: true }); fake({}); setRunnerTimingForTests({ toolsWaitMs: 400 }); setCampProgressForTests(null); forgetSelfTestsForTests(); setRunnerSettings("copilot", { inFull: CHECKED }); });
export const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
export const gone = (pid: number) => { try { process.kill(pid, 0); return false; } catch { return true; } };
export const logged = (): any[] => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

export const ran: { name: string; input: any }[] = [];
export const tool = (name: string, run: (input: any) => string | Promise<string>) =>
  ({ def: { name, description: name, input_schema: { type: "object", properties: {} } }, run: async (input: any) => { ran.push({ name, input }); return run(input); } }) as any;
export const TOOLS = [tool("read_file", (i) => `contents of ${i.path}`), tool("bash", () => { throw new Error("needs approval"); })];
export function start(o: Partial<AcpRun> = {}) {
  ran.length = 0;
  const seen = { deltas: [] as string[], texts: [] as string[], tools: [] as string[], notices: [] as string[], spent: 0 };
  const messages: any[] = [];
  const p = runAcp({ runner: "copilot", connect: "signin", model: "default", system: "You are the Scout.", task: "Look around.", tools: TOOLS, maxTurns: 20, messages,
    onDelta: (t) => seen.deltas.push(t), onText: (t) => seen.texts.push(t), onTool: (n) => seen.tools.push(n), onNotice: (t) => seen.notices.push(t), onSpend: (usd) => { seen.spent += usd; }, ...o });
  return { p, seen, messages };
}

export function tracking() {
  const seen = { now: 0, most: 0, runs: 0 };
  const slow = (name: string, ms = 120) => tool(name, async (i) => { seen.runs++; seen.most = Math.max(seen.most, ++seen.now); await sleep(i.ms ?? ms); seen.now--; return `${name} did ${i.path ?? i.command}`; });
  return { seen, tools: [slow("read_file"), slow("bash")] };
}
