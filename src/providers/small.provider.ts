import { legacyOnly } from "../services/chatgpt/scope.service.js";
// One short question to the smallest model, for the camp's own housekeeping (tidying a memory,
// working out what's worth keeping from a run, naming a conversation). It runs the way the crew does: through your
// Claude subscription, or on the API key. It has no tools and takes one turn.

import Anthropic from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { listModels } from "./models.provider.js";
import { coolDown, isSpentOut, leaveSpentOut, orRefused, refusedOutright, routingPolicy, snapshot, spentOut, takesAgain } from "../services/routing/autoroute.service.js";
import { NO_THINKING_ENV, runClaudeCode } from "./claude-code.provider.js";
import type { CliFailure, CliResult } from "./clirun.provider.js";
import { refusedByAnthropic } from "./anthropic.provider.js";
import { strictestWith, webAccessOf } from "../services/run/webaccess.service.js";
import { ProviderError, anthropicKey, maySend, otherModel, providerChat, providersState } from "./providers.provider.js";
import { isAutoChoice, routeId, selectRoute, type Route, type TaskProfile, type Tier } from "../services/routing/routing.service.js";
import { campRuntime, smallModel } from "../services/outposts/settings.service.js";
import { pausedUntil, pauseMessage } from "../stores/limits.store.js";
import { addUsage, costOf, usageFrom, type Usage } from "../services/run/costs.service.js";
import { currentLedger, noteUnpriced } from "../services/run/context.service.js";
import { logSmall } from "../stores/questlog.store.js";

export const SMALL_MODEL = "claude-haiku-5-5";
// How many models Auto tries for one small job before saying it couldn't be done.
const AUTO_TRIES = 3;

// How a small job's reply ended. Only "done" is an answer: "cut_off" is the start of one, and the
// rest are nothing to keep.
//  cut_off: the cap on the reply was reached, or the model's context window was full
//  refused: the model declined
//  stopped: it ended for any other reason, one newer than this code included
//  empty: it said nothing at all
export type SmallEnd = "done" | "cut_off" | "refused" | "stopped" | "empty";
// text: the answer, or for one that was cut off as much of it as there was. What came with any other
// ending isn't handed on, so a refusal's words can't be kept as if they were the answer.
export type SmallReply = { text: string; ended: SmallEnd; why?: string; model: string; usage: Usage; costUsd: number };

// A small job that got a reply it can't use. Whoever asked does what it does when no model answers.
export class SmallJobEnded extends Error {
  constructor(readonly reply: SmallReply) {
    super(reply.ended === "refused" ? "The small model declined this request."
      : reply.ended === "cut_off" ? "The small model's answer was cut off before it was finished."
      : reply.ended === "empty" ? "The small model answered with nothing."
      : `The small model stopped before it was finished${reply.why ? ` (${reply.why})` : ""}.`);
    this.name = "SmallJobEnded";
  }
}

// The reason a reply ended, in the Claude API's words (providerChat gives every other provider's in them too).
function ending(stop: string | null | undefined): SmallEnd {
  if (stop === "end_turn" || stop === "stop_sequence") return "done";
  if (stop === "max_tokens" || stop === "model_context_window_exceeded" || stop === "server_timeout") return "cut_off";
  return stop === "refusal" ? "refused" : "stopped";
}
function replyOf(model: string, ended: SmallEnd, why: string | null | undefined, said: string, usage: Usage, costUsd: number): SmallReply {
  const text = (ended === "done" || ended === "cut_off") && said.trim() ? said : "";
  const end = text || (ended !== "done" && ended !== "cut_off") ? ended : "empty"; // (a cap used up before a word was written leaves nothing either)
  return { text, ended: end, ...(end === "stopped" && why ? { why } : {}), model, usage, costUsd };
}
// The same, for a small job that makes its own calls (the morning brief's news, which searches the web):
// from the reason the API gave, and from how a run on your subscription ended.
export const replyFromApi = (model: string, stop: string | null | undefined, said: string, usage: Usage) => replyOf(model, ending(stop), stop, said, usage, costOf(model, usage));
export function replyFromPlan(model: string, r: CliResult): SmallReply {
  const ended = r.status === "done" || r.status === "refused" || r.status === "cut_off" ? r.status : "stopped";
  return replyOf(model, ended, r.status, r.said ?? r.text, r.usage, r.costUsd);
}

