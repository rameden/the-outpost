// What a run cost: Haiku 5.5's dearer price for a long prompt, and web searches beside the tokens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf, plainCostOf, priceKnown, rateAt, rateOf, searchCost, STAND_IN_RATE, usageFrom, type Usage } from "./costs.service.js";

const near = (a: number, b: number, why?: string) => assert.ok(Math.abs(a - b) < 1e-9, `${why ?? ""} ${a} is not ${b}`);
const use = (u: Partial<Usage>): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...u });

test("Haiku 5.5 is five times the price once a request's prompt is over 100,000 tokens, its output too", () => {
  near(costOf("claude-haiku-5-5", use({ input: 100_000, output: 1_000 })), 0.0105, "100,000 is still the ordinary price");
  near(costOf("claude-haiku-5-5", use({ input: 100_001, output: 1_000 })), (100_001 * 0.5 + 1_000 * 2.5) / 1e6);
});

test("what a request read from and wrote to the cache counts towards the step", () => {
  // The audit's case: 150,000 tokens, nearly all of them cached. It was shown as $0.0033.
  near(costOf("claude-haiku-5-5", use({ input: 5_000, cacheRead: 140_000, cacheWrite: 5_000, output: 1_500 })), (5_000 * 0.5 + 140_000 * 0.05 + 5_000 * 0.625 + 1_500 * 2.5) / 1e6);
  near(costOf("claude-haiku-5-5", use({ input: 1_000, cacheRead: 60_000, cacheWrite: 39_000 })), (1_000 * 0.1 + 60_000 * 0.01 + 39_000 * 0.125) / 1e6);
  near(costOf("claude-haiku-5-5-20261015", use({ cacheRead: 200_000 })), 0.01, "a dated id");
});

test("the usage of several requests added up says nothing of any one prompt, so it's at the ordinary price", () => {
  const summed = use({ input: 10_000, cacheRead: 400_000, output: 5_000 });
  near(plainCostOf("claude-haiku-5-5", summed), (10_000 * 0.1 + 400_000 * 0.01 + 5_000 * 0.5) / 1e6);
  assert.ok(costOf("claude-haiku-5-5", summed) > plainCostOf("claude-haiku-5-5", summed));
});

test("no other Claude model has a step: a long prompt is at the same price", () => {
  for (const id of ["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6"]) {
    const r = rateOf(id)!;
    assert.equal(rateAt(r, 900_000), r, id);
    near(costOf(id, use({ input: 900_000 })), (900_000 * r.input) / 1e6, id);
  }
});

test("a web search is a cent, beside the tokens, whichever model asked for it", () => {
  near(searchCost({ searches: 3 }), 0.03);
  near(costOf("claude-sonnet-5-6", use({ input: 1_000, output: 100, searches: 3 })), 0.002 + 0.001 + 0.03);
  near(plainCostOf("claude-haiku-5-5", use({ searches: 1 })), 0.01);
  near(costOf("claude-sonnet-5-6", use({ input: 1_000 })), 0.002);
});

test("a reply's usage is read with its searches, and without them when it made none", () => {
  assert.deepEqual(usageFrom({ input_tokens: 5, output_tokens: 6, cache_read_input_tokens: 7, cache_creation_input_tokens: 8, server_tool_use: { web_search_requests: 2 } }),
    { input: 5, output: 6, cacheRead: 7, cacheWrite: 8, searches: 2 });
  assert.deepEqual(usageFrom({ input_tokens: 5, output_tokens: 6, cache_read_input_tokens: null, server_tool_use: null }), { input: 5, output: 6, cacheRead: 0, cacheWrite: 0 });
  assert.deepEqual(usageFrom({ input_tokens: 5, output_tokens: 6, server_tool_use: { web_search_requests: 0 } }), { input: 5, output: 6, cacheRead: 0, cacheWrite: 0 });
});

test("a model whose price isn't known is counted at the dearest listed, never at nothing", () => {
  const u = use({ input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000 });
  for (const m of ["groq:llama-fast", "gemini:gemini-pro", "openrouter:maker/model", "a-model-nobody-knows", "free", "groq:something:free"]) {
    assert.equal(priceKnown(m), false, m);
    near(costOf(m, u), STAND_IN_RATE.input + STAND_IN_RATE.output + STAND_IN_RATE.cacheRead!, m);
    near(plainCostOf(m, u), costOf(m, u), m);
  }
  for (const m of ["claude-fable-5-1", "claude-opus-5-5", "claude-haiku-5-5", "openai:gpt-6", "deepseek:deepseek-v4-pro"]) {
    assert.equal(priceKnown(m), true, m);
    assert.ok(costOf(m, u) <= costOf("groq:llama-fast", u), `${m} is no dearer than the stand-in`);
  }
});

test("a family's unlisted model still goes by the family, and OpenRouter's free ones cost nothing", () => {
  const u = use({ input: 1_000_000, output: 1_000_000 });
  assert.ok(priceKnown("openai:gpt-9-unlisted") && priceKnown("deepseek:new") && priceKnown("claude-opus-9"));
  assert.ok(costOf("openai:gpt-9-unlisted", u) > 0);
  for (const m of ["openrouter:maker/model:free", "openrouter:openrouter/free"]) {
    assert.equal(priceKnown(m), true, m);
    assert.equal(costOf(m, u), 0, m);
  }
});
