import { legacyOnly } from "../chatgpt/scope.service.js";
// The real-world side of Auto (routing.service.ts holds the decisions): which routes this camp can run,
// from the model registry and what's connected; their prices, credentials and cooldowns; what's
// been observed of each; the routing log; and the comparison of Auto with fixed models.
//
// The routing log (camp/routing.jsonl) holds decisions and outcomes: task, trigger, candidates,
// exclusions, the route chosen, the policy version, estimates, usage, latency, switches and how it
// ended. Never a prompt, never a key. It keeps its newest ROUTING_MAX records.

import { statSync } from "node:fs";
import { appendLine, changingFile, readJsonl, readJsonOr, writeJsonAtomic } from "../../utils/atomic.js";
import { Backoffs } from "../../utils/backoff.js";
import { rateOf } from "../run/costs.service.js";
import { newestOver, trimLog } from "../../stores/archive.store.js";
import { anthropicKey, providersState, seesByName } from "../../providers/providers.provider.js";
import { autoExcluded, campRuntime, compactAt, type Effort } from "../outposts/settings.service.js";
import { pausedUntil, pauseMessage } from "../../stores/limits.store.js";
import { verifies } from "../run/oplog.service.js";
import { AttemptTracker, carried, failureLines, materialChange, priorSuccess, profileTask, repeatedFailureEvidence, selectRoute, showsRisk, type AutoPreference, type ProfileInput } from "./routing.service.js";
import { POLICY, routeId, type CandidateSnapshot, type Decision, type Estimate, type EstimateOverride, type Evidence, type Health, type Policy, type Route, type TaskFamily, type TaskProfile, type Tier, type Trigger } from "./routing.service.js";
import type { ModelInfo } from "../../providers/models.provider.js";
import { contextWindow } from "../../providers/windows.provider.js";
import type { ReviewerChoice } from "./crossreview.service.js";
import { runnersForAuto } from "../../providers/runners.provider.js";
import { campFile } from "../../config/paths.js";

export const ROUTING_LOG = campFile("routing.jsonl");
export const EVIDENCE_PATH = campFile("routing-evidence.json");
const MAX_OUTPUT = 32_000; // what the agent loop asks a Claude model for (agent.service.ts MAX_TOKENS)

// ---------- Routes from the registry ----------
// The tier a model you picked yourself would have as a route (null: not one Auto knows how to place).
export function tierOf(model: string): Tier | null {
  const colon = model.indexOf(":");
  return colon < 0 ? claudeTier(model) : openTier(model.slice(colon + 1));
}
function claudeTier(id: string): Tier | null {
  if (/^claude-(fable|mythos)-/.test(id)) return "frontier";
  if (/^claude-opus-/.test(id)) return "opus";
  if (/^claude-sonnet-/.test(id)) return "sonnet";
  if (/^claude-haiku-/.test(id)) return "haiku";
  return null;
}
function openTier(id: string): Tier {
  if (/^gpt-\d+(\.\d+)?-luna/.test(id)) return "open-fast"; // OpenAI's: Luna is its small one, Terra its middle
  if (/^gpt-\d+(\.\d+)?-terra/.test(id)) return "open-unknown";
  if (/^(gpt-([5-9]|\d{2})|o[3-9])/.test(id) && !/mini|nano/.test(id)) return "open-strong"; // its larger reasoning models
  if (/deepseek-v\d+-pro|deepseek-reasoner|gemini-[\d.]+-pro|qwen.*(235b|max)|llama.*(405b|maverick)/i.test(id)) return "open-strong";
  if (/flash|fast|mini|instant|lite|8b|scout|nano/i.test(id)) return "open-fast";
  return "open-unknown";
}
// What each provider's models can take, as far as is known. Anything unknown is assumed missing.
export const PROVIDER_CAPS: Record<string, { images: (id: string) => boolean; context: number; maxOutput: number; tools?: (id: string) => boolean }> = {
  deepseek: { images: (id) => seesByName("deepseek", id), context: 128_000, maxOutput: 8_192 },
  gemini: { images: (id) => seesByName("gemini", id), context: 1_000_000, maxOutput: 8_192 },
  groq: { images: (id) => seesByName("groq", id), context: 128_000, maxOutput: 8_192 },
  // OpenAI: the 4o models write at most 16k; o1-mini and o3-mini can't be shown images; GPT-6.1 Terra can't call tools here.
  openai: { images: (id) => seesByName("openai", id), context: 128_000, maxOutput: 16_384 }, // every one of its models calls tools: some only through the Responses API (providers.provider.ts)
  openrouter: { images: (id) => seesByName("openrouter", id), context: 32_000, maxOutput: 8_192 },
};

