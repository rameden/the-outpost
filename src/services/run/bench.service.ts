// The bench profile (headless --bench): one benchmark task, run inside the task's own throwaway
// container (Terminal-Bench through Harbor, say), start to finish with nobody there.
//
// Inside a container nothing outside the task is at stake, so the profile runs the way a benchmark
// needs and the way a laptop never should:
//   - its own throwaway camp in the temp folder, made fresh for the run, with the skills that come
//     with Outpost and nothing else (the task's folder can't be the camp: inside a camp .git is
//     read-only and src/ and tests/ count as Outpost's own code);
//   - the task's folder (--link) linked for writing, even when it's the home folder (/root);
//   - every shell command runs without asking (approval "god"), up to --cmd-timeout seconds each;
//   - the API runtime, secrets in a file, no embedder (it would try to download its model);
//   - the plan approved on its own, and what it did written as an ATIF trajectory (--trajectory).
//
// It refuses to start anywhere it can't tell it's in a container: /.dockerenv, or
// OUTPOST_BENCH_CONTAINER=1 said on purpose.
//
// The camp's folder is fixed when the camp's code loads (CAMP_ROOT in tools.tool.ts), so
// enterBench runs before any of it is imported: this file imports none of it but the trace store,
// which reads the folder when asked. What has to be done inside the camp (settings, the link) is
// in setUpBench, which loads what it needs then.

import { execFileSync } from "node:child_process";
import { gitSafeEnv } from "./sandbox.service.js";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { readBlob, readTrace, TRACE_DIR } from "../../stores/trace.store.js";
import { CODE_ROOT, campOf } from "../../config/paths.js";

export const CONTAINER_MARKER = "/.dockerenv";
// Outpost's own folder (CODE_ROOT, the nearest package.json up): the checkout, or where the bench
// bundle was unpacked (scripts/headless-build.ts). Its skills/ go into the camp.

export type BenchOptions = { link?: string; cmdTimeoutSec?: number; budgetUsd?: number; trajectory?: string; model?: string };

// Why a bench run won't start here, or null when it may. God mode in a throwaway container is the
// point; on a laptop it would be every command the model thinks of, run as you.
export function containerRefusal(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): string | null {
  if (exists(CONTAINER_MARKER) || env.OUTPOST_BENCH_CONTAINER === "1") return null;
  return "--bench runs every command without asking, so it only starts inside a container: " +
    `there's no ${CONTAINER_MARKER} here. If this really is a throwaway container, set OUTPOST_BENCH_CONTAINER=1.`;
}

// The skills that come with Outpost: the ones git tracks in a checkout (not ones imported or
// proposed since), or the whole skills/ folder of a bundle, which has no git.
function shippedSkills(root: string): string[] | null {
  // (A bundle is never a checkout of its own, even when it's unpacked inside one.)
  if (!existsSync(join(root, ".git"))) return null;
  try {
    return execFileSync("git", ["ls-files", "-z", "skills"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: gitSafeEnv(), timeout: 10_000 }).split("\0").filter(Boolean);
  } catch { return null; }
}

// Make the throwaway camp, move into it and set the environment the run needs. Returns its folder.
// Call it before importing anything else from src/. Throws when containerRefusal says no.
export function enterBench(o: BenchOptions = {}, env: NodeJS.ProcessEnv = process.env): string {
  const refusal = containerRefusal(env);
  if (refusal) throw new Error(refusal);
  // Paths given on the command line mean where it was run from, not the camp: made whole first.
  if (o.link) o.link = resolve(o.link);
  if (o.trajectory) o.trajectory = resolve(o.trajectory);
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "outpost-bench-")));
  const skills = env.OUTPOST_BENCH_SKILLS || join(CODE_ROOT, "skills");
  const tracked = env.OUTPOST_BENCH_SKILLS ? null : shippedSkills(CODE_ROOT);
  if (tracked) for (const file of tracked) cpSync(join(CODE_ROOT, file), join(dir, file), { recursive: true });
  else if (existsSync(skills)) cpSync(skills, join(dir, "skills"), { recursive: true });
  mkdirSync(join(dir, "skills"), { recursive: true });
  mkdirSync(campOf(dir), { recursive: true });
  process.chdir(dir);
  env.CAMP_RUNTIME = "api";          // the subscription runtime strips the API key
  env.OUTPOST_SECRETS = "file";      // a container has no keychain (libsecret)
  env.CAMP_SECRETS = "file";
  env.CAMP_SEMANTIC = "off";         // the embedder would download its model
  env.OUTPOST_RULE_SAMPLE = "0";     // no runs sampled for a rules check: the bench pays for the task only
  env.CAMP_RULE_SAMPLE = "0";
  // Read by tools.tool.ts as it loads: one command may run this long.
  if (o.cmdTimeoutSec) env.CAMP_CMD_TIMEOUT = String(o.cmdTimeoutSec);
  return dir;
}

