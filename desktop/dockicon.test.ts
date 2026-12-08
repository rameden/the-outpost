import assert from "node:assert/strict";
import { test } from "node:test";
import { BRAND, chartIcon, darkTokens, iconPage, labelSize, lookFrom, outpostIcon } from "./dockicon.ts";

const meltwater = { name: "Meltwater", bg: "#13110f", text: "#efe7da", accent: "#f0a640", line: "#453d34" };

test("a page's look is kept as it said it, when it's hex colours and a name", () => {
  assert.deepEqual(lookFrom(meltwater), meltwater);
  assert.deepEqual(lookFrom({ ...meltwater, bg: " #FFF " }), { ...meltwater, bg: "#FFF" });
});

test("colours that aren't hex are the brand's, and anything not an object is no look", () => {
  const got = lookFrom({ name: "Mae", bg: "red", text: "url(x)", accent: "#12345", line: 7 });
  assert.deepEqual(got, { name: "Mae", bg: BRAND.bg, text: BRAND.text, accent: BRAND.accent, line: BRAND.line });
  assert.equal(lookFrom(null), null);
  assert.equal(lookFrom("Meltwater"), null);
  assert.equal(lookFrom({})?.name, "");
});

test("a name is one line, and a long one is cut with an ellipsis", () => {
  assert.equal(lookFrom({ name: "  Melt\n\twater  " })?.name, "Melt water");
  const cut = lookFrom({ name: "A very long outpost name indeed" })!.name;
  assert.equal([...cut].length, 18);
  assert.ok(cut.endsWith("…"));
});

test("an outpost's icon carries its name and its colours", () => {
  const svg = outpostIcon(lookFrom(meltwater)!);
  assert.match(svg, />Meltwater<\/text>/);
  assert.match(svg, /fill="#13110f"/);
  assert.match(svg, /fill="#f0a640"/);
  assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
});

test("a name can't break out of the picture", () => {
  const svg = outpostIcon(lookFrom({ ...meltwater, name: `<script>"&'</script>` })!);
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /&lt;script&gt;&quot;&amp;&#39;/);
  assert.doesNotMatch(iconPage(svg), /<script>"/);
});

test("an outpost with no name is the mark alone; the chart's says Outposts", () => {
  assert.doesNotMatch(outpostIcon({ ...meltwater, name: "" }), /<text/);
  assert.match(chartIcon(), />Outposts<\/text>/);
  assert.match(chartIcon(), new RegExp(`fill="${BRAND.accent}"`));
  assert.notEqual(chartIcon(lookFrom(meltwater)!), outpostIcon(lookFrom(meltwater)!));
});

test("the label starts smaller the longer it is, within bounds", () => {
  assert.equal(labelSize("Mae"), 150);
  assert.ok(labelSize("Meltwater") < 150);
  assert.ok(labelSize("Meltwater") > labelSize("A very long outpo…"));
  assert.ok(labelSize("x".repeat(200)) >= 40);
});

// A rule as a stylesheet would hand it over.
const rule = (selectorText: string, values: Record<string, string>) => ({ selectorText, style: { getPropertyValue: (n: string) => values[n] ?? "" } });
const media = (conditionText: string, ...cssRules: object[]) => ({ conditionText, cssRules });
const page = (attrs: string[]) => (sel: string) => sel.split(",").some((s) => { const m = s.trim(); return m.startsWith(":root") && [...m.matchAll(/\[[^\]]+\]/g)].every(([a]) => attrs.includes(a)); });
const sheets = [{ cssRules: [
  rule(":root", { "--bg": "#f5efe4", "--text": "#2a231c" }),
  media("(prefers-color-scheme: dark)", rule(':root:not([data-theme="light"])', { "--bg": "#13110f" })),
  rule(':root[data-theme="dark"]', { "--bg": "#13110f", "--text": "#efe7da", "--accent": "#f0a640" }),
  rule(':root[data-palette="harbor"][data-theme="dark"]', { "--bg": "#0f1620", "--accent": "#7fb0e8" }),
  media("print", rule(':root[data-theme="dark"]', { "--bg": "#ffffff" })),
] }];

test("a page matching the system gives its dark side's colours", () => {
  assert.deepEqual(darkTokens(sheets, page([]), () => false), { "--bg": "#13110f", "--text": "#efe7da", "--accent": "#f0a640" });
});

test("its palette's dark side wins over the camp's, and only its own palette's", () => {
  assert.deepEqual(darkTokens(sheets, page(['[data-palette="harbor"]']), () => false), { "--bg": "#0f1620", "--text": "#efe7da", "--accent": "#7fb0e8" });
});

test("rules in media that doesn't hold are passed over, and a sheet that can't be read is skipped", () => {
  assert.equal(darkTokens(sheets, page([]), (c) => c === "print")["--bg"], "#ffffff");
  const locked = { get cssRules(): never { throw new Error("SecurityError"); } };
  assert.deepEqual(darkTokens([locked, ...sheets], page([]), () => false)["--bg"], "#13110f");
});