// Every model you can pick, at each effort Auto considers for it.
export function routesFrom(models: ModelInfo[], policy: Policy = POLICY): Route[] {
  const out: Route[] = [];
  // (On the Claude plan a run is Claude Code's, which makes its transcript smaller by rules of its own.)
  const compactShare = campRuntime() === "claude-code" ? 0 : compactAt();
  for (const m of models) {
    if (!m.provider) {
      const tier = claudeTier(m.id);
      if (!tier) continue;
      const efforts = (policy.effortsByTier[tier] ?? [undefined]).filter((e) => !e || m.efforts.includes(e));
      for (const effort of efforts.length ? efforts : [undefined]) {
        out.push({ id: routeId(m.id, effort), model: m.id, provider: "anthropic", effort: effort as Effort | undefined, tier,
          caps: { images: true, tools: true, serverTools: true, contextTokens: contextWindow(m.id) ?? 200_000, maxOutput: MAX_OUTPUT, managesContext: true, ...(compactShare ? { compactShare } : {}) }, price: rateOf(m.id) ?? null });
      }
      continue;
    }
    if (m.runner) {
      // A runner's model is one of Auto's choices only when you added it. On the CLI's own sign-in
      // it has no dollar cost; on a key, the key's price. Its tier is its model's.
      if (!m.auto) continue;
      out.push(runnerRoute(m.id, m.runner, !!m.subscription));
      continue;
    }
    const provider = m.id.slice(0, m.id.indexOf(":"));
    const caps = PROVIDER_CAPS[provider] ?? { images: () => false, context: 32_000, maxOutput: 8_192 };
    const bare = m.id.slice(provider.length + 1);
    out.push({ id: routeId(m.id), model: m.id, provider, tier: openTier(bare), free: !!m.free,
      caps: { images: caps.images(bare), tools: caps.tools?.(bare) ?? true, serverTools: false, contextTokens: caps.context, maxOutput: caps.maxOutput }, price: rateOf(m.id) ?? null });
  }
  return out;
}

// A runner's CLI is given the camp's tools and nothing else, so it can call tools and has no web
// tools of the provider's; what its model can hold is taken as a mid-sized context.
function runnerRoute(model: string, runner: string, subscription: boolean): Route {
  const rest = model.slice(runner.length + 1);
  return { id: routeId(model), model, provider: runner, runner, ...(subscription ? { subscription: true } : {}), tier: tierOf(rest) ?? openTier(rest),
    caps: { images: true, tools: true, serverTools: false, contextTokens: 128_000, maxOutput: 16_384 }, price: subscription ? { input: 0, output: 0 } : rateOf(rest) ?? null };
}

// ---------- Health ----------
// Process-wide, so a route that's cooling down is skipped by every task until it's ready.
const health = new Map<string, Health>();
export function coolDown(key: string, ms: number, reason: string, now = clock()) {
  const until = now + Math.max(0, ms);
  const was = health.get(key)?.cooldownUntil ?? 0;
  health.set(key, { cooldownUntil: Math.max(was, until), reason });
}
// A provider that refused outright, or a runner whose CLI couldn't be started: other tasks try the
// others first for a while. Nobody waits for it (see TaskRouter.decide): time isn't what brings it back.
// model: only this one of the provider's was refused (there's no such model).
const REFUSED_MS = 10 * 60_000;
export function refusedOutright(provider: string, reason = "refused", model?: string) {
  const key = model ? `model:${model}` : `provider:${provider}`;
  coolDown(key, REFUSED_MS, reason);
  health.set(key, { ...health.get(key), refused: true, ...(model ? { provider } : {}) });
}
// It answered (that model did), or you've connected it again (any of them may): it's a choice like any other.
export function takesAgain(provider: string, model?: string) {
  spentOuts.succeeded(provider);
  for (const [key, h] of health) if (h.refused && (key === `provider:${provider}` || (h.provider === provider && (!model || key === `model:${model}`)))) health.delete(key);
}
// A provider that says the money's gone (no credit, or a spend limit) is left alone for hours by the
// small jobs, which nobody is watching: only you can put that right, and it's seldom minutes later.
// (Crew runs go by refusedOutright, above.) Asked again in that time, because nothing else could take
// the job, it doesn't start its hours over.
const SPENT_MS = 6 * 3_600_000;
const spentOuts = new Backoffs(SPENT_MS, SPENT_MS, () => clock());
export function spentOut(provider: string) { if (!spentOuts.waiting(provider)) spentOuts.failed(provider); }
// (On your subscription Claude spends nothing, whatever the API key said before you changed over.)
export const isSpentOut = (provider: string) => !(provider === "anthropic" && campRuntime() === "claude-code") && spentOuts.waiting(provider) > 0;
// The snapshot as a small job is to see it.
export function leaveSpentOut(snap: CandidateSnapshot): CandidateSnapshot {
  for (const provider of new Set(snap.routes.map((r) => r.provider))) {
    if (isSpentOut(provider)) snap.health[`provider:${provider}`] = { cooldownUntil: snap.now + spentOuts.waiting(provider), reason: "out of money", refused: true };
  }
  return snap;
}
// The longest a route is set aside on a provider's word ("Retry-After"): past that it's asked again,
// so one wild answer can't take a model away for as long as the outpost runs.
const COOL_MAX_MS = 60 * 60_000;
// Nothing else can take it: a provider something else was refused by is asked after all. It says no at
// once if nothing has changed, and in its own words, where waiting would tell you nothing; and you
// may have put the key or the balance right since.
export function orRefused(snap: CandidateSnapshot, select: () => Decision): Decision {
  const d = select();
  if (d.kind === "selected" || !Object.values(snap.health).some((h) => h.refused)) return d;
  snap.health = Object.fromEntries(Object.entries(snap.health).filter(([, h]) => !h.refused));
  return select();
}
// models: the ones being chosen between, each of which may have a weekly limit of its own.
function healthNow(models: string[]): Record<string, Health> {
  const out: Record<string, Health> = Object.fromEntries(health);
  // On your subscription the plan's limit is the provider's cooldown.
  if (campRuntime() === "claude-code") {
    const until = pausedUntil(clock());
    if (until) out["provider:anthropic"] = { cooldownUntil: until, reason: "your plan's limit" };
    for (const m of new Set(models)) {
      const own = pausedUntil(clock(), m);
      if (own && own > (until ?? 0) && own > (out[`model:${m}`]?.cooldownUntil ?? 0)) out[`model:${m}`] = { cooldownUntil: own, reason: "your plan's limit on this model", plan: true };
    }
  }
  return out;
}

