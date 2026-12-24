// Who reviews a change: a model from another maker than its author's, on a provider you've
// approved for it, when one can take it; and the reviewer's own model otherwise. Nothing here calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { POLICY, priorSuccess, routeId, type CandidateSnapshot, type Route } from "./routing.service.ts";
import { chooseReviewer, makerOfModel, NOT_APPROVED, providerOfModel, REVIEW_MARGIN, REVIEW_PROFILE, reviewFloor, type ReviewerInput } from "./crossreview.service.ts";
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
const ALL = ["openai", "deepseek", "groq", "gemini", "openrouter", "copilot"];
const ask = (routes: Route[], o: Partial<ReviewerInput> = {}, s: Partial<CandidateSnapshot> = {}) =>
  chooseReviewer({ on: true, approved: ALL, own: "claude-sonnet-5-5", ownTier: "sonnet", authors: ["claude-sonnet-5-5"], snapshot: snap(routes, s), ...o });
const priced = (r: Route, input: number, output: number): Route => ({ ...r, price: { input, output } });

test("a model's provider is read from its id, and its maker from the model underneath", () => {
  assert.equal(providerOfModel("claude-opus-5-5"), "anthropic");
  assert.equal(providerOfModel("openai:gpt-6"), "openai");
  assert.equal(providerOfModel("copilot:claude-sonnet-5-5"), "copilot");
  for (const [model, maker] of [
    ["claude-opus-5-5", "anthropic"], ["openai:gpt-6", "openai"], ["openai:o3", "openai"],
    ["copilot:claude-sonnet-5-5", "anthropic"], ["copilot:openai:gpt-6", "openai"],
    ["openrouter:anthropic/claude-opus-5-5", "anthropic"], ["openrouter:meta-llama/llama-4-maverick:free", "meta"], ["groq:llama-fast-8b", "meta"],
    ["gemini:gemini-3-pro", "google"], ["deepseek:deepseek-v4-pro", "deepseek"], ["openrouter:somelab/thing-1", "somelab"], ["gemini:flash-lite", "gemini"],
  ]) assert.equal(makerOfModel(model), maker, model);
});

test("a change Claude wrote is reviewed by another provider's model when one is connected", () => {
  const c = ask([SONNET, OPUS, GPT]);
  assert.equal(c.kind, "other");
  assert.deepEqual(c.kind === "other" && [c.model, c.provider, c.route], ["openai:gpt-6", "openai", "openai:gpt-6@default"]);
  assert.match(c.reason, /anthropic wrote the change/);
});

test("it works the other way round: another provider's change goes to Claude, which needs no approval", () => {
  const c = ask([SONNET, OPUS, GPT], { own: "openai:gpt-6", ownTier: "open-strong", authors: ["openai:gpt-6"], approved: [] });
  // Both are strong enough; at the same price per token, Sonnet at its usual effort costs less than Opus at high.
  assert.deepEqual(c.kind === "other" && [c.model, c.effort], ["claude-sonnet-5-5", "medium"]);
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
  assert.match(c.reason, /already from a different maker/);
});

test("with nobody on record as the author there is nothing to differ from", () => {
  assert.match(ask([SONNET, GPT], { authors: [] }).reason, /no model is on record/);
  assert.match(ask([SONNET, GPT], { authors: ["auto:balanced"] }).reason, /no model is on record/);
});

test("with one provider set up, or the other not connected, it falls back to the reviewer's own model", () => {
  assert.deepEqual([ask([SONNET, OPUS]).kind, ask([SONNET, OPUS]).reason], ["kept", "only anthropic models are set up here"]);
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
  assert.match(c.reason, /a weaker model than the reviewer it would stand in for/);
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
  assert.match(ask([SONNET, GPT], { authors: ["claude-sonnet-5-5", "openai:gpt-6"] }).reason, /only anthropic and openai models are set up here/);
});

