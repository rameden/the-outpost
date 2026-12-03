// Who reviews a change: a model from another provider than its author's when one can take it,
// and the reviewer's own model otherwise. Nothing here calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { routeId, type CandidateSnapshot, type Route } from "./routing.service.ts";
import { chooseReviewer, providerOfModel, type ReviewerInput } from "./crossreview.service.ts";
import { enterSandbox } from "../../../tests/helpers/sandbox.ts";

enterSandbox("crossreview");
const { logReviewer, reviewerLog, routingLog } = await import("./autoroute.service.ts");

const claude = (model: string, tier: Route["tier"], effort?: Route["effort"]): Route => ({
  id: routeId(model, effort), model, provider: "anthropic", effort, tier, price: { input: 3, output: 15 },
  caps: { images: true, tools: true, serverTools: true, contextTokens: 200_000, maxOutput: 32_000 },
});
const open = (model: string, tier: Route["tier"] = "open-strong", caps: Partial<Route["caps"]> = {}): Route => ({
  id: routeId(model), model, provider: model.split(":")[0], tier, price: null,
  caps: { images: false, tools: true, serverTools: false, contextTokens: 128_000, maxOutput: 8_192, ...caps },
});
const SONNET = claude("claude-sonnet-5-5", "sonnet", "medium"), OPUS = claude("claude-opus-5-5", "opus", "high");
const GPT = open("openai:gpt-6"), DEEP = open("deepseek:deepseek-v4-pro"), SMALL = open("groq:llama-fast-8b", "open-fast");
const snap = (routes: Route[], o: Partial<CandidateSnapshot> = {}): CandidateSnapshot => ({
  routes, now: 1_000_000, health: {}, credentials: { anthropic: true, openai: true, deepseek: true, groq: true },
  workspace: { confidential: false, approvedProviders: [] }, ...o,
});
const ask = (routes: Route[], o: Partial<ReviewerInput> = {}, s: Partial<CandidateSnapshot> = {}) =>
  chooseReviewer({ on: true, own: "claude-sonnet-5-5", ownTier: "sonnet", authors: ["claude-sonnet-5-5"], snapshot: snap(routes, s), ...o });

test("a model's provider is read from its id", () => {
  assert.equal(providerOfModel("claude-opus-5-5"), "anthropic");
  assert.equal(providerOfModel("openai:gpt-6"), "openai");
});

test("a change Claude wrote is reviewed by another provider's model when one is connected", () => {
  const c = ask([SONNET, OPUS, GPT]);
  assert.equal(c.kind, "other");
  assert.deepEqual(c.kind === "other" && [c.model, c.provider, c.route], ["openai:gpt-6", "openai", "openai:gpt-6@default"]);
  assert.match(c.reason, /anthropic wrote the change/);
});

test("it works the other way round: another provider's change goes to Claude, at its strongest route", () => {
  const c = ask([SONNET, OPUS, GPT], { own: "openai:gpt-6", ownTier: "open-strong", authors: ["openai:gpt-6"] });
  assert.deepEqual(c.kind === "other" && [c.model, c.effort], ["claude-opus-5-5", "high"]);
});

test("the same inputs always give the same choice, and between equals the first listed wins", () => {
  const a = ask([SONNET, GPT, DEEP]), b = ask([SONNET, GPT, DEEP]);
  assert.deepEqual(a, b);
  assert.equal(a.kind === "other" && a.model, "openai:gpt-6");
});

test("off, the reviewer stays as it is", () => {
  const c = ask([SONNET, GPT], { on: false });
  assert.deepEqual([c.kind, c.reason], ["kept", "reviewing with a different provider is off"]);
});

test("a reviewer already from another provider than the author's is left alone", () => {
  const c = ask([SONNET, GPT], { own: "openai:gpt-6", ownTier: "open-strong" });
  assert.equal(c.kind, "kept");
  assert.match(c.reason, /already from a different provider/);
});

test("with nobody on record as the author there is nothing to differ from", () => {
  assert.match(ask([SONNET, GPT], { authors: [] }).reason, /no model is on record/);
  assert.match(ask([SONNET, GPT], { authors: ["auto:balanced"] }).reason, /no model is on record/);
});