// ---------- Evidence ----------
// An outcome is graded before it counts. A run that ended "done" is a success only if the last
// check it ran (tests, a build, a linter) passed and nothing was changed after; with no check it's
// worth a little more than what was expected of the route anyway; with its last check failing, or
// out of turns, it's a failure. Stopped, over budget, refused, cut off and errored runs say nothing
// about the route's ability, and aren't counted.
export type Grade = "verified" | "unverified" | "failed";
export function gradeOf(status: string, checked: boolean | null): Grade | null {
  if (status === "done") return checked === true ? "verified" : checked === false ? "failed" : "unverified";
  return status === "out_of_turns" ? "failed" : null;
}
const storedEvidence = (): Evidence => {
  const e = readJsonOr(EVIDENCE_PATH, {});
  return e && typeof e === "object" && !Array.isArray(e) ? (e as Evidence) : {};
};
const graded = (x: { expected?: number } | undefined): x is { n: number; ok: number; expected: number } => typeof x?.expected === "number";
// Records from before outcomes were graded (any "done" counted as a success, on a task of any
// difficulty) can't be compared with what was expected of the route, so they aren't used.
export function loadEvidence(): Evidence {
  return Object.fromEntries(Object.entries(storedEvidence()).map(([route, families]) =>
    [route, Object.fromEntries(Object.entries(families ?? {}).filter(([, x]) => graded(x)))]));
}
// difficulty: the task's, as profiled when the route was chosen, so the outcome is weighed against
// what was expected of this route on a task that hard.
export function noteOutcome(route: Pick<Route, "id" | "tier" | "effort">, family: TaskFamily, difficulty: number, grade: Grade) {
  return changingFile(EVIDENCE_PATH, () => {
    const policy = routingPolicy();
    const expected = priorSuccess(route, { difficulty }, policy);
    const e = storedEvidence();
    const families = (e[route.id] ??= {});
    const was = families[family];
    const slot = graded(was) ? was : { n: 0, ok: 0, expected: 0 };
    const worth = grade === "verified" ? 1 : grade === "failed" ? 0 : expected + policy.unverifiedCredit * (1 - expected);
    families[family] = { n: slot.n + 1, ok: Math.round((slot.ok + worth) * 1e4) / 1e4, expected: Math.round((slot.expected + expected) * 1e4) / 1e4 };
    writeJsonAtomic(EVIDENCE_PATH, e);
  });
}

// ---------- Test hooks ----------
// Tests supply the clock, the estimates, and (if they like) the policy, so a decision can be reproduced.
let testHooks: { now?: () => number; estimates?: CandidateSnapshot["estimates"]; policy?: Policy; deadlineMs?: number } = {};
export function setRoutingForTests(h: typeof testHooks | null) { testHooks = h ?? {}; if (!h) resetHealthForTests(); }
export const clock = () => testHooks.now?.() ?? Date.now();
export const routingPolicy = (): Policy => testHooks.policy ?? POLICY;
export const taskDeadlineMs = () => testHooks.deadlineMs ?? routingPolicy().deadlineMs;
export const resetHealthForTests = () => { health.clear(); spentOuts.clear(); };

// ---------- The snapshot ----------
// noRunners: a runner takes a whole task from its start (its CLI holds the conversation), so it
// isn't a route a run already under way can change to, and the camp's small jobs don't go to one.
export function snapshot(models: ModelInfo[], o: { confidential: boolean; notesGiven?: boolean; budgetLeftUsd?: number; noRunners?: boolean }): CandidateSnapshot {
  legacyOnly();
  const credentials: Record<string, boolean> = { anthropic: campRuntime() === "claude-code" || !!anthropicKey() };
  let approved: string[] = [];
  try {
    for (const p of providersState()) { credentials[p.id] = p.connected; if (p.approved) approved.push(p.id); }
  } catch { approved = []; }
  // A runner you put in Auto: usable when its CLI is there and connected. When it isn't, its
  // models stay on the list as routes that can't be picked, each with the reason, so the record
  // of the decision says why it was skipped.
  const routes = routesFrom(models, routingPolicy()).filter((r) => !(o.noRunners && r.runner));
  const unavailable: Record<string, string> = {};
  if (!o.noRunners) for (const r of runnersForAuto()) {
    credentials[r.id] = r.ready;
    if (r.ready) continue;
    unavailable[r.id] = r.why ?? "its CLI can't be used right now";
    for (const model of r.auto) if (!routes.some((x) => x.model === model)) routes.push(runnerRoute(model, r.id, r.connect === "signin"));
  }
  return {
    routes,
    ...(Object.keys(unavailable).length ? { unavailable } : {}),
    now: clock(),
    health: healthNow(routes.map((r) => r.model)),
    credentials,
    workspace: { confidential: o.confidential, approvedProviders: approved, exclude: autoExcluded(), ...(o.notesGiven ? { notesGiven: true } : {}) },
    ...(o.budgetLeftUsd != null ? { budgetLeftUsd: o.budgetLeftUsd } : {}),
    evidence: loadEvidence(),
    ...(testHooks.estimates ? { estimates: testHooks.estimates } : {}),
  };
}

