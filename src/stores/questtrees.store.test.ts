// The record of a conversation's quest worktrees (src/stores/questtrees.store.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { enterSandbox } from "../../tests/helpers/sandbox.ts";

enterSandbox("questtrees-store");
const { noteTree, dropTree, treesLeft, QUEST_TREES_DIR, TREE_KEEP_DAYS } = await import("./questtrees.store.ts");

const tree = (id: string, more: object = {}) =>
  ({ id, agent: "artificer", exp: "e1", work: "step:1", brief: "abc", link: "web", branch: `outpost/quest-${id}`, base: "b", path: `/t/${id}`, at: Date.now(), ...more });
const file = (thread: string) => `${QUEST_TREES_DIR}/${thread}.json`;

test("a worktree is written in, written over when it's kept, and taken out; the file goes with the last", () => {
  assert.deepEqual(treesLeft("t1"), [], "no file: nothing");
  noteTree("t1", tree("q1"));
  noteTree("t1", tree("q2", { link: "api" }));
  noteTree("t1", { ...tree("q1"), final: "f" });
  assert.deepEqual(treesLeft("t1").map((t) => [t.id, t.link, t.final]).sort(), [["q1", "web", "f"], ["q2", "api", undefined]], "one record for a quest's worktree of a folder");
  dropTree("t1", { id: "q1", link: "api" });
  assert.equal(treesLeft("t1").length, 2, "another folder's worktree of that quest is not this one");
  dropTree("t1", { id: "q1", link: "web" });
  dropTree("t1", { id: "q2", link: "api" });
  assert.equal(existsSync(file("t1")), false);
});

test("one nobody came back for is dropped a month on, when the file is next written", () => {
  noteTree("t2", tree("old", { at: Date.now() - (TREE_KEEP_DAYS + 1) * 86_400_000 }));
  noteTree("t2", tree("new"));
  assert.deepEqual(treesLeft("t2").map((t) => t.id), ["new"]);
});

test("a file that can't be read, or holds something else, reads as nothing and is written over", () => {
  mkdirSync(QUEST_TREES_DIR, { recursive: true });
  writeFileSync(file("t3"), "{ not json");
  assert.deepEqual(treesLeft("t3"), []);
  writeFileSync(file("t4"), JSON.stringify({ v: 1, trees: [{ id: "q" }, tree("ok"), null] }));
  assert.deepEqual(treesLeft("t4").map((t) => t.id), ["ok"], "a record missing what it needs is left out");
  noteTree("t3", tree("q1"));
  assert.deepEqual(treesLeft("t3").map((t) => t.id), ["q1"]);
});
