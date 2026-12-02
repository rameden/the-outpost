// The crew's page helpers that don't need Chrome: which fields they keep out of, the keys they
// can name, and the lines of the accessibility tree they're shown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyNamed, sensitiveField, treeLines, type FieldInfo } from "./browser.service.ts";

const field = (f: Partial<FieldInfo>): FieldInfo => ({ tag: "input", type: "text", auto: "", name: " ", editable: true, ...f });

test("passwords, one-time codes and card details are fields the crew doesn't type into", () => {
  assert.equal(sensitiveField(field({ type: "password" })), "a password field");
  assert.equal(sensitiveField(field({ auto: "current-password" })), "a password field");
  assert.equal(sensitiveField(field({ auto: "section-login new-password" })), "a password field");
  assert.equal(sensitiveField(field({ auto: "one-time-code" })), "a password field");
  assert.equal(sensitiveField(field({ auto: "cc-number" })), "a card details field");
  assert.equal(sensitiveField(field({ auto: "billing cc-csc" })), "a card details field");
  assert.equal(sensitiveField(field({ name: "cardNumber pay" })), "a card details field");
  assert.equal(sensitiveField(field({ name: "card_number " })), "a card details field");
  assert.equal(sensitiveField(field({ name: " cvv" })), "a card details field");
  for (const ok of [field({}), field({ type: "email", auto: "email", name: "email" }), field({ tag: "textarea", name: "comment" }), field({ name: "discard notes" })]) {
    assert.equal(sensitiveField(ok), null, JSON.stringify(ok));
  }
  assert.equal(sensitiveField(null), null);
});

test("keys are named as the crew would write them", () => {
  assert.deepEqual(keyNamed("Enter"), { key: "Enter", code: "Enter" });
  assert.deepEqual(keyNamed("enter"), { key: "Enter", code: "Enter" });
  assert.deepEqual(keyNamed("return"), { key: "Enter", code: "Enter" });
  assert.deepEqual(keyNamed("esc"), { key: "Escape", code: "Escape" });
  assert.deepEqual(keyNamed("down"), { key: "ArrowDown", code: "ArrowDown" });
  assert.deepEqual(keyNamed("Space"), { key: " ", code: "Space" });
  assert.deepEqual(keyNamed("a"), { key: "a", code: "KeyA" });
  assert.deepEqual(keyNamed("7"), { key: "7", code: "Digit7" });
  assert.deepEqual(keyNamed("/"), { key: "/", code: "" });
  assert.equal(keyNamed("Hyperdrive"), null);
  assert.equal(keyNamed("ab"), null);
});

test("the tree shows what can be acted on with refs, headings between, in the page's order", () => {
  const nodes = [
    { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Shop" }, childIds: ["2", "3", "4", "5", "6", "7"] },
    { nodeId: "2", parentId: "1", role: { value: "heading" }, name: { value: "Checkout" }, properties: [{ name: "level", value: { value: 1 } }], backendDOMNodeId: 20 },
    { nodeId: "3", parentId: "1", role: { value: "textbox" }, name: { value: "Email" }, value: { value: "a@b.c" }, properties: [{ name: "focused", value: { value: true } }], backendDOMNodeId: 30 },
    { nodeId: "4", parentId: "1", role: { value: "generic" }, childIds: ["8"] },
    { nodeId: "5", parentId: "1", ignored: true, role: { value: "button" }, name: { value: "Hidden" }, backendDOMNodeId: 50 },
    { nodeId: "6", parentId: "1", role: { value: "checkbox" }, name: { value: "Gift" }, properties: [{ name: "checked", value: { value: "true" } }], backendDOMNodeId: 60 },
    { nodeId: "7", parentId: "1", role: { value: "img" }, name: { value: "" }, backendDOMNodeId: 70 },
    { nodeId: "8", parentId: "4", role: { value: "button" }, name: { value: "Pay   now" }, properties: [{ name: "disabled", value: { value: true } }], backendDOMNodeId: 80 },
  ];
  const tab = { refs: new Map([["ref_9", 1]]) };
  assert.deepEqual(treeLines(nodes, tab), [
    'heading (h1) "Checkout"',
    'ref_1 textbox "Email" value="a@b.c" (focused)',
    'ref_2 button "Pay now" (disabled)',
    'ref_3 checkbox "Gift" (checked)',
  ]);
  assert.deepEqual([...tab.refs], [["ref_1", 30], ["ref_2", 80], ["ref_3", 60]], "a new read replaces the old refs");
});
