// The file editor's keys: what Tab, Shift-Tab and Enter do to the text.
import { expect, test } from "vitest";
import { indentEdit, indentUnit, newlineEdit, type Edit } from "./editkeys.ts";

// The text after an edit, with [ and ] where the selection ends up (| for a bare caret).
function after(value: string, e: Edit): string {
  const text = value.slice(0, e.from) + e.text + value.slice(e.to);
  const [a, b] = e.select;
  return a === b ? `${text.slice(0, a)}|${text.slice(a)}` : `${text.slice(0, a)}[${text.slice(a, b)}]${text.slice(b)}`;
}
// A text written with its selection marked the same way.
function at(marked: string): [string, number, number] {
  const caret = marked.indexOf("|");
  if (caret >= 0) return [marked.replace("|", ""), caret, caret];
  const a = marked.indexOf("["), b = marked.indexOf("]") - 1;
  return [marked.replace("[", "").replace("]", ""), a, b];
}
const tab = (marked: string, unit = "  ", out = false) => { const [v, a, b] = at(marked); return after(v, indentEdit(v, a, b, unit, out)); };
const enter = (marked: string) => { const [v, a, b] = at(marked); return after(v, newlineEdit(v, a, b)); };

test("a step of indentation is what the file already uses", () => {
  expect(indentUnit("a\n\tb\n")).toBe("\t");
  expect(indentUnit("a\n    b\n        c\n")).toBe("    ");
  expect(indentUnit("a\n  b\n    c\n")).toBe("  ");
  expect(indentUnit("a\nb\n")).toBe("  ");
});

test("Tab puts a step in at the caret, or moves every selected line in", () => {
  expect(tab("ab|c")).toBe("ab  |c");
  expect(tab("a\n[b\nc]\nd")).toBe("a\n  [b\n  c]\nd");
  expect(tab("a\nb[b\n\ncc]\nd", "\t")).toBe("a\n\tb[b\n\n\tcc]\nd");
  // A line the selection only reaches the start of stays where it is.
  expect(tab("[a\n]b")).toBe("  [a\n]b");
});

test("Shift-Tab moves the caret's line, or every selected line, out a step", () => {
  expect(tab("    ab|c", "  ", true)).toBe("  ab|c");
  expect(tab(" |x", "  ", true)).toBe("|x");
  expect(tab("x|y", "  ", true)).toBe("x|y");
  expect(tab("[  a\n\tb\n c]", "  ", true)).toBe("[a\nb\nc]");
  expect(tab("\t\ta|", "\t", true)).toBe("\ta|");
});

test("Enter starts the new line where the caret's line began", () => {
  expect(enter("  if (x) {|")).toBe("  if (x) {\n  |");
  expect(enter("\tone|two")).toBe("\tone\n\t|two");
  expect(enter("a[bc]d")).toBe("a\n|d");
  expect(enter("    |x")).toBe("    \n    |x");
});