// ---------- Thinking ----------
// A small job's cap is tens or hundreds of tokens, and a model's thinking counts against it: left on,
// it can use the lot before a word is written. What each Claude model takes, from
// platform.claude.com/docs/en/build-with-claude/thinking and .../effort, read 12/22/2026:
//  off: thinking can be turned off (the 4.x models, Sonnet 5, Opus 5, Haiku 5.5).
//  between: Sonnet 5.5 can't be told not to think, only to think between tool calls alone; there are none here.
//  always: Fable, Mythos, Opus 5.5 and 5.6 and Sonnet 5.6 always think, and refuse a request that says
//    not to. They're asked for little effort, and given room for the thinking on top of the answer.
// A Claude model this doesn't know is taken to be one that always thinks: that request suits any
// model that takes an effort, and the one below is made when it doesn't.
type Thinks = "off" | "between" | "always";
export function thinksHow(model: string): Thinks {
  const id = model.replace(/\[1m\]$/i, "").replace(/-\d{8}$/, "");
  if (/^claude-sonnet-5-5$/.test(id)) return "between";
  return /^claude-(3-|(opus|sonnet|haiku)-4(-|$)|(opus|sonnet)-5$|haiku-5-5$)/.test(id) ? "off" : "always";
}
export const THINKING_ROOM = 4_000;
type Shape = Pick<MessageCreateParamsNonStreaming, "max_tokens" | "thinking" | "output_config">;
export function shapeFor(model: string, maxTokens: number): Shape {
  const how = thinksHow(model);
  if (how === "off") return { max_tokens: maxTokens, thinking: { type: "disabled" } };
  if (how === "between") return { max_tokens: maxTokens, thinking: { type: "between_tools" }, output_config: { effort: "low" } };
  return { max_tokens: maxTokens + THINKING_ROOM, output_config: { effort: "low" } };
}

// One request in that shape. A model that won't take the setting is asked once more without it, with room
// for whatever thinking it does. (A forced tool call it won't take is the caller's to put right.)
export const askShaped = <R>(model: string, maxTokens: number, send: (shape: Shape) => PromiseLike<R>): Promise<R> =>
  Promise.resolve(send(shapeFor(model, maxTokens))).catch((e: unknown) => {
    if (e instanceof Anthropic.APIError && e.status === 400 && /thinking|effort|output_config/i.test(e.message) && !/tool_choice/i.test(e.message)) return send({ max_tokens: maxTokens + THINKING_ROOM });
    throw e;
  });

async function askApi(model: string, system: string, prompt: string, maxTokens: number, signal?: AbortSignal): Promise<SmallReply> {
  const send = (shape: Shape) => new Anthropic({ apiKey: anthropicKey() }).messages.create({ model, system, messages: [{ role: "user", content: prompt }], ...shape }, signal ? { signal } : undefined);
  const r = await askShaped(model, maxTokens, send).catch((e: unknown) => { throw refusedByAnthropic(e) ?? e; });
  const usage = usageFrom(r.usage);
  return replyOf(model, ending(r.stop_reason), r.stop_reason, r.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""), usage, costOf(model, usage));
}