// ---------- The log ----------
export type RouteStep = { at: number; route: string; model: string; effort?: Effort; trigger: Trigger; reason: string; evidence?: string };
export type DecisionRecord = {
  kind: "decision"; at: string; task: string; run: string; agent: string; mode: string; trigger: Trigger; policyVersion: string;
  candidates: string[]; exclusions: { routeId: string; reason: string }[]; selected?: string; fallbacks?: string[]; kept?: boolean;
  estimates?: Pick<Estimate, "routeId" | "attemptSuccess" | "completion" | "expectedUsd" | "expectedSeconds" | "priceKnown" | "samples">[];
  shortfall?: number; unavailable?: string; profile: Pick<TaskProfile, "family" | "scope" | "consequence" | "difficulty" | "signals">;
};
export type OutcomeRecord = {
  kind: "outcome"; at: string; task: string; run: string; agent: string; mode: string; // mode: "auto:<pref>" or "manual"
  status: string; ok: boolean; grade?: Grade; seconds: number; usd: number; switches: number; family?: TaskFamily;
  routes: Omit<RouteUse, "model">[];
  source?: "observed" | "fixture";
};
export function logDecision(d: Decision, ctx: { task: string; run: string; agent: string; mode: string; profile: TaskProfile; candidates: string[] }) {
  const rec: DecisionRecord = {
    kind: "decision", at: new Date(clock()).toISOString(), task: ctx.task, run: ctx.run, agent: ctx.agent, mode: ctx.mode, trigger: d.trigger, policyVersion: d.policyVersion,
    candidates: ctx.candidates, exclusions: d.exclusions,
    profile: { family: ctx.profile.family, scope: ctx.profile.scope, consequence: ctx.profile.consequence, difficulty: ctx.profile.difficulty, signals: ctx.profile.signals },
    ...(d.kind === "selected"
      ? { selected: d.primary.id, fallbacks: d.fallbacks.map((r) => r.id), ...(d.kept ? { kept: true } : {}), ...(d.shortfall != null ? { shortfall: d.shortfall } : {}),
          estimates: d.estimates.map((e) => ({ routeId: e.routeId, attemptSuccess: e.attemptSuccess, completion: e.completion, expectedUsd: e.expectedUsd, expectedSeconds: e.expectedSeconds, priceKnown: e.priceKnown, samples: e.samples })) }
      : { unavailable: d.reason }),
  };
  record(rec);
}
// Who reviewed a change, and why: a model from another provider than the author's, or the
// reviewer's own (crossreview.service.ts). Kept with Auto's decisions, since it is one.
export type ReviewRecord = {
  kind: "review"; at: string; task: string; run: string; agent: string; policyVersion: string;
  authors: string[]; own: string; selected?: string; kept?: string; reason: string; exclusions: { routeId: string; reason: string }[];
};
export function logReviewer(c: ReviewerChoice, ctx: { task: string; run: string; agent: string; authors: string[]; own: string }) {
  record({ kind: "review", at: new Date(clock()).toISOString(), ...ctx, policyVersion: routingPolicy().version, reason: c.reason, exclusions: c.exclusions,
    ...(c.kind === "other" ? { selected: c.route } : { kept: c.reason }) });
}
export function logOutcome(rec: Omit<OutcomeRecord, "kind" | "at">) {
  record({ kind: "outcome", at: new Date(clock()).toISOString(), ...rec });
}

// Both readers go through the whole log (the comparison adds up every outcome; a task picked up
// again wants its last decision, however far back), so what's kept is generous: a run writes two
// to four records, which makes this a thousand runs and more.
export const ROUTING_MAX = 5000;  // records kept: the oldest make way
const ROUTING_SLACK = 500;        // how far past that the file may grow before it's cut back (so it isn't rewritten on every run)

