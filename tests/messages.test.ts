// The shared message helpers: a tool's bare name, and content as text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bareToolName, textOf } from "../src/utils/messages.ts";

test("bareToolName drops the camp's MCP prefix and only that", () => {
  assert.equal(bareToolName("mcp__camp__read_file"), "read_file");
  assert.equal(bareToolName("read_file"), "read_file");
  assert.equal(bareToolName("mcp__other__read_file"), "mcp__other__read_file");
  assert.equal(bareToolName("x_mcp__camp__y"), "x_mcp__camp__y"); // only at the start
  assert.equal(bareToolName(undefined), "");
  assert.equal(bareToolName(null), "");
  assert.equal(bareToolName(7), "7");
});

test("textOf reads a string, a list of blocks, or nothing", () => {
  assert.equal(textOf("plain"), "plain");
  assert.equal(textOf([{ type: "text", text: "one" }, { type: "image", source: {} }, { type: "text", text: "two" }]), "one\n[image]\ntwo");
  assert.equal(textOf([null, {}]), "[content]\n[content]");
  assert.equal(textOf([]), "");
  assert.equal(textOf(undefined), "");
  assert.equal(textOf({ type: "text", text: "not in a list" }), "");
  assert.equal(textOf(42), "");
});