// Inside the camp, once enterBench has moved there: god mode, the budget, the model every crew
// member runs on, the task's folder linked for writing. Returns the link's name, when there is one.
export async function setUpBench(o: BenchOptions): Promise<string | undefined> {
  const { setAgentSettings, setApprovalLevel, setBudgetUsd } = await import("../outposts/settings.service.js");
  const { addLink } = await import("../projects/links.service.js");
  const { CREW_IDS, takesQuests } = await import("../crew/crew.service.js");
  setApprovalLevel("god");
  if (o.budgetUsd) setBudgetUsd(o.budgetUsd);
  if (o.model) for (const id of CREW_IDS.filter(takesQuests)) setAgentSettings(id, { model: o.model });
  return o.link ? addLink(o.link, "write", process.cwd(), { bench: true }).name : undefined;
}

// What the run is told about where it works, before the task itself.
export const benchPreface = (link: string, path: string) =>
  `You're working in ${path} (linked as links/${link}). Run commands there (cwd "links/${link}", or cd ${path}). ` +
  "Nobody is at the keyboard: finish the task completely, then say what you did.\n\n";

// ---------- The trajectory (ATIF) ----------
//
// Harbor's Agent Trajectory Interchange Format (ATIF-v1.8, harbor rfcs/0001-trajectory-format.md):
// the run as steps, each the system, the user or the agent, with the agent's tool calls, what they
// returned, and each reply's tokens and cost. Made from the run's traces (trace.store.ts): the one
// the run started with is the trajectory, and every crew member it sent is one of its
// subagent_trajectories.

type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown };
type Usage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
export type AtifStep = {
  step_id: number; source: "system" | "user" | "agent"; message: string; timestamp?: string;
  model_name?: string; reasoning_content?: string;
  tool_calls?: { tool_call_id: string; function_name: string; arguments: Record<string, unknown> }[];
  observation?: { results: { source_call_id?: string; content?: string }[] };
  metrics?: { prompt_tokens?: number; completion_tokens?: number; cached_tokens?: number; cost_usd?: number };
};
export type Atif = {
  schema_version: "ATIF-v1.8"; session_id?: string; trajectory_id?: string;
  agent: { name: string; version: string; model_name?: string };
  steps: AtifStep[];
  final_metrics?: { total_prompt_tokens: number; total_completion_tokens: number; total_cached_tokens: number; total_cost_usd: number; total_steps: number };
  subagent_trajectories?: Atif[];
  extra?: Record<string, unknown>;
};

const textOf = (content: unknown): string =>
  typeof content === "string" ? content
    : Array.isArray(content) ? content.map((b: Block) => (b.type === "text" ? b.text ?? "" : b.type === "image" ? "[image]" : "")).filter(Boolean).join("\n")
      : "";