// Parsed once and kept until the file changes: it's read as every Auto-routed run begins, and it
// only changes when a run is written down. (The folder is in the stamp: each test file has its own camp.)
type Logged = DecisionRecord | OutcomeRecord | ReviewRecord;
let logCache: { stamp: string; size: number; list: Logged[] } | null = null;
function loadLog(): NonNullable<typeof logCache> {
  const st = statSync(ROUTING_LOG, { throwIfNoEntry: false });
  const stamp = `${process.cwd()}|${st ? `${st.mtimeMs}:${st.size}` : "none"}`;
  if (logCache?.stamp === stamp) return logCache;
  const list = st ? readJsonl<Logged>(ROUTING_LOG).filter((r) => r && typeof r === "object") : [];
  return (logCache = { stamp, size: st?.size ?? 0, list });
}
function record(rec: Logged) {
  try {
    const have = loadLog(); // as the file is now: another camp process may have written to it since
    const line = JSON.stringify(rec);
    appendLine(ROUTING_LOG, line);
    // Past the slack the oldest make way, into the archive: under the log's lock, from the file as it
    // is then, and only once they're in the archive (trimLog).
    if (have.list.length + 1 > ROUTING_MAX + ROUTING_SLACK && trimLog(ROUTING_LOG, "routing", newestOver(ROUTING_MAX, ROUTING_SLACK))) { logCache = null; return; }
    // What's kept stays good only if the file grew by exactly this line. Otherwise (someone else
    // wrote in between, or a torn last line was closed off first) it's read again next time.
    const st = statSync(ROUTING_LOG);
    if (st.size !== have.size + Buffer.byteLength(line) + 1) { logCache = null; return; }
    have.list.push(rec);
    logCache = { stamp: `${process.cwd()}|${st.mtimeMs}:${st.size}`, size: st.size, list: have.list };
  } catch { logCache = null; /* the log is a record, never a reason to fail a run */ }
}
// Every decision and outcome kept, oldest first (the caller's own list). Empty if there's no log, or it can't be read.
export function routingLog(): (DecisionRecord | OutcomeRecord)[] {
  try { return loadLog().list.filter((r): r is DecisionRecord | OutcomeRecord => r.kind !== "review"); } catch { return []; }
}
// The reviewer choices kept in the same log, oldest first.
export function reviewerLog(): ReviewRecord[] {
  try { return loadLog().list.filter((r): r is ReviewRecord => r.kind === "review"); } catch { return []; }
}
// The route a task was last on (so a resumed task carries on where it was, unless there's reason to change).
export function lastRouteOf(task: string, agent: string): string | undefined {
  let list: Logged[] = [];
  try { list = loadLog().list; } catch { /* no log to go by: a fresh start */ }
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i];
    if (r.kind === "decision" && r.task === task && r.agent === agent && r.selected) return r.selected;
  }
  return undefined;
}

// ---------- Auto against fixed models ----------
// Matched tasks (same task id) run under Auto and under a fixed model. Spend per success counts
// every attempt, failed ones and rescues included. Observed runs and scripted fixtures are kept apart.
export type ArmReport = { arm: string; source: "observed" | "fixture"; tasks: number; completed: number; completionRate: number; usdPerSuccess: number | null; medianSeconds: number | null };
export function routingReport(records: (DecisionRecord | OutcomeRecord)[] = routingLog()): { arms: ArmReport[]; matchedTasks: number } {
  const outcomes = records.filter((r): r is OutcomeRecord => r.kind === "outcome");
  const arms = new Map<string, OutcomeRecord[]>();
  const armOf = (o: OutcomeRecord) => (o.mode.startsWith("auto") ? o.mode : `manual:${o.routes[0]?.route ?? "?"}`);
  for (const o of outcomes) {
    const k = `${armOf(o)}|${o.source ?? "observed"}`;
    arms.set(k, [...(arms.get(k) ?? []), o]);
  }
  const byTask = new Map<string, Set<string>>();
  for (const o of outcomes) byTask.set(o.task, (byTask.get(o.task) ?? new Set()).add(armOf(o).startsWith("auto") ? "auto" : "fixed"));
  const matched = [...byTask.values()].filter((s) => s.size === 2).length;
  const report = [...arms.entries()].map(([k, list]): ArmReport => {
    const [arm, source] = k.split("|") as [string, "observed" | "fixture"];
    const done = list.filter((o) => o.ok);
    const spend = list.reduce((s, o) => s + o.usd, 0);
    const secs = done.map((o) => o.seconds).sort((a, b) => a - b);
    return { arm, source, tasks: list.length, completed: done.length, completionRate: done.length / list.length,
      usdPerSuccess: done.length ? spend / done.length : null, medianSeconds: secs.length ? secs[Math.floor((secs.length - 1) / 2)] : null };
  }).sort((a, b) => a.arm.localeCompare(b.arm) || a.source.localeCompare(b.source));
  return { arms: report, matchedTasks: matched };
}

export type { EstimateOverride };

// ---------- One task's routing ----------
// Each running agent has its own, so concurrent tasks in one conversation route independently.

const MUTATING = /(\bsed\s+-i|\bgit\s+(apply|commit|checkout\s+--|restore|am)\b|\bpatch\b|\bmv\b|\bcp\b|\brm\b|>\s*[\w./]|\btee\b|\bnpm\s+(i|install)\b|\bperl\s+-pi)/;
const CHANGE_TOOLS = new Set(["write_file", "edit_file"]);

// stepUsd, searchUsd: how much of usd was for prompts past the model's price step, and for web
// searches; left out when there was none. The rest is its tokens at its ordinary price.
export type RouteUse = { route: string; model: string; usd: number; input: number; output: number; turns: number; stepUsd?: number; searchUsd?: number };
type Call = { name: string; input: any; output: string; failed: boolean };
const bashFailed = (c: Call) => c.failed || /^Exit code [1-9]/.test(c.output);

