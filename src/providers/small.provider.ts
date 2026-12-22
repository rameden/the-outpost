import { legacyOnly } from "../services/chatgpt/scope.service.js";
// One short question to the smallest model, for the camp's own housekeeping (tidying a memory,
// working out what's worth keeping from a run, naming a conversation). It runs the way the crew does: through your
// Claude subscription, or on the API key. It has no tools and takes one turn.

import Anthropic from "@anthropic-ai/sdk";
import { listModels } from "./models.provider.js";
import { coolDown, orRefused, refusedOutright, routingPolicy, snapshot } from "../services/routing/autoroute.service.js";
import { askClaudeCode, runClaudeCode } from "./claude-code.provider.js";
import { refusedByAnthropic } from "./anthropic.provider.js";
import { getProject } from "../services/projects/conversations.service.js";
import { ProviderError, anthropicKey, maySend, otherModel, providerAsk, providerChat } from "./providers.provider.js";
import { isAutoChoice, routeId, selectRoute, type Route, type TaskProfile, type Tier } from "../services/routing/routing.service.js";
import { campRuntime, smallModel } from "../services/outposts/settings.service.js";
import { pausedUntil } from "../stores/limits.store.js";

export const SMALL_MODEL = "claude-haiku-5-5";
// How many models Auto tries for one small job before saying it couldn't be done.
const AUTO_TRIES = 3;

// One model, asked once: another provider's, or Claude through your subscription or the API key.
// signal: the request is ended when it fires (the job is no longer waited for), and the ask fails.
async function askOn(model: string, system: string, prompt: string, maxTokens: number, signal?: AbortSignal): Promise<string> {
  const other = otherModel(model);
  if (other) {
    if (!signal) return providerAsk(other, system, prompt, maxTokens);
    // (providerAsk takes no signal: this is the request it makes, with one.)
    const r = await providerChat({ ...other, system, messages: [{ role: "user", content: prompt }], maxTokens, quick: true, signal });
    return r.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  }
  if (campRuntime() === "claude-code") {
    if (!signal) return (await askClaudeCode(system, prompt, model)).text;
    // (askClaudeCode takes no signal: this is the run it makes, with one. A stopped run comes back as a result.)
    const r = await runClaudeCode({ model, system, task: prompt, tools: [], maxTurns: 1, messages: [], signal, onDelta: () => {}, onText: () => {}, onTool: () => {} });
    if (signal.aborted) throw new Error("The small job was stopped.");
    return r.text;
  }
  const r = await new Anthropic({ apiKey: anthropicKey() }).messages.create({ model, max_tokens: maxTokens, system, messages: [{ role: "user", content: prompt }] }, signal ? { signal } : undefined).catch((e) => { throw refusedByAnthropic(e) ?? e; });
  return r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

// Auto, for a small job (routing.service.ts): the cheapest model that's connected, allowed this project's
// text, not cooling down, and up to a short, simple job, with the next best after it. What a small
// job is doesn't need working out from its words: it's one short turn, nothing rides on it, and it
// has no tools. It sets no effort either, so each model is one route; and it's never worth a large
// model, so the choice is among the smallest Claude model and other providers' models (which also
// keeps "what if it needs a second go" priced at a small model, not the largest).
// Empty: nothing can take it right now.
const SMALL_TIERS = new Set<Tier>(["haiku", "open-strong", "open-fast", "open-unknown"]);
export async function smallRoutes(system: string, prompt: string, maxTokens: number, project?: string): Promise<Route[]> {
  const web = String(getProject(project)?.settings?.web ?? "");
  const snap = snapshot((await listModels()).models, { confidential: web === "careful" || web === "off", noRunners: true });
  const seen = new Set<string>();
  snap.routes = snap.routes.filter((r) => SMALL_TIERS.has(r.tier) && !seen.has(r.model) && !!seen.add(r.model)).map((r) => ({ ...r, id: routeId(r.model), effort: undefined }));
  const profile: TaskProfile = {
    family: "chat", scope: "symbol", consequence: "cosmetic", difficulty: 0.1, followUp: false, signals: ["small job"],
    needs: { images: false, tools: false, serverTools: false, structured: false, requestTokens: Math.ceil((system.length + prompt.length) / 3) + maxTokens },
  };
  const d = orRefused(snap, () => selectRoute(profile, { trigger: "new_task", historyTokens: 0, repeatedFailures: 0 }, snap, routingPolicy(), "economy"));
  return d.kind === "selected" ? [d.primary, ...d.fallbacks].slice(0, AUTO_TRIES) : [];
}

// The model a small job for this project goes to, as Settings → Models has it. Under Auto there's none
// to name: it goes to whichever can take it.
export function smallModelFor(project?: string): string | undefined {
  const chosen = smallModel();
  if (isAutoChoice(chosen)) return undefined;
  const other = otherModel(chosen ?? undefined);
  return other && !maySend(other.provider, getProject(project)?.settings?.web) ? SMALL_MODEL : chosen ?? SMALL_MODEL;
}
// Until when your plan holds small jobs back (null: they can go): a limit on the whole plan, or a
// weekly one on the model they go to. For what does its small jobs unasked, and can wait.
export const smallHeldUntil = (project?: string, now = Date.now()) => pausedUntil(now, smallModelFor(project));

// project: the project the text comes from, if any. A project you've marked confidential (web:
// careful, or off) isn't sent to another provider unless you've approved that provider for it:
// otherwise its small jobs stay on Claude whatever you chose.
// signal: whoever asked has stopped waiting (Stop, while a run's transcript was being summarised):
// the request is ended and the ask fails. A job stopped that way says nothing about the model it was on.
export async function askSmall(system: string, prompt: string, maxTokens = 1500, o: { project?: string; signal?: AbortSignal } = {}): Promise<string> {
  legacyOnly();
  // You can point these at another model (Settings → Models): a free one from a provider you've connected, say, or Auto.
  const chosen = smallModel();
  if (isAutoChoice(chosen)) {
    const routes = await smallRoutes(system, prompt, maxTokens, o.project).catch((): Route[] => []);
    let failed: unknown;
    for (const r of routes) {
      try { return await askOn(r.model, system, prompt, maxTokens, o.signal); }
      catch (e) {
        if (o.signal?.aborted) throw e; // stopped, not failed: the route isn't set aside, and no other is asked
        failed = e;
        // Its key or its balance is what's wrong: that's the provider's, whatever the job. Anything else
        // sets the route aside for a minute. Either way the next one's asked.
        if (e instanceof ProviderError && e.account) refusedOutright(r.provider);
        else coolDown(r.id, routingPolicy().cooldownMs, "failed a small job");
      }
    }
    if (failed) throw failed;
    return askOn(SMALL_MODEL, system, prompt, maxTokens, o.signal); // nothing could be chosen: the default, as if Auto were off
  }
  return askOn(smallModelFor(o.project)!, system, prompt, maxTokens, o.signal);
}
