// A checklist in a note: Markdown task lines, ticked and unticked by their line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addItem, checklistLines, checklistOf, setItem, toItems, uncheckAll } from "./checklist.ts";

const note = "# Morning\n\n- [ ] stretch\n- [x] coffee\n  - [X] oat milk\n\n```\n- [x] not an item\n```\nAfter";

test("task lines are items, and lines in a code block aren't", () => {
  const items = checklistLines(note).filter((l) => l.kind === "item");
  assert.deepEqual(items.map((l) => l.kind === "item" && [l.line, l.done, l.text, l.indent]), [[2, false, "stretch", 0], [3, true, "coffee", 0], [4, true, "oat milk", 2]]);
  assert.deepEqual(checklistOf(note), { done: 2, total: 3 });
  assert.deepEqual(checklistOf("just words\n- a bullet"), { done: 0, total: 0 });
});

test("an item is ticked by its line, and a line that isn't one is left alone", () => {
  assert.match(setItem(note, 2, true), /^- \[x\] stretch$/m);
  assert.match(setItem(note, 3, false), /^- \[ \] coffee$/m);
  assert.equal(setItem(note, 0, true), note);
  assert.equal(setItem(note, 7, false), note, "inside a code block");
  assert.equal(setItem(note, 99, true), note);
});

test("unchecking all leaves everything else as it was", () => {
  const fresh = uncheckAll(note);
  assert.deepEqual(checklistOf(fresh), { done: 0, total: 3 });
  assert.match(fresh, /^- \[x\] not an item$/m, "the code block is untouched");
  assert.equal(fresh.replace(/\[ \]/g, "").replace(/\[[xX]\]/g, ""), note.replace(/\[[ xX]\]/g, ""));
});

test("an item is added under the last one, or after the note's words", () => {
  assert.equal(addItem("", "milk"), "- [ ] milk");
  assert.equal(addItem("Shopping", "  milk  "), "Shopping\n\n- [ ] milk");
  assert.equal(addItem("- [ ] milk\n\nnotes after", "eggs"), "- [ ] milk\n- [ ] eggs\n\nnotes after");
  assert.equal(addItem("* [x] milk", "eggs"), "* [x] milk\n* [ ] eggs");
  assert.equal(addItem("- [ ] milk", "   "), "- [ ] milk");
});

test("lines become items, keeping their words", () => {
  assert.equal(toItems("# Trip\n\npassport\n- tickets\n2. charger\n- [x] bag"), "# Trip\n\n- [ ] passport\n- [ ] tickets\n- [ ] charger\n- [x] bag");
});