test("with one provider set up, or the other not connected, it falls back to the reviewer's own model", () => {
  assert.deepEqual([ask([SONNET, OPUS]).kind, ask([SONNET, OPUS]).reason], ["kept", "only anthropic is set up here"]);
  const c = ask([SONNET, GPT], {}, { credentials: { anthropic: true, openai: false } });
  assert.deepEqual([c.kind, c.reason], ["kept", "only anthropic is connected"]);
  assert.deepEqual(c.exclusions, [{ routeId: "openai:gpt-6@default", reason: "not connected" }]);
});

test("a provider that is cooling down or rate-limited is skipped, and the reason says so", () => {
  const cooling = { "provider:openai": { cooldownUntil: 1_000_000 + 90_000, reason: "rate limited" } };
  const none = ask([SONNET, GPT], {}, { health: cooling });
  assert.equal(none.kind, "kept");
  assert.match(none.reason, /no other provider can take the review now \(openai:gpt-6: cooling down for 90s\)/);
  // ...and the next provider along takes it when there is one.
  const next = ask([SONNET, GPT, DEEP], {}, { health: cooling });
  assert.equal(next.kind === "other" && next.model, "deepseek:deepseek-v4-pro");
  assert.deepEqual(next.exclusions.map((x) => x.routeId), ["openai:gpt-6@default"]);
  // Once the cooldown is over it's eligible again.
  assert.equal(ask([SONNET, GPT], {}, { health: cooling, now: 1_000_000 + 91_000 }).kind, "other");
});

test("a confidential project only goes to a provider approved for it, and your model policy is kept", () => {
  assert.equal(ask([SONNET, GPT], {}, { workspace: { confidential: true, approvedProviders: [] } }).kind, "kept");
  assert.equal(ask([SONNET, GPT], {}, { workspace: { confidential: true, approvedProviders: ["openai"] } }).kind, "other");
  assert.equal(ask([SONNET, GPT], {}, { workspace: { confidential: false, approvedProviders: [], exclude: ["openai:"] } }).kind, "kept");
});

test("a model that can't call tools can't review, and a small model isn't sent to review a larger one's work", () => {
  assert.match(ask([SONNET, open("openai:gpt-6.1-terra", "open-strong", { tools: false })]).reason, /can't call tools/);
  const c = ask([SONNET, SMALL]);
  assert.equal(c.kind, "kept");
  assert.match(c.reason, /a smaller model than a review should get/);
  // A reviewer that is itself a small model may be swapped for another small one.
  assert.equal(ask([SMALL, open("gemini:flash-lite", "open-fast")], { own: "groq:llama-fast-8b", ownTier: "open-fast", authors: ["groq:llama-fast-8b"] }, { credentials: { groq: true, gemini: true } }).kind, "other");
});

test("a reviewer on Auto is given a model from another provider than the author's", () => {
  const c = ask([SONNET, GPT], { own: "auto:balanced", ownTier: null });
  assert.equal(c.kind === "other" && c.model, "openai:gpt-6");
});

test("several authors: the reviewer comes from a provider none of them used", () => {
  const c = ask([SONNET, GPT, DEEP], { authors: ["claude-sonnet-5-5", "openai:gpt-6"] });
  assert.equal(c.kind === "other" && c.model, "deepseek:deepseek-v4-pro");
  assert.match(ask([SONNET, GPT], { authors: ["claude-sonnet-5-5", "openai:gpt-6"] }).reason, /only anthropic and openai is set up here/);
});

test("the choice is written to the routing log, apart from Auto's decisions and outcomes", () => {
  const ctx = { task: "thread-1:warden", run: "quest-1", agent: "warden", authors: ["claude-sonnet-5-5"], own: "claude-sonnet-5-5" };
  logReviewer(ask([SONNET, GPT]), ctx);
  logReviewer(ask([SONNET]), { ...ctx, run: "quest-2" });
  const [picked, kept] = reviewerLog();
  assert.deepEqual([picked.kind, picked.selected, picked.kept, picked.own, picked.authors], ["review", "openai:gpt-6@default", undefined, "claude-sonnet-5-5", ["claude-sonnet-5-5"]]);
  assert.deepEqual([kept.selected, kept.kept, kept.run], [undefined, "only anthropic is set up here", "quest-2"]);
  assert.deepEqual(routingLog(), []);
});
