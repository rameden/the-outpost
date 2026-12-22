import { test } from "node:test";
import assert from "node:assert/strict";
import { endedInRepo, ranInRepo, readsPullRequest } from "./inrepo.ts";

test("a run's end: its own word on a repository, or its worktrees where it has none", () => {
  assert.equal(endedInRepo({ repo: true }), true);
  assert.equal(endedInRepo({ repo: false, workspaces: [{}] }), false, "its own word wins over a worktree");
  assert.equal(endedInRepo({ workspaces: [{}] }), true, "recorded before that was noted");
  assert.equal(endedInRepo({ workspaces: [] }), false);
  assert.equal(endedInRepo({}), false);
  assert.equal(readsPullRequest("pull_request"), true);
  assert.equal(readsPullRequest("read_file"), false);
});

test("a run's events: its end as it last stood, and any pull request it read", () => {
  const start = { type: "expedition_start" }, end = (more: object = {}) => ({ type: "expedition_end", ...more });
  assert.equal(ranInRepo([start, end({ repo: true })]), true);
  assert.equal(ranInRepo([start, end()]), false);
  assert.equal(ranInRepo([start]), false, "still going: nothing said yet");
  assert.equal(ranInRepo([start, { type: "tool", tool: "pull_request" }]), true, "going or not");
  assert.equal(ranInRepo([start, { type: "tool", tool: "bash" }, end()]), false);
  assert.equal(ranInRepo([start, end({ repo: true }), end({ repo: false })]), false, "the later end stands");
  assert.equal(ranInRepo([start, end({ repo: true }), start]), false, "it went on: its end is still to come");
  assert.equal(ranInRepo([]), false);
});