test("the choice is written to the routing log, apart from Auto's decisions and outcomes", () => {
  const ctx = { task: "thread-1:warden", run: "quest-1", agent: "warden", authors: ["claude-sonnet-5-5"], own: "claude-sonnet-5-5" };
  logReviewer(ask([SONNET, GPT]), ctx);
  logReviewer(ask([SONNET]), { ...ctx, run: "quest-2" });
  const [picked, kept] = reviewerLog();
  assert.deepEqual([picked.kind, picked.selected, picked.kept, picked.own, picked.authors], ["review", "openai:gpt-6@default", undefined, "claude-sonnet-5-5", ["claude-sonnet-5-5"]]);
  assert.deepEqual([kept.selected, kept.kept, kept.run], [undefined, "only anthropic models are set up here", "quest-2"]);
  assert.deepEqual(routingLog(), []);
});

test("a provider nobody approved to review changes is sent nothing, however able", () => {
  const none = ask([SONNET, GPT, DEEP], { approved: [] });
  assert.equal(none.kind, "kept");
  assert.match(none.reason, /openai:gpt-6: not approved under Settings → Models/);
  assert.deepEqual(none.exclusions.map((x) => x.reason), [NOT_APPROVED, NOT_APPROVED]);
  // Approving one is approving that one only.
  const one = ask([SONNET, GPT, DEEP], { approved: ["deepseek"] });
  assert.equal(one.kind === "other" && one.model, "deepseek:deepseek-v4-pro");
  assert.deepEqual(one.exclusions, [{ routeId: "openai:gpt-6@default", reason: NOT_APPROVED }]);
  // Approved but not connected is still not connected: that is what's said.
  assert.equal(ask([SONNET, GPT], { approved: ["openai"] }, { credentials: { anthropic: true, openai: false } }).reason, "only anthropic is connected");
});

