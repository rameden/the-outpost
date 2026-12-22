// What the camp knows about each runner (acp.provider.ts runs them): whether you've switched it
// on, how it's connected (its own sign-in, or a key the camp holds), whether its CLI is there and
// ready, and the models it adds to the pickers. Settings → Models shows this; Auto reads it to
// know whether a runner can be picked right now, and says why when it can't.
import { priceLabel, rateOf } from "../services/run/costs.service.js";
import { runnerSettings } from "../services/outposts/settings.service.js";
import { DEFAULT_RUNNER_MODEL, RUNNERS, heldBackFor, runnerHidden, shownRunners, reportsInFull, lastSelfTest, probeRunner, runnerModel, selfTest, type RunnerConnect, type RunnerId, type RunnerProbe } from "./acp.provider.js";
import { anthropicKey, providerKey, providerModels } from "./providers.provider.js";
import { logQuest } from "../stores/questlog.store.js";
import type { ModelInfo } from "./models.provider.js";

const KEY_NAMES: Record<Exclude<RunnerConnect, "signin">, string> = { openai: "OpenAI", anthropic: "Anthropic" };
const keyFor = (kind: RunnerConnect): string | undefined => (kind === "openai" ? providerKey("openai") : kind === "anthropic" ? anthropicKey() : undefined);
export function runnerConnect(id: RunnerId): RunnerConnect {
  const c = runnerSettings(id).connect;
  return c !== "signin" && RUNNERS[id].key?.kinds.includes(c as any) ? (c as RunnerConnect) : "signin";
}

