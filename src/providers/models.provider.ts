import { legacyOnly } from "../services/chatgpt/scope.service.js";
// The models you can pick from: Claude's (from Claude Code on your subscription, or the Models API
// with an API key) and those of each provider you've connected, and what a crew member runs on.

import type { AgentSpec } from "../services/run/agent.service.js";
import { claudeCodeModels } from "./claude-code.provider.js";
import { getProject } from "../services/projects/conversations.service.js";
import { currentProjectId } from "../services/run/context.service.js";
import { priceLabel } from "../services/run/costs.service.js";
import { otherModel, PROVIDERS, providerEfforts, providerModels, providersState } from "./providers.provider.js";
import { isAutoChoice } from "../services/routing/routing.service.js";
import { agentSettings, campRuntime, EFFORTS, type Effort, type Runtime } from "../services/outposts/settings.service.js";
import { w } from "../services/crew/words.service.js";
import { anthropicClient } from "./anthropic.provider.js";
import { runnerModels } from "./runners.provider.js";
import { runnerModel } from "./acp.provider.js";

export const DEFAULT_MODEL = "claude-sonnet-5-5";

// ---------- Models you can pick from ----------
// provider: a model from another company (DeepSeek, Gemini, Groq, OpenAI, OpenRouter), named "<provider>:<model>". free: it costs nothing there.
// runner: it runs through another company's CLI (acp.provider.ts), named "<runner>:<model>". subscription: on that CLI's own sign-in, so it has
// no dollar cost here. auto: Auto may pick it (a runner's models are left out of Auto unless you add them).
export type ModelInfo = { id: string; name: string; efforts: Effort[]; price?: string; provider?: string; free?: boolean; runner?: string; subscription?: boolean; auto?: boolean };

// Used when the Models API can't be reached.
const FALLBACK_MODELS: ModelInfo[] = [
  { id: "claude-fable-5-2", name: "Claude Fable 5.2", efforts: EFFORTS },
  { id: "claude-fable-5-1", name: "Claude Fable 5.1", efforts: EFFORTS },
  { id: "claude-opus-5-6", name: "Claude Opus 5.6", efforts: EFFORTS },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", efforts: EFFORTS },
  { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", efforts: EFFORTS },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", efforts: EFFORTS },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", efforts: EFFORTS },
].map((m) => ({ ...m, price: priceLabel(m.id) }));

let modelCache: { at: number; models: ModelInfo[]; live: boolean; runtime: Runtime } | null = null;

// The models you can use, with the effort levels each one supports: from Claude Code on your
// subscription, or from the Models API with an API key.
export async function listModels(): Promise<{ models: ModelInfo[]; live: boolean }> {
  legacyOnly();
  const claude = await claudeModels();
  // After Claude's: the models of each provider you've connected, with the effort levels the ones that reason take.
  // Ask every provider at once — a slow one shouldn't hold up the others.
  const lists = await Promise.all(PROVIDERS.map(async (p) => {
    try {
      // OpenRouter lists hundreds: only its free ones are offered here.
      return (await providerModels(p.id)).filter((m) => p.id !== "openrouter" || m.free).map((m) => {
        const id = `${p.id}:${m.id}`, price = priceLabel(id); // listed for DeepSeek's own models and OpenAI's, or one you've set
        return { id, name: m.name, efforts: providerEfforts(p.id, m.id), provider: p.name, ...(m.free ? { free: true as const, price: "free" } : price ? { price } : {}) };
      });
    } catch { return []; /* it can't be reached just now: its models are left off the list */ }
  }));
  // Last: the models of each runner you've switched on, when its CLI is there and connected.
  const runners = await runnerModels(claude.models).catch(() => []);
  return { models: [...claude.models, ...lists.flat(), ...runners], live: claude.live };
}
export async function claudeModels(): Promise<{ models: ModelInfo[]; live: boolean }> {
  legacyOnly();
  const runtime = campRuntime();
  if (modelCache && modelCache.runtime === runtime && Date.now() - modelCache.at < 10 * 60_000) return modelCache;
  if (runtime === "claude-code") {
    const mine = await claudeCodeModels();
    const models = mine?.map((m) => ({ id: m.id, name: m.name, efforts: EFFORTS.filter((e) => m.efforts.includes(e)), price: priceLabel(m.id) }));
    modelCache = models?.length
      ? { at: Date.now(), models, live: true, runtime }
      : { at: Date.now() - 9 * 60_000, models: FALLBACK_MODELS, live: false, runtime }; // retry in a minute
    return modelCache;
  }
  try {
    const models: ModelInfo[] = [];
    for await (const m of anthropicClient().models.list()) {
      const caps = (m as unknown as { capabilities?: any }).capabilities;
      const efforts = EFFORTS.filter((level) => caps?.effort?.[level]?.supported);
      models.push({ id: m.id, name: m.display_name, efforts, price: priceLabel(m.id) });
    }
    if (!models.length) throw new Error("no models");
    modelCache = { at: Date.now(), models, live: true, runtime };
  } catch {
    modelCache = { at: Date.now() - 9 * 60_000, models: FALLBACK_MODELS, live: false, runtime }; // retry in a minute
  }
  return modelCache;
}