// Did the run put its work to the test? The answer is the last check it ran (true: passed, false:
// failed), and null if it never ran one or changed something after the last one.
export class Verification {
  state: boolean | null = null;
  note(calls: Call[]) {
    for (const c of calls) {
      if (CHANGE_TOOLS.has(c.name)) { if (!c.failed) this.state = null; continue; }
      if (c.name !== "bash") continue;
      const command = String(c.input?.command ?? "");
      if (verifies(command)) this.state = !bashFailed(c);
      else if (!bashFailed(c) && MUTATING.test(command)) this.state = null;
    }
  }
}
const RISK_LINES = 5; // the failure lines kept as evidence of a risk: the first few, for the whole task
// A lead routed to hand work over that instead keeps working itself (this many turns of its own tool
// calls before it dispatches anything) is read again as the work, so the route can move up.
const HAND_OVER = new Set(["dispatch", "dispatch_helper", "submit_plan"]);
const WORKING_TURNS = 3;

const MODELS_ASKED = 3; // of one provider, when each refuses the task
export class TaskRouter {
  readonly mode: AutoPreference;
  route: Route | null = null;
  fallbacks: Route[] = [];
  steps: RouteStep[] = [];
  profile: TaskProfile;
  private initial: TaskProfile;
  private attempts = new AttemptTracker();
  private evidence: string[] = [];
  private repeated = 0;
  private triggeredAt = 0;  // the repeated-failure count that last set off a switch
  private penalties: Record<string, number> = {}; // routes left after distinct fixes kept failing on them
  private hardest = 0;      // the most distinct failed fixes seen on any route: the task stays that hard
  private pending: { trigger: Trigger; evidence: string } | null = null;
  retriesUsed = 0;          // across the whole task, whichever route
  routeAttempts = 0;        // passing failures in a row on the current route
  // The deadline is for waiting, not for working: it runs from when replies stopped arriving, and
  // is over when one arrives. A task an hour in has the same patience for an outage as a new one.
  private waitingSince: number | null = null;
  private checks = new Verification();
  private ownTurns = 0;     // a dispatching lead's turns of its own tool calls before it handed anything over
  private handedOver = false;
  private working = false;  // it didn't hand the work over: it's read as the work from now on
  private chosen = new Map<string, { route: Route; difficulty: number }>(); // each route this task was on, and how hard the task looked when it was last chosen
  // What a provider that manages its context counted for the last request, next to our estimate of
  // that same request: the estimate counts the whole transcript, the provider only what it kept.
  private sent = 0;
  private counted: { tokens: number; estimate: number } | null = null;
  readonly started = clock();
  readonly use = new Map<string, RouteUse>();

  constructor(private o: { mode: AutoPreference; task: string; run: string; agent: string; models: ModelInfo[]; confidential: boolean;
    notesGiven?: () => boolean; // asked at each choice: the run says once it has been sent the notes kept across projects
    budgetLeft: () => number | undefined; profile: Omit<ProfileInput, "requestTokens" | "evidence" | "repeatedFailures">; requestTokens: number }) {
    this.mode = o.mode;
    this.profile = this.initial = profileTask({ ...o.profile, requestTokens: o.requestTokens });
  }

  get deadlineAt() { return (this.waitingSince ?? clock()) + taskDeadlineMs(); }
  // How much longer this task will wait for a route to come back (the wait starts now, if it hasn't).
  waitLeft(): number {
    this.waitingSince ??= clock();
    return this.waitingSince + taskDeadlineMs() - clock();
  }
  // The request as a context-managing route would carry it: what the provider last counted, plus
  // whatever has been added since. Unknown until such a route has answered once.
  private managed(requestTokens: number): number | undefined {
    return this.counted ? this.counted.tokens + Math.max(0, requestTokens - this.counted.estimate) : undefined;
  }

  private reprofile(requestTokens: number) {
    const n = Math.max(this.repeated, this.hardest);
    this.profile = profileTask({ ...this.o.profile, requestTokens, managedTokens: this.managed(requestTokens), evidence: this.evidence, repeatedFailures: n >= routingPolicy().repeatFailureThreshold ? n : 0, working: this.working });
  }

  // What refused this task outright, in its own words, by provider or by model. It isn't asked again in this task.
  private refusals = new Map<string, string>();
  private modelsRefused = new Map<string, Set<string>>(); // by provider
  private unsaid: string[] = [];
  refused(provider: string, why: string) {
    const words = /[.!?]$/.test(why) ? why : `${why}.`;
    this.refusals.set(provider, words);
    this.unsaid.push(words);
    refusedOutright(provider);
  }
  // One model wouldn't take it: no such model, one the key may not use, or a request it won't have.
  // The provider's others may. After three, it's what is asked and not who: the rest aren't tried.
  // gone: there's no such model, whatever is asked, so other tasks try others first too. (A 403 doesn't
  // say which it is: a model the key may not use, or a request that was flagged.)
  refusedModel(provider: string, model: string, why: string, gone: boolean) {
    const words = /[.!?]$/.test(why) ? why : `${why}.`;
    const models = this.modelsRefused.get(provider) ?? new Set();
    this.modelsRefused.set(provider, models.add(model));
    this.refusals.set(models.size >= MODELS_ASKED ? provider : model, words);
    this.unsaid.push(words);
    if (gone) refusedOutright(provider, "refused", model);
  }
  // Told once in the conversation, as the task goes on without it; and in full when it can't go on.
  refusalToTell(): string { return this.unsaid.splice(0).join(" "); }
  // The model it would be on, but for a weekly limit your plan has on that one alone. Said once for each
  // model in a task: a task moved off a model you'd expect it on otherwise looks like Auto's own choice.
  private heldUnsaid: string | null = null;
  private heldSaid = new Set<string>();
  heldToTell(): string { const s = this.heldUnsaid; this.heldUnsaid = null; return s ?? ""; }
  private noteHeld(d: Decision, snap: CandidateSnapshot, select: (s: CandidateSnapshot) => Decision) {
    if (d.kind !== "selected" || !Object.values(snap.health).some((h) => h.plan)) return;
    const free = select({ ...snap, health: Object.fromEntries(Object.entries(snap.health).filter(([, h]) => !h.plan)) });
    if (free.kind !== "selected" || free.primary.model === d.primary.model) return;
    const model = free.primary.model, hold = snap.health[`model:${model}`];
    if (!hold?.plan || !hold.cooldownUntil || this.heldSaid.has(model)) return;
    this.heldSaid.add(model);
    this.heldUnsaid = pauseMessage(hold.cooldownUntil, model);
  }
  refusalWords(): string { return [...new Set(this.refusals.values())].join(" "); }