async function askPlan(model: string, system: string, prompt: string, signal: AbortSignal | undefined, spent: (s: Spent) => void): Promise<SmallReply> {
  // (Claude Code sets no cap of the job's on the reply; thinking off there saves its time and your plan.)
  const how = thinksHow(model);
  const r = await runClaudeCode({ model, system, task: prompt, tools: [], maxTurns: 1, messages: [], signal, onDelta: () => {}, onText: () => {}, onTool: () => {},
    ...(how === "off" ? { env: NO_THINKING_ENV } : { effort: "low" }) })
    .catch((e: CliFailure) => { if (e?.partial) spent({ model, usage: e.partial.usage, costUsd: e.partial.costUsd }); throw e; });
  if (signal?.aborted) { // a stopped run comes back as a result
    spent({ model, usage: r.usage, costUsd: r.costUsd });
    throw new Error("The small job was stopped.");
  }
  return replyFromPlan(model, r);
}

// One model, asked once: another provider's, or Claude through your subscription or the API key.
// signal: the request is ended when it fires (the job is no longer waited for), and the ask fails.
// spent: told what an ask that failed had used, where that's known.
async function askOn(model: string, system: string, prompt: string, maxTokens: number, signal: AbortSignal | undefined, spent: (s: Spent) => void): Promise<SmallReply> {
  const other = otherModel(model);
  if (!other) return campRuntime() === "claude-code" ? askPlan(model, system, prompt, signal, spent) : askApi(model, system, prompt, maxTokens, signal);
  const r = await providerChat({ ...other, system, messages: [{ role: "user", content: prompt }], maxTokens, quick: true, signal });
  const usage = usageFrom(r.usage);
  return replyOf(model, ending(r.stop_reason), r.stop_reason, r.content.filter((b) => b.type === "text").map((b) => b.text).join(""), usage, costOf(model, usage));
}

// Auto, for a small job (routing.service.ts): the cheapest model that's connected, allowed this project's
// text, not cooling down, and up to a short, simple job, with the next best after it. What a small
// job is doesn't need working out from its words: it's one short turn, nothing rides on it, and it
// has no tools. It sets no effort either, so each model is one route; and it's never worth a large
// model, so the choice is among the smallest Claude model and other providers' models (which also
// keeps "what if it needs a second go" priced at a small model, not the largest).
// All that can take it are listed, best first: askSmallFully picks its few tries from them. Empty:
// nothing can right now.
const SMALL_TIERS = new Set<Tier>(["haiku", "open-strong", "open-fast", "open-unknown"]);
export async function smallRoutes(system: string, prompt: string, maxTokens: number, project?: string): Promise<Route[]> {
  const web = webAccessOf(project);
  const snap = leaveSpentOut(snapshot((await listModels()).models, { confidential: web === "careful" || web === "off", noRunners: true }));
  const seen = new Set<string>();
  snap.routes = snap.routes.filter((r) => SMALL_TIERS.has(r.tier) && !seen.has(r.model) && !!seen.add(r.model)).map((r) => ({ ...r, id: routeId(r.model), effort: undefined }));
  const profile: TaskProfile = {
    family: "chat", scope: "symbol", consequence: "cosmetic", difficulty: 0.1, followUp: false, signals: ["small job"],
    needs: { images: false, tools: false, serverTools: false, structured: false, requestTokens: Math.ceil((system.length + prompt.length) / 3) + maxTokens },
  };
  const d = orRefused(snap, () => selectRoute(profile, { trigger: "new_task", historyTokens: 0, repeatedFailures: 0 }, snap, { ...routingPolicy(), maxFallbacks: Infinity }, "economy"));
  return d.kind === "selected" ? [d.primary, ...d.fallbacks] : [];
}

// The model a small job for this project goes to, as Settings → Models has it. Under Auto there's none
// to name: it goes to whichever can take it.
export function smallModelFor(project?: string): string | undefined {
  const chosen = smallModel();
  if (isAutoChoice(chosen)) return undefined;
  const other = otherModel(chosen ?? undefined);
  return other && !maySend(other.provider, webAccessOf(project)) ? SMALL_MODEL : chosen ?? SMALL_MODEL;
}
// Until when your plan holds small jobs back (null: they can go): a limit on the whole plan, or a
// weekly one on the model they go to. For what does its small jobs unasked, and can wait.
export const smallHeldUntil = (project?: string, now = Date.now()) => pausedUntil(now, smallModelFor(project));

