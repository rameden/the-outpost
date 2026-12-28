// Text → Jira's rich text, for what the crew writes to a ticket: each shape it makes, and that it
// reads back (adfToText) as the same words, which is what an approval card shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { notCarried, textToAdf } from "./adftext.service.ts";
import { adfToText } from "./jira.service.ts";

test("headings, paragraphs, lists, code, quotes and a rule become Jira's own blocks", () => {
  const doc = textToAdf("## Why\nPolling is slow.\nIt misses edits.\n\n- one\n- two\n\n1. first\n2. second\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n> said Sam\n\n---\nDone.");
  assert.deepEqual(doc.content.map((b) => b.type), ["heading", "paragraph", "bulletList", "orderedList", "codeBlock", "blockquote", "rule", "paragraph"]);
  assert.deepEqual(doc.content[0], { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Why" }] });
  assert.deepEqual(doc.content[1].content, [{ type: "text", text: "Polling is slow." }, { type: "hardBreak" }, { type: "text", text: "It misses edits." }], "a line break stays a line break");
  assert.deepEqual(doc.content[2].content![1], { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "two" }] }] });
  assert.deepEqual(doc.content[4], { type: "codeBlock", attrs: { language: "ts" }, content: [{ type: "text", text: "const a = 1;\n\nconst b = 2;" }] });
});

test("in a line: code, bold, a named link and a bare address, and nothing else is read into it", () => {
  const [p] = textToAdf("Set `MAX_AGE` to **30**, see [the spec](https://example.com/spec) or https://example.com/a_b. A snake_case_name and 2 * 3 * 4 stay as typed.").content;
  assert.deepEqual(p.content, [
    { type: "text", text: "Set " }, { type: "text", text: "MAX_AGE", marks: [{ type: "code" }] }, { type: "text", text: " to " }, { type: "text", text: "30", marks: [{ type: "strong" }] },
    { type: "text", text: ", see " }, { type: "text", text: "the spec", marks: [{ type: "link", attrs: { href: "https://example.com/spec" } }] }, { type: "text", text: " or " },
    { type: "text", text: "https://example.com/a_b", marks: [{ type: "link", attrs: { href: "https://example.com/a_b" } }] },
    { type: "text", text: ". A snake_case_name and 2 * 3 * 4 stay as typed." },
  ]);
  // A link that isn't http(s) is left as the text it was typed as.
  assert.deepEqual(textToAdf("[x](javascript:alert(1))").content[0].content, [{ type: "text", text: "[x](javascript:alert(1))" }]);
});

test("no text node is ever empty, and nothing at all is an empty document", () => {
  assert.deepEqual(textToAdf("  \n\n ").content, []);
  const empty: string[] = [];
  const walk = (n: any) => { if (n.type === "text" && !n.text) empty.push(JSON.stringify(n)); (n.content ?? []).forEach(walk); };
  walk(textToAdf("-  \n- a\n\n```\n```\n\n> \n\n#\n\n****"));
  assert.deepEqual(empty, []);
});

test("what it makes reads back as the same words", () => {
  const said = "## Acceptance criteria\n\n- Polls every minute\n- Stops after 3 failures\n\nSee the plan (https://example.com/plan).\n\n```sh\nnpm test\n```";
  assert.equal(adfToText(textToAdf(said.replace("the plan (https://example.com/plan)", "[the plan](https://example.com/plan)"))), said);
  // A table stays the lines it was typed as.
  assert.equal(adfToText(textToAdf("| a | b |\n|---|---|\n| 1 | 2 |")), "| a | b |\n|---|---|\n| 1 | 2 |");
});

test("what a description holds that text can't carry is counted", () => {
  const doc = { type: "doc", content: [{ type: "mediaSingle", content: [{ type: "media", attrs: { id: "m1" } }] }, { type: "paragraph", content: [{ type: "mention", attrs: { text: "@Sam" } }, { type: "mediaInline" }] }] };
  assert.deepEqual(notCarried(doc), { media: 2, mentions: 1 });
  assert.deepEqual(notCarried(null), { media: 0, mentions: 0 });
});