export function knownModel(id: string): ModelInfo | undefined {
  return modelCache?.models.find((m) => m.id === id) ?? FALLBACK_MODELS.find((m) => m.id === id);
}

// What a prompt is told about models: the one it's running on, and the ones this camp can run.
// A model knows a model's name only from its training or from what it's told here. Without
// this, a newer model you mention ("we have a large Fable 5.2 budget") can be news to whoever
// you're talking to, in a camp whose own model picker lists it.
export function modelsBlock(model: string, models: ModelInfo[] = modelCache?.models ?? FALLBACK_MODELS): string {
  const label = (m: ModelInfo) => `${m.name} (${m.id})`;
  const mine = models.find((m) => m.id === model);
  let others: string[] = [];
  try { others = providersState().filter((p) => p.connected).map((p) => p.name); } catch { /* the Claude models are the ones that matter here */ }
  return "## The models here\n" +
    `You are running on ${mine ? label(mine) : model}. The Claude models this ${w("camp")} can run: ${models.filter((m) => !m.provider).map(label).join(", ")}.` +
    (others.length ? ` Models from ${others.join(", ")} are connected as well.` : "") +
    ` These are real models the user can pick for a conversation or a ${w("crew")} member, whether or not you've heard of them. When the user names one, take it as that model. Don't describe what a model you don't know can do: say you don't know it beyond its name.`;
}

// A crew member's default from the code can be newer than what this sign-in is offered: Claude Code
// before 2.1.354 doesn't list Opus 5.6, and an Enterprise plan has it off until an admin turns it
// on. Then the version before it stands in. Only when the live list says so, and never for a model
// you picked yourself.
const STANDS_IN: Record<string, string> = { "claude-opus-5-6": "claude-opus-5-5" };
export function offeredDefault(model: string): string {
  const older = STANDS_IN[model];
  if (!older || !modelCache?.live) return model;
  const listed = (id: string) => modelCache!.models.some((m) => m.id.replace(/\[1m\]$/i, "") === id);
  return !listed(model) && listed(older) ? older : model;
}

// Which model a crew member's work in a project runs on, as it's set now: what the run itself was
// given (a conversation's or a job's own model), else the project's, else your override from mission
// control, else the code default. For what has to know before the run starts (whether a limit of your
// plan holds that model back); the run works out the same through resolveModel.
export const modelFor = (spec: Pick<AgentSpec, "id" | "model">, o: { project?: string | null; run?: string } = {}): string =>
  o.run ?? getProject(o.project ?? undefined)?.settings?.agents?.[spec.id]?.model ?? agentSettings(spec.id).model ?? offeredDefault(spec.model ?? DEFAULT_MODEL);

// What this agent actually runs on: what this one run was given (a scheduled job's own settings),
// else your override from mission control, else the code default.
// An effort level the model doesn't support is dropped rather than sent (it would be a 400).
export function resolveModel(spec: Pick<AgentSpec, "id" | "model" | "effort" | "forRun">): { model: string; effort?: Effort } {
  const s = agentSettings(spec.id);
  // A project can put a crew member on a different model for its own conversations.
  const here = getProject(currentProjectId())?.settings?.agents?.[spec.id];
  const model = modelFor(spec, { project: currentProjectId(), run: spec.forRun?.model });
  let effort = spec.forRun?.effort ?? (here?.model ? (here.effort as Effort | undefined) : undefined) ?? s.effort ?? spec.effort;
  if (isAutoChoice(model)) return { model }; // Auto chooses the effort along with the model, task by task
  if (runnerModel(model)) return { model };  // a runner's CLI has no effort level the camp can set
  const other = otherModel(model);
  const levels = other ? providerEfforts(other.provider, other.model) : knownModel(model)?.efforts;
  if (effort && levels && !levels.includes(effort)) effort = undefined;
  return { model, effort };
}