const providerOf = (model: string): string => otherModel(model)?.provider ?? "anthropic";

// Why a model can't be asked right now, if it can't: a limit on your plan that covers it. Looked at as
// each model is about to be asked, not only when Auto lists its routes: the limit may have come in
// since, with the last one's answer as like as not.
function planHolds(model: string): Error | null {
  if (otherModel(model) || campRuntime() !== "claude-code") return null;
  const until = pausedUntil(Date.now(), model);
  return until ? new Error(pauseMessage(until, model)) : null;
}

// Everywhere a small job for this project could go has said its money's gone, in the last hours: what's
// asked for unasked, and can wait, does. (The model you picked, or under Auto any that's connected.)
export function smallOutOfMoney(project?: string): boolean {
  const model = smallModelFor(project);
  if (model) return isSpentOut(providerOf(model));
  const web = webAccessOf(project);
  const could: string[] = providersState().filter((p) => p.connected && maySend(p.id, web)).map((p) => p.id);
  if (campRuntime() === "claude-code" ? !planHolds(SMALL_MODEL) : !!anthropicKey()) could.push("anthropic");
  return could.length > 0 && could.every(isSpentOut);
}

// What a small job used, for whoever keeps count of it.
export type Spent = Pick<SmallReply, "model" | "usage" | "costUsd">;
export type SmallJob = {
  // The project the text comes from, if any. A project you've marked confidential (web: careful, or
  // off) isn't sent to another provider unless you've approved that provider for it: otherwise its
  // small jobs stay on Claude whatever you chose.
  project?: string;
  // Its text also holds notes kept across projects (a crew member's memory, the note about you): it goes
  // where the strictest project's text may. `project` is still the one it's counted under.
  shared?: boolean;
  // Whoever asked has stopped waiting (Stop, while a run's transcript was being summarised): the
  // request is ended and the ask fails. A job stopped that way says nothing about the model it was on.
  signal?: AbortSignal;
  // What the job is, in a few words: its line in the log says it.
  what?: string;
  // The run it's for, when it's asked from outside that run (a name for a conversation, once it's going).
  run?: string;
  // Whoever asked keeps its own record of what this cost, and the log gets no line of it.
  onSpent?: (s: Spent) => void;
};

// For whoever keeps its own record: what the asks of one job came to (Auto may try a second model
// when the first fails part way), on the model that was asked last. Nothing at all: nothing was used.
export function spentTally(): { add: (s: Spent) => void; total: () => Spent | null } {
  const all: Spent[] = [];
  return {
    add: (s) => { all.push(s); },
    total: () => all.length ? all.reduce((a, b) => ({ model: b.model, costUsd: a.costUsd + b.costUsd, usage: addUsage(a.usage, b.usage) })) : null,
  };
}

// What a small job used is counted like any other call: against the budget of the run it was asked in,
// and on the log, under that run and its project. One asked outside any run is on the log under
// nobody, and still counts in the day's total. (A reply that can't be used has been paid for too.)
export function countSmall(s: Spent, o: SmallJob, started: Date, ended: SmallEnd | "error") {
  const ledger = currentLedger();
  const onPlan = campRuntime() === "claude-code" && !otherModel(s.model); // (its cost is Claude Code's own figure, whether or not a price is known here)
  if (ledger) { ledger.spent += s.costUsd; if (!onPlan) noteUnpriced(s.model, ledger); }
  if (o.onSpent) return o.onSpent(s);
  try { logSmall(o.what ?? "A small job", started, { ...s, ended, ...(onPlan ? { runtime: "claude-code" as const } : {}) }, o.project, o.run); }
  catch (e) { console.warn(`A small job's cost couldn't be put on the log: ${(e as Error).message}`); } // its answer is still good
}

