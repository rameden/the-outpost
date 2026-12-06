import { test } from "node:test";
import assert from "node:assert/strict";
import type { MenuItemConstructorOptions } from "electron";
import { contextTemplate, MOST_SUGGESTIONS, type Clicked } from "./contextmenu.ts";

const ALL = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };
const plain: Clicked = { isEditable: false, selectionText: "", misspelledWord: "", dictionarySuggestions: [], linkURL: "", editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: true } };
const field = (more: Partial<Clicked> = {}): Clicked => ({ ...plain, isEditable: true, editFlags: ALL, ...more });
const NOTHING = { replace: () => {}, learn: () => {}, copyLink: () => {} };
const shown = (items: MenuItemConstructorOptions[]) => items.map((i) => (i.type === "separator" ? "—" : String(i.label ?? i.role)));
const click = (items: MenuItemConstructorOptions[], label: string) => (items.find((i) => i.label === label)?.click as (() => void) | undefined)?.();

test("a misspelled word: its suggestions, Add to Dictionary, then the editing items", () => {
  const items = contextTemplate(field({ misspelledWord: "teh", dictionarySuggestions: ["the", "tech"] }), NOTHING);
  assert.deepEqual(shown(items), ["the", "tech", "—", "Add to Dictionary", "—", "cut", "copy", "paste", "selectAll"]);
});

test("picking a suggestion replaces the word, and Add to Dictionary learns the word as it was typed", () => {
  const seen: string[] = [];
  const does = { replace: (w: string) => seen.push(`replace ${w}`), learn: (w: string) => seen.push(`learn ${w}`), copyLink: () => {} };
  const items = contextTemplate(field({ misspelledWord: "Outpst", dictionarySuggestions: ["Outpost"] }), does);
  click(items, "Outpost");
  click(items, "Add to Dictionary");
  assert.deepEqual(seen, ["replace Outpost", "learn Outpst"]);
});

test("no suggestions says so, and never lists more than a handful", () => {
  assert.equal(contextTemplate(field({ misspelledWord: "zzxq" }), NOTHING)[0].label, "No Guesses Found");
  assert.equal(contextTemplate(field({ misspelledWord: "zzxq" }), NOTHING)[0].enabled, false);
  const many = contextTemplate(field({ misspelledWord: "x", dictionarySuggestions: "abcdefghij".split("") }), NOTHING);
  assert.equal(many.indexOf(many.find((i) => i.type === "separator")!), MOST_SUGGESTIONS);
});

test("a text field with nothing misspelled: just the editing items, greyed where they can't act", () => {
  const items = contextTemplate(field({ editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: true } }), NOTHING);
  assert.deepEqual(shown(items), ["cut", "copy", "paste", "selectAll"]);
  assert.deepEqual(items.map((i) => i.enabled), [false, false, true, true]);
});

test("outside a text field: Copy for a selection, Copy Link for a link, and nothing at all otherwise", () => {
  assert.deepEqual(contextTemplate(plain, NOTHING), []);
  assert.deepEqual(contextTemplate({ ...plain, selectionText: "   " }, NOTHING), []);
  assert.deepEqual(shown(contextTemplate({ ...plain, selectionText: "hello" }, NOTHING)), ["copy"]);

  let copied = "";
  const items = contextTemplate({ ...plain, linkURL: "https://example.com/", selectionText: "hello" }, { ...NOTHING, copyLink: (u) => { copied = u; } });
  assert.deepEqual(shown(items), ["Copy Link", "—", "copy"]);
  click(items, "Copy Link");
  assert.equal(copied, "https://example.com/");
});

test("a misspelled word is only offered fixes in a field that can take them", () => {
  assert.deepEqual(contextTemplate({ ...plain, misspelledWord: "teh", dictionarySuggestions: ["the"] }, NOTHING), []);
});