  // Choose (or keep) a route. historyTokens: what a new route would have to read again.
  decide(trigger: Trigger, requestTokens: number, historyTokens: number, evidence?: string, incumbent = this.route?.id): Decision {
    this.sent = requestTokens;
    this.reprofile(requestTokens);
    const snap = snapshot(this.o.models, { confidential: this.o.confidential, notesGiven: this.o.notesGiven?.(), budgetLeftUsd: this.o.budgetLeft(), noRunners: !!this.route });
    if (this.refusals.size) snap.unavailable = { ...snap.unavailable, ...Object.fromEntries([...this.refusals.keys()].map((p) => [p, "refused this task"])) };
    const select = (s: CandidateSnapshot) => selectRoute(this.profile, { trigger, incumbent, historyTokens, repeatedFailures: incumbent === this.route?.id ? this.repeated : 0, penalties: this.penalties, evidence, deadlineAt: this.deadlineAt }, s, routingPolicy(), this.mode);
    const d = orRefused(snap, () => select(snap));
    this.noteHeld(d, snap, select);
    logDecision(d, { task: this.o.task, run: this.o.run, agent: this.o.agent, mode: autoMode(this.mode), profile: this.profile, candidates: snap.routes.map((r) => r.id) });
    if (d.kind === "selected") {
      this.chosen.set(d.primary.id, { route: d.primary, difficulty: this.profile.difficulty });
      const changed = d.primary.id !== this.route?.id;
      this.fallbacks = d.fallbacks;
      if (changed || !this.steps.length) {
        // The failures counted so far were the old route's: they stay with it, and the new route
        // starts its own count.
        if (changed && this.route && this.repeated) {
          this.penalties[this.route.id] = Math.max(this.penalties[this.route.id] ?? 0, this.repeated);
          this.hardest = Math.max(this.hardest, this.repeated);
          this.repeated = 0;
          this.triggeredAt = 0;
          this.attempts.reset();
        }
        this.route = d.primary;
        this.routeAttempts = 0;
        this.steps.push({ at: clock(), route: d.primary.id, model: d.primary.model, ...(d.primary.effort ? { effort: d.primary.effort } : {}), trigger, reason: d.reason, ...(evidence ? { evidence } : {}) });
      }
    }
    return d;
  }

  // Is the current route still fit to take the next request? (Cheap: no estimates.)
  check(requestTokens: number): { trigger: Trigger; evidence: string } | null {
    this.sent = requestTokens;
    if (this.pending) { const p = this.pending; this.pending = null; return p; }
    const r = this.route;
    if (!r) return null;
    const size = carried(r, { requestTokens, managedTokens: this.managed(requestTokens) });
    if (size + r.caps.maxOutput > r.caps.contextTokens) return { trigger: "capacity", evidence: `the conversation (~${Math.round(size / 1000)}k tokens) outgrew ${r.model}'s ${Math.round(r.caps.contextTokens / 1000)}k context` };
    const h = healthNow([r.model]);
    const provider = h[`provider:${r.provider}`], model = h[`model:${r.model}`];
    // (Refused another task: this one is told so itself, if it's still so, when it next asks.)
    const until = Math.max(h[r.id]?.cooldownUntil ?? 0, provider?.refused ? 0 : provider?.cooldownUntil ?? 0, model?.refused ? 0 : model?.cooldownUntil ?? 0);
    if (until > clock()) return { trigger: "provider_unavailable", evidence: `${r.model} is cooling down` };
    return null;
  }