// ---------- For Settings → Models ----------
// heldBack: what a check found on this way of connecting that keeps the runner from being run on
// it (heldBackFor), whichever way is chosen now: a hold on the other way is still there.
export type RunnerWay = { id: RunnerConnect; label: string; available: boolean; note: string; heldBack?: string };
export type RunnerState = {
  id: RunnerId; name: string; on: boolean; connect: RunnerConnect; ways: RunnerWay[];
  checked: boolean;                   // false: switched off, so its CLI hasn't been looked for
  installed?: boolean; version?: string; ready: boolean; signedIn?: boolean;
  problem?: string; hint?: string;    // why it can't be used, and what to do about it (in the CLI itself)
  models: { id: string; name: string; auto: boolean }[];
  held: string;                       // how it's kept to the camp's approvals, in a sentence
  // What the last "Check again" found when it tried the arrangement with one harmless tool
  // (selfTest in acp.provider.ts). unsafe: a tool of its own was within reach, so it isn't offered
  // or run until a check passes. Not ok and not unsafe: it wasn't confirmed (the model skipped the
  // test tool, it ran out of time, it couldn't be tried), which changes nothing about what runs.
  selfTest?: { ran: boolean; ok: boolean; unsafe: boolean; text: string };
  // How its own tools are told from the camp's on the way it connects now, in a sentence, and
  // whether that is by what the last passing check found its reports to carry (reportsInFull).
  inFull?: boolean; toldApart?: string;
};
const HELD = "Its own shell and file tools are switched off when it starts, and it works with this outpost's tools instead, so approvals, the sandbox and undo apply as they do for Claude. If it ever uses a tool of its own, the run is ended. “Check again” tries this with one harmless tool.";
export async function runnerState(id: RunnerId, force = false): Promise<RunnerState> {
  const cfg = RUNNERS[id], set = runnerSettings(id), connect = runnerConnect(id);
  const ways: RunnerWay[] = [
    { id: "signin", label: `Your ${cfg.name} sign-in`, available: true, note: `Uses your ${cfg.name} subscription: no dollar cost here. You sign in in the CLI itself; this outpost never sees that account's credentials.` },
    ...(cfg.key?.kinds ?? []).map((kind): RunnerWay => ({ id: kind, label: `Your ${KEY_NAMES[kind]} key`, available: !!keyFor(kind),
      note: keyFor(kind) ? `Runs ${cfg.name}'s agent on the ${KEY_NAMES[kind]} key connected above, handed to that one process and nowhere else. Metered at the key's API prices, and counted against budgets.` : `Connect an ${KEY_NAMES[kind]} key above to use this.` })),
  ];
  for (const way of ways) { const found = heldBackFor(id, way.id); if (found !== undefined) way.heldBack = found; }
  const base = { id, name: cfg.name, on: set.on, connect, ways, held: HELD };
  if (!set.on && !force) return { ...base, checked: false, ready: false, models: [] };
  if (connect !== "signin" && !keyFor(connect)) return { ...base, checked: true, ready: false, problem: `No ${KEY_NAMES[connect]} key is connected.`, hint: `Connect one above, or switch to your ${cfg.name} sign-in.`, models: [] };
  const p = await probeRunner(id, connect, force);
  const models = p.ok ? await modelsOf(id, connect, p) : [];
  // Asked to check a runner that's on: the arrangement is tried, not only looked at (a model
  // request or two, so never for one that's switched off). Otherwise, what the last try found.
  const started = new Date();
  const test = force && set.on ? await selfTest(id, connect, !p.ok ? { skip: p.problem ?? `the ${cfg.name} CLI isn't ready.` } : trialOn(connect, models)) : lastSelfTest(id, connect);
  // What trying it used goes in the log as a run's use does: on a key it is money spent.
  if (force && set.on && test?.spent) {
    logQuest("job", cfg.name, `Check of ${cfg.name}'s tools (Settings → Models → Check again)`, started,
      { text: test.text, status: test.spent.status, turns: test.spent.turns, usage: test.spent.usage, model: test.spent.model, runtime: test.spent.metered ? "api" : id, costUsd: test.spent.costUsd, guessedUsd: test.spent.guessedUsd }, "runner check");
  }
  // One rule, and one place it is kept (heldBackFor, reportsInFull), for the pickers here and for a
  // run (runAcp): it isn't offered or run until a check has passed on this way of connecting, and
  // it is held back once a check has found a tool of its own within reach, until a check passes.
  // A check that didn't confirm anything is said, and lets nothing in or back.
  const found = heldBackFor(id, connect), inFull = reportsInFull(id, connect);
  const held = p.ok && found !== undefined, untried = p.ok && !held && inFull === undefined;
  return { ...base, checked: true, installed: p.installed, version: p.version, ready: p.ok && !held && !untried, signedIn: p.signedIn,
    problem: held ? found : untried ? "It hasn't passed a check on this way of connecting yet." : p.problem,
    hint: held ? "It isn't run until a check passes: update the CLI, then check again." : untried ? "It isn't run until one does: “Check again” tries it with one harmless tool." : p.hint,
    models: held || untried ? [] : models.map((m) => ({ id: m.id, name: m.name, auto: set.auto.includes(m.id) })),
    ...(test ? { selfTest: { ran: test.ran, ok: test.ok, unsafe: test.unsafe, text: test.text } } : {}),
    ...(inFull !== undefined && p.ok && !held ? { inFull, toldApart: inFull
      ? "When it was last checked, it reported each of this outpost's tools by name and with its input, and it is held to that: a run is ended on a tool call reported any other way, on a call this outpost answered that it never reports, and on one it leaves unfinished."
      : "When it was last checked, its reports of this outpost's tools didn't carry both the tool's name and its input, so its own tools are told from this outpost's by inference only: one reported the way this outpost's tools are can pass unseen." } : {}) };
}
// What the check is tried on. On a key it costs a request or two, so: the cheapest model with a listed price.
function trialOn(connect: RunnerConnect, models: ModelInfo[]): { key?: string; model?: string; pricedAs?: string } | { skip: string } {
  if (connect === "signin") return {};
  const rest = models.flatMap((m) => { const r = runnerModel(m.id)?.rest; return r && rateOf(r) ? [r] : []; }).sort((a, b) => rateOf(a)!.input - rateOf(b)!.input)[0];
  if (!rest) return { skip: `none of your ${KEY_NAMES[connect]} key's models has a listed price to try it on.` };
  return { key: keyFor(connect), model: connect === "openai" ? rest.slice("openai:".length) : rest, pricedAs: rest };
}
export const runnersState = (force = false): Promise<RunnerState[]> => Promise.all(shownRunners().map((id) => runnerState(id, force)));