test("the same maker reached another way is the same family: Copilot's Claude doesn't review Claude's change", () => {
  const COPILOT_CLAUDE: Route = { ...claude("copilot:claude-sonnet-5-5", "sonnet"), id: routeId("copilot:claude-sonnet-5-5"), provider: "copilot", runner: "copilot", subscription: true, price: { input: 0, output: 0 } };
  const COPILOT_GPT: Route = { ...COPILOT_CLAUDE, id: routeId("copilot:openai:gpt-6"), model: "copilot:openai:gpt-6", tier: "open-strong" };
  const s = { credentials: { anthropic: true, openai: true, copilot: true } };
  assert.equal(ask([SONNET, COPILOT_CLAUDE], {}, s).reason, "only anthropic models are set up here");
  const c = ask([SONNET, COPILOT_CLAUDE, COPILOT_GPT, GPT], {}, s);
  assert.deepEqual(c.kind === "other" && [c.model, c.provider], ["copilot:openai:gpt-6", "copilot"], "OpenAI's model through Copilot, on its subscription: the cheapest");
  assert.match(c.reason, /so copilot's openai model reviews it/);
  // And a change Copilot's Claude wrote isn't reviewed by Claude either.
  const byCopilot = ask([SONNET, OPUS, GPT], { authors: ["copilot:claude-sonnet-5-5"] });
  assert.equal(byCopilot.kind === "other" && byCopilot.model, "openai:gpt-6");
});

test("the floor is the reviewer's own strength less about a tier: a strong open model can stand in for a Sonnet, not an Opus", () => {
  assert.equal(ask([SONNET, GPT], { ownEffort: "high" }).kind, "other");
  const opus = ask([OPUS, GPT], { own: "claude-opus-5-5", ownTier: "opus", ownEffort: "high", authors: ["claude-opus-5-5"] });
  assert.equal(opus.kind, "kept");
  assert.deepEqual(opus.exclusions, [{ routeId: "openai:gpt-6@default", reason: "a weaker model than the reviewer it would stand in for" }]);
  // On Auto, whose model isn't known yet, the floor is one of a provider's larger models.
  assert.equal(ask([SONNET, SMALL], { own: "auto:balanced", ownTier: null }).kind, "kept");
});

test("of those strong enough, the cheapest takes the review, and none over what's left of the budget", () => {
  const DEAR = priced(open("openai:gpt-6"), 10, 40), CHEAP = priced(open("deepseek:deepseek-v4-pro"), 0.5, 2);
  const c = ask([SONNET, DEAR, CHEAP]);
  assert.equal(c.kind === "other" && c.model, "deepseek:deepseek-v4-pro");
  // A known price comes before one that's only assumed.
  const known = ask([SONNET, DEEP, DEAR]);
  assert.equal(known.kind === "other" && known.model, "openai:gpt-6");
  // With a cent left, neither can take it, and the reason says so.
  const broke = ask([SONNET, DEAR, CHEAP], {}, { budgetLeftUsd: 0.01 });
  assert.equal(broke.kind, "kept");
  assert.match(broke.reason, /expected to cost more than the \$0\.01 left in the budget/);
  // With a quarter left, the dear one (over a dollar a review at $10/$40 per million) is out, and that's on record.
  const some = ask([SONNET, DEAR, CHEAP], {}, { budgetLeftUsd: 0.25 });
  assert.equal(some.kind === "other" && some.model, "deepseek:deepseek-v4-pro");
  assert.deepEqual(some.exclusions, [{ routeId: "openai:gpt-6@default", reason: "expected to cost more than the $0.25 left in the budget" }]);
  // One whose price isn't known costs the run nothing, so it fits whatever is left.
  const UNPRICED = open("groq:big-model");
  assert.equal(ask([SONNET, UNPRICED], {}, { budgetLeftUsd: 0.000001 }).kind, "other");
  // DeepSeek's is charged at its listed price, whether or not the route carries it.
  assert.equal(ask([SONNET, DEEP]).kind, "other");
  assert.equal(ask([SONNET, DEEP], {}, { budgetLeftUsd: 0.000001 }).kind, "kept");
  // So is a new OpenAI model through a runner on a key: at the dearest of its family, though its id starts with the runner's name.
  const BEHIND: Route = { ...open("copilot:openai:gpt-9-unlisted"), runner: "copilot" }, on = { credentials: { anthropic: true, copilot: true } };
  assert.equal(ask([SONNET, BEHIND], {}, on).kind, "other");
  assert.equal(ask([SONNET, BEHIND], {}, { ...on, budgetLeftUsd: 0.01 }).kind, "kept");
});

test("a strong open model's review isn't handed to a small fast one for being cheaper: the floor is never lower than it was", () => {
  const FAST = priced(open("groq:llama-fast-8b", "open-fast"), 0.05, 0.1);
  const gpt = { own: "openai:gpt-6", ownTier: "open-strong" as const, authors: ["openai:gpt-6"] };
  const c = ask([GPT, FAST], gpt);
  assert.equal(c.kind, "kept");
  assert.deepEqual(c.exclusions, [{ routeId: "groq:llama-fast-8b@default", reason: "a weaker model than the reviewer it would stand in for" }]);
  // A model as strong as the reviewer still takes it.
  assert.equal(ask([GPT, FAST, DEEP], gpt).kind === "other" && (ask([GPT, FAST, DEEP], gpt) as any).model, "deepseek:deepseek-v4-pro");
  // The floor: own less the margin, but never below a provider's larger models (or below the reviewer itself, when it's smaller).
  const at = (tier: Route["tier"], effort?: Route["effort"]) => priorSuccess({ tier, effort }, REVIEW_PROFILE);
  assert.equal(reviewFloor({ tier: "open-strong" }), at("open-strong"));
  assert.equal(reviewFloor({ tier: "opus", effort: "high" }), at("opus", "high") - REVIEW_MARGIN);
  assert.equal(reviewFloor({ tier: "open-fast" }), at("open-fast"));
  assert.equal(reviewFloor(null), at("open-strong"));
});