// The reply, however it ended. For most jobs askSmall, below, is the one to use.
export async function askSmallFully(system: string, prompt: string, maxTokens = 1500, o: SmallJob = {}): Promise<SmallReply> {
  legacyOnly();
  const on = async (model: string) => {
    const held = planHolds(model);
    if (held) throw held;
    const started = new Date();
    const r = await askOn(model, system, prompt, maxTokens, o.signal, (s) => countSmall(s, o, started, "error"))
      .catch((e) => { if (e instanceof ProviderError && e.spent) spentOut(providerOf(model)); throw e; });
    takesAgain(providerOf(model), model); // it answered: nothing's held against it
    countSmall(r, o, started, r.ended);
    return r;
  };
  // You can point these at another model (Settings → Models): a free one from a provider you've connected, say, or Auto.
  const chosen = smallModel();
  const from = o.shared ? strictestWith(o.project) : o.project;
  if (isAutoChoice(chosen)) {
    let left = await smallRoutes(system, prompt, maxTokens, from).catch((): Route[] => []);
    let failed: unknown, none: SmallReply | undefined;
    const asked = new Set<string>(); // providers
    for (let tries = 0; tries < AUTO_TRIES;) {
      // The best of what's left, except that the last try goes to another provider when the ones before
      // it all went to one: a provider's cheap models can fill the top of the list, and its trouble
      // mustn't be the job's.
      const other = tries === AUTO_TRIES - 1 && asked.size === 1 ? left.find((x) => !asked.has(x.provider) && !planHolds(x.model)) : undefined;
      const r = other ?? left[0];
      if (!r) break;
      left = left.filter((x) => x !== r);
      const held = planHolds(r.model);
      if (held) { failed ??= held; continue; } // (it wasn't asked, so it's no try, and it isn't set aside: the plan's limit does that)
      tries++;
      asked.add(r.provider);
      try {
        const reply = await on(r.model);
        // Declined, or nothing said: the next one's asked, once. (That says nothing against the route, so
        // it isn't set aside.) Two of those in a row is the answer, and whoever asked falls back.
        // One cut off has text to use, and another model would be held to the same cap.
        if ((reply.ended !== "refused" && reply.ended !== "empty") || none) return reply;
        none = reply;
      }
      catch (e) {
        if (o.signal?.aborted) throw e; // stopped, not failed: the route isn't set aside, and no other is asked
        failed = e;
        // Its key or its balance is what's wrong: that's the provider's, whatever the job, so none of its
        // others are asked. Anything else sets the route aside for a minute. Either way the next one's asked.
        if (e instanceof ProviderError && e.account) { refusedOutright(r.provider); left = left.filter((x) => x.provider !== r.provider); }
        else coolDown(r.id, routingPolicy().cooldownMs, "failed a small job");
      }
    }
    if (none) return none;
    if (failed) throw failed;
    return on(SMALL_MODEL); // nothing could be chosen: the default, as if Auto were off
  }
  return on(smallModelFor(from)!);
}

// The answer alone. One that didn't finish isn't an answer, so the ask fails with SmallJobEnded and
// whoever asked falls back on what it does with no model at all.
// ifCut: for a job where the start of an answer is still worth having (a summary): said after it, so
// whoever reads it knows there was more.
export async function askSmall(system: string, prompt: string, maxTokens = 1500, o: SmallJob & { ifCut?: string } = {}): Promise<string> {
  return answerIn(await askSmallFully(system, prompt, maxTokens, o), o.ifCut);
}
export function answerIn(r: SmallReply, ifCut?: string): string {
  if (r.ended === "done") return r.text;
  if (r.ended === "cut_off" && ifCut) return `${r.text.trimEnd()}${ifCut}`;
  throw new SmallJobEnded(r);
}
