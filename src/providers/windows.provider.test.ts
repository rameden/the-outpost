// The context windows the message box's meter divides by, the sum it divides, and the size a Claude
// run's conversation is made smaller at, which is a number of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compactionPoint, compactsAt, contextWindow } from "./windows.provider.js";
import { inputSize } from "../utils/usage.js";

test("a request's input size is its fresh input plus what it read from and wrote to the cache", () => {
  assert.equal(inputSize({ input: 1_200, cacheRead: 80_000, cacheWrite: 3_000 }), 84_200);
  assert.equal(inputSize({ input: 500 }), 500); // an older record without the cache counts
  assert.equal(inputSize({ input: 0, cacheRead: 0, cacheWrite: 0 }), 0);
});

test("current Claude models have a 1M window; Haiku 4.5, Opus 4.5 and Sonnet 4.5 have 200K", () => {
  for (const id of ["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-8", "claude-sonnet-4-6"])
    assert.equal(contextWindow(id), 1_000_000, id);
  for (const id of ["claude-haiku-4-5", "claude-opus-4-5", "claude-sonnet-4-5"]) assert.equal(contextWindow(id), 200_000, id);
});

test("a snapshot date or Claude Code's 1M mark on an id is read through", () => {
  assert.equal(contextWindow("claude-haiku-4-5-20251001"), 200_000);
  assert.equal(contextWindow("claude-fable-5-2[1m]"), 1_000_000);
  assert.equal(contextWindow("some-future-model[1m]"), 1_000_000);
  assert.equal(contextWindow(" Claude-Opus-5-5 "), 1_000_000);
});

test("a model that isn't in the table has no window", () => {
  for (const id of ["deepseek:deepseek-chat", "codex:gpt-5", "claude-next-9", "", undefined, null])
    assert.equal(contextWindow(id), undefined, String(id));
});

test("a Claude run is made smaller at 220,000 tokens, whatever its window; Haiku 5.5 at 100,000, where its price step is", () => {
  for (const id of ["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-opus-5-6[1m]", " Claude-Opus-5-5 ", "claude-next-9"])
    assert.equal(compactsAt(id), 220_000, id);
  for (const id of ["claude-haiku-5-5", "claude-haiku-5-5-20261015", "claude-haiku-5-5[1m]"]) assert.equal(compactsAt(id), 100_000, id);
  for (const id of ["deepseek:deepseek-flash", "openai:gpt-6.2-sol", "codex:gpt-5", "", undefined, null]) assert.equal(compactsAt(id), undefined, String(id));
});

test("a run's messages keep room of their own, however big its system prompt and tools are, and the point follows the provider's count", () => {
  const haiku = "claude-haiku-5-5";
  assert.equal(compactionPoint(haiku), 100_000);
  assert.equal(compactionPoint(haiku, 40_000), 100_000);
  assert.equal(compactionPoint(haiku, 60_000), 100_000, "the most that fits beside 40,000 of messages");
  assert.equal(compactionPoint(haiku, 85_000), 125_000, "past the step rather than cut to nothing");
  assert.equal(compactionPoint(haiku, 10_000, 1.25), 80_000, "100,000 as the provider counts them");
  assert.equal(compactionPoint(haiku, 45_000, 1.25), 85_000, "the messages' room is kept there too");
  assert.equal(compactionPoint("claude-opus-5-6", 60_000), 220_000);
  assert.equal(compactionPoint("openai:gpt-6.2-sol", 60_000), undefined);
});

test("every model offered offline has a window, a price, and is made smaller well inside the window", async () => {
  const { knownModel } = await import("./models.provider.js");
  const { rateOf } = await import("../services/run/costs.service.js");
  for (const id of ["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-haiku-5-5"]) {
    assert.ok(knownModel(id), `${id} is offered`);
    assert.ok(rateOf(id), `${id} has a price`);
    assert.ok(compactsAt(id)! < contextWindow(id)! / 2, id);
  }
});