  // What this turn's tool calls turned up: progress, a reproduced failure, or a bigger task.
  observe(calls: Call[], requestTokens: number) {
    this.checks.note(calls);
    if (this.initial.family === "dispatch" && calls.length && !this.handedOver && !this.working) {
      if (calls.some((c) => HAND_OVER.has(c.name))) this.handedOver = true;
      else if (++this.ownTurns >= WORKING_TURNS) this.working = true;
    }
    for (const c of calls) {
      if (CHANGE_TOOLS.has(c.name) && !c.failed) { this.attempts.noteChange(`${c.name}:${canonicalish(c.input)}`); continue; }
      if (c.name !== "bash") continue;
      const command = String(c.input?.command ?? "");
      if (!bashFailed(c)) { if (MUTATING.test(command)) this.attempts.noteChange(`bash:${command}`); else this.attempts.noteSuccess(); continue; }
      // The only thing a run's output can say about the stakes: a failing check whose own failure
      // lines name a concurrency or correctness risk. Not what a file, a listing or a web page says.
      if (verifies(command)) for (const line of failureLines(c.output)) {
        const kept = line.slice(0, 300);
        if (this.evidence.length < RISK_LINES && showsRisk(kept) && !this.evidence.includes(kept)) this.evidence.push(kept);
      }
      const f = this.attempts.noteFailure(c.output);
      if (f && f.distinct > this.repeated) {
        this.repeated = f.distinct;
        if (f.distinct >= routingPolicy().repeatFailureThreshold && f.distinct > this.triggeredAt) this.pending = { trigger: "repeated_failure", evidence: repeatedFailureEvidence(f.distinct, f.excerpt) };
      }
    }
    if (this.pending) return;
    const before = this.profile;
    this.reprofile(requestTokens);
    const why = materialChange(before, this.profile, routingPolicy()) ?? null;
    if (why) this.pending = { trigger: "scope_change", evidence: why };
  }

  // A passing failure on the current route. Returns what to do: wait and ask the same route again,
  // or set it aside and try the next one.
  failed(retryAfterMs: number | undefined, waits: number[]): { do: "wait"; ms: number } | { do: "switch"; evidence: string } | { do: "give_up"; why: string } {
    const policy = routingPolicy();
    this.retriesUsed++;
    this.routeAttempts++;
    if (this.retriesUsed > policy.maxRetriesPerTask) return { do: "give_up", why: `gave up after ${policy.maxRetriesPerTask} retries across ${this.steps.length} model${this.steps.length === 1 ? "" : "s"}` };
    const left = this.waitLeft();
    const r = this.route!;
    if (this.routeAttempts > policy.retriesPerRoute || (retryAfterMs != null && retryAfterMs > left) || (retryAfterMs != null && retryAfterMs > policy.cooldownMs)) {
      coolDown(r.id, Math.min(retryAfterMs ?? policy.cooldownMs, COOL_MAX_MS), "unavailable");
      return { do: "switch", evidence: `${r.model} was unavailable${retryAfterMs != null ? ` (asked to wait ${Math.ceil(retryAfterMs / 1000)}s)` : ` after ${this.routeAttempts} tries`}` };
    }
    const ms = retryAfterMs ?? waits[Math.min(this.routeAttempts - 1, waits.length - 1)] ?? 0;
    return ms > left ? { do: "give_up", why: "the provider asked for a wait longer than the task's deadline" } : { do: "wait", ms };
  }

  // carries: the size of its last prompt, when that isn't all it read (a reply that searched the web is several requests).
  account(route: Route, usd: number, input: number, output: number, beside: { stepUsd?: number; searchUsd?: number; carries?: number } = {}) {
    const u = this.use.get(route.id) ?? { route: route.id, model: route.model, usd: 0, input: 0, output: 0, turns: 0 };
    u.usd += usd; u.input += input; u.output += output; u.turns++;
    if (beside.stepUsd) u.stepUsd = (u.stepUsd ?? 0) + beside.stepUsd;
    if (beside.searchUsd) u.searchUsd = (u.searchUsd ?? 0) + beside.searchUsd;
    this.use.set(route.id, u);
    takesAgain(route.provider, route.model);
    // A reply arrived: whatever outage there was is over, and the route's failures were passing ones.
    this.waitingSince = null;
    this.routeAttempts = 0;
    if (route.caps.managesContext && input > 0) this.counted = { tokens: beside.carries ?? input, estimate: this.sent };
  }

  // The task ended: log it, and credit (or debit) the routes that worked on it.
  finish(status: string, totalUsd: number) {
    const ok = status === "done";
    const grade = gradeOf(status, this.checks.state);
    logOutcome({ task: this.o.task, run: this.o.run, agent: this.o.agent, mode: autoMode(this.mode), status, ok, ...(grade ? { grade } : {}), seconds: Math.round((clock() - this.started) / 1000),
      usd: totalUsd, switches: Math.max(0, this.steps.length - 1), family: this.initial.family, routes: [...this.use.values()].map(({ model: _m, ...u }) => u) });
    try {
      const note = (id: string, g: Grade) => { const c = this.chosen.get(id); if (c && this.use.has(id)) noteOutcome(c.route, this.initial.family, c.difficulty, g); };
      const final = this.route?.id;
      // A route left because distinct fixes kept failing on it failed the task, however it ended.
      const left = new Set(this.steps.flatMap((s, i) => (i > 0 && s.trigger === "repeated_failure" ? [this.steps[i - 1].route] : [])));
      for (const id of left) if (id !== final) note(id, "failed");
      if (final && grade) note(final, grade);
    } catch { /* evidence is a refinement, never a reason to fail */ }
  }
}
export const autoMode = (p: AutoPreference) => `auto:${p}`;
const canonicalish = (v: unknown) => { try { return JSON.stringify(v); } catch { return String(v); } };