// One trace's lines as a trajectory.
export function traceToAtif(lines: any[], session?: string): Atif {
  const start = lines.find((l) => l.type === "start") ?? {};
  const end = lines.find((l) => l.type === "end");
  const turns = lines.filter((l) => l.type === "turn");
  const steps: AtifStep[] = [];
  const add = (s: Omit<AtifStep, "step_id">) => { const step = { step_id: steps.length + 1, ...s } as AtifStep; steps.push(step); return step; };
  const sent = lines.find((l) => l.type === "sent");
  const system = sent?.prompt ? readBlob(sent.prompt) : null;
  if (system) add({ source: "system", message: system, ...(sent.t ? { timestamp: sent.t } : {}) });
  let lastAgent: AtifStep | undefined;
  let replies = 0;
  const totals = { prompt: 0, completion: 0, cached: 0, cost: 0 };
  for (const line of lines) {
    if (line.type !== "msg" || !line.message) continue;
    const { role, content } = line.message as { role: string; content: unknown };
    const at = line.t ? { timestamp: line.t } : {};
    if (role === "assistant") {
      const blocks: Block[] = Array.isArray(content) ? content : [{ type: "text", text: String(content ?? "") }];
      const turn = turns[replies++];
      const u: Usage = turn?.usage ?? {};
      const prompt = (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
      const thinking = blocks.filter((b) => b.type === "thinking" && b.thinking).map((b) => b.thinking).join("\n");
      const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({
        tool_call_id: String(b.id), function_name: String(b.name),
        arguments: b.input && typeof b.input === "object" && !Array.isArray(b.input) ? b.input as Record<string, unknown> : { input: b.input ?? null },
      }));
      lastAgent = add({
        source: "agent", message: blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n"), ...at,
        ...(turn?.model ?? start.model ? { model_name: turn?.model ?? start.model } : {}),
        ...(thinking ? { reasoning_content: thinking } : {}),
        ...(calls.length ? { tool_calls: calls } : {}),
        ...(turn ? { metrics: { prompt_tokens: prompt, completion_tokens: u.output ?? 0, cached_tokens: u.cacheRead ?? 0, cost_usd: turn.costUsd ?? 0 } } : {}),
      });
      if (turn) { totals.prompt += prompt; totals.completion += u.output ?? 0; totals.cached += u.cacheRead ?? 0; totals.cost += turn.costUsd ?? 0; }
      continue;
    }
    // A user message: what tools returned goes on the agent step that called them; anything else is the user's.
    const blocks: Block[] = Array.isArray(content) ? content : [];
    const results = blocks.filter((b) => b.type === "tool_result");
    if (results.length && lastAgent) {
      lastAgent.observation = { results: [...(lastAgent.observation?.results ?? []), ...results.map((b) => ({ source_call_id: String(b.tool_use_id), content: textOf(b.content) }))] };
    }
    const said = Array.isArray(content) ? textOf(blocks.filter((b) => b.type !== "tool_result")) : textOf(content);
    if (said) add({ source: "user", message: said, ...at });
  }
  return {
    schema_version: "ATIF-v1.8",
    ...(session ? { session_id: session } : {}),
    trajectory_id: String(start.run ?? "run"),
    agent: { name: "outpost", version: String(start.commit ?? "dev"), ...(start.model ? { model_name: String(start.model) } : {}) },
    steps,
    final_metrics: {
      total_prompt_tokens: totals.prompt, total_completion_tokens: totals.completion, total_cached_tokens: totals.cached,
      total_cost_usd: Math.round((end?.costUsd ?? totals.cost) * 1_000_000) / 1_000_000, total_steps: steps.length,
    },
    extra: { crew_member: start.agent, ...(end ? { status: end.status } : {}) },
  };
}

// Every trace of the run (by its id), oldest first.
export function runTraces(id: string): any[][] {
  const out: any[][] = [];
  let months: string[];
  try { months = readdirSync(TRACE_DIR).sort(); } catch { return out; }
  for (const month of months) {
    let names: string[];
    try { names = readdirSync(join(TRACE_DIR, month)).sort(); } catch { continue; }
    for (const name of names) {
      if (!/\.jsonl(\.gz)?$/.test(name) || (name.endsWith(".jsonl") && names.includes(`${name}.gz`))) continue;
      const lines = readTrace(join(TRACE_DIR, month, name));
      const start = lines.find((l) => l.type === "start");
      if (start && (start.expedition === id || String(start.run ?? "").startsWith(`${id}:`))) out.push(lines);
    }
  }
  return out;
}

// The run's trajectory: the trace it started with (the lead, or the one crew member sent straight
// to), with every other one embedded as a subagent's.
export function runTrajectory(id: string): Atif {
  const traces = runTraces(id).sort((a, b) => (a[0]?.t ?? "").localeCompare(b[0]?.t ?? ""));
  const depthOf = (lines: any[]) => Number(lines.find((l) => l.type === "start")?.depth ?? 0);
  const lead = traces.find((t) => depthOf(t) === 0) ?? traces[0];
  if (!lead) return { schema_version: "ATIF-v1.8", session_id: id, agent: { name: "outpost", version: "dev" }, steps: [] };
  const root = traceToAtif(lead, id);
  const others = traces.filter((t) => t !== lead).map((t) => traceToAtif(t, id));
  if (others.length) {
    root.subagent_trajectories = others;
    const m = root.final_metrics!;
    for (const o of others) {
      const f = o.final_metrics!;
      m.total_prompt_tokens += f.total_prompt_tokens; m.total_completion_tokens += f.total_completion_tokens;
      m.total_cached_tokens += f.total_cached_tokens; m.total_cost_usd = Math.round((m.total_cost_usd + f.total_cost_usd) * 1_000_000) / 1_000_000;
    }
  }
  return root;
}

export function writeTrajectory(path: string, id: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(runTrajectory(id), null, 2) + "\n");
}