// ---------- Its models ----------
// On its own sign-in: what its session offers, or the CLI's own default when it names none. On a
// key: that provider's models, under the camp's own ids for them, so their prices are known.
let claudeList: ModelInfo[] = [];
async function modelsOf(id: RunnerId, connect: RunnerConnect, p: RunnerProbe): Promise<ModelInfo[]> {
  const cfg = RUNNERS[id], provider = `${cfg.name} (CLI)`;
  const auto = new Set(runnerSettings(id).auto);
  const mk = (rest: string, name: string, more: Partial<ModelInfo>): ModelInfo => ({ id: `${id}:${rest}`, name, efforts: [], provider, runner: id, ...(auto.has(`${id}:${rest}`) ? { auto: true } : {}), ...more });
  if (connect === "signin") {
    const list = p.models.length ? p.models : [{ id: DEFAULT_RUNNER_MODEL, name: `${cfg.name}'s default model` }];
    return list.map((m) => mk(m.id, m.name, { subscription: true, price: "subscription" }));
  }
  if (connect === "openai") return (await providerModels("openai").catch(() => [])).map((m) => mk(`openai:${m.id}`, `${m.name} (your OpenAI key)`, { price: priceLabel(`openai:${m.id}`) }));
  return claudeList.map((m) => mk(m.id, `${m.name} (your Anthropic key)`, { price: priceLabel(m.id) }));
}
// For the model pickers (models.provider.ts): nothing from a runner that's off or can't be used.
// What Auto needs to know is noted on the way (below): the model list is asked for before a route
// is chosen, so this is what checks.
export type RunnerForAuto = { id: RunnerId; ready: boolean; why?: string; connect: RunnerConnect; auto: string[] };
let forAuto: RunnerForAuto[] = [];
export async function runnerModels(claude: ModelInfo[]): Promise<ModelInfo[]> {
  claudeList = claude;
  const out: ModelInfo[] = [], auto: RunnerForAuto[] = [];
  for (const id of shownRunners()) {
    const set = runnerSettings(id);
    if (!set.on) continue;
    const s = await runnerState(id);
    if (set.auto.length) auto.push({ id, ready: s.ready, connect: s.connect, auto: set.auto, ...(s.ready ? {} : { why: [s.problem, s.hint].filter(Boolean).join(" ") || `${s.name} can't be used right now` }) });
    if (s.ready) out.push(...await modelsOf(id, s.connect, await probeRunner(id, s.connect)));
  }
  forAuto = auto;
  return out;
}

// ---------- For a run ----------
export type RunnerUse = { runner: RunnerId; name: string; connect: RunnerConnect; key?: string; model: string; pricedAs?: string; metered: boolean };
// How a "<runner>:<model>" is run right now. Throws, in plain words, when it can't be.
export function runnerUse(model: string): RunnerUse {
  const m = runnerModel(model);
  if (!m) throw new Error(`${model} isn't a runner's model.`);
  const cfg = RUNNERS[m.runner], connect = runnerConnect(m.runner);
  if (runnerHidden(m.runner)) throw new Error(`${model} runs through the ${cfg.name} CLI, which isn't available as a runner in this outpost yet. Pick another model.`);
  if (!runnerSettings(m.runner).on) throw new Error(`${model} runs through the ${cfg.name} CLI, which is switched off. Switch it on under Settings → Models, or pick another model.`);
  if (connect === "signin") {
    if (/^(openai:|claude-)/.test(m.rest) && rateOf(m.rest)) throw new Error(`${model} was picked while ${cfg.name} ran on an API key, and it's on its own sign-in now. Pick one of its models again.`);
    return { runner: m.runner, name: cfg.name, connect, model: m.rest, metered: false };
  }
  const mine = connect === "openai" ? m.rest.startsWith("openai:") : m.rest.startsWith("claude-");
  if (!mine) throw new Error(`${model} isn't a model of your ${KEY_NAMES[connect]} key, which is how ${cfg.name} is connected now. Pick one of its models again.`);
  return { runner: m.runner, name: cfg.name, connect, key: keyFor(connect), model: connect === "openai" ? m.rest.slice("openai:".length) : m.rest, pricedAs: m.rest, metered: true };
}

// ---------- For Auto ----------
// Whether each runner with models in Auto can be picked now, and if not, why (so the decision's
// record says so, instead of the runner just not being there). As the last model list found it.
export const runnersForAuto = (): RunnerForAuto[] => forAuto.filter((r) => runnerSettings(r.id).on);
export const forgetRunnersForTests = () => { forAuto = []; };
