// The context windows the message box's meter divides by, and the sum it divides.
import { test } from "node:test";
import assert from "node:assert/strict";
import { contextWindow } from "./windows.provider.js";
import { inputSize } from "../utils/usage.js";

test("a request's input size is its fresh input plus what it read from and wrote to the cache", () => {
  assert.equal(inputSize({ input: 1_200, cacheRead: 80_000, cacheWrite: 3_000 }), 84_200);
  assert.equal(inputSize({ input: 500 }), 500); // an older record without the cache counts
  assert.equal(inputSize({ input: 0, cacheRead: 0, cacheWrite: 0 }), 0);
});

test("current Claude models have a 1M window, Haiku 4.5 has 200K", () => {
  for (const id of ["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-6", "claude-opus-5-5", "claude-sonnet-5-6", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-8", "claude-sonnet-4-6"])
    assert.equal(contextWindow(id), 1_000_000, id);
  assert.equal(contextWindow("claude-haiku-4-5"), 200_000);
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
