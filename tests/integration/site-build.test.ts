// The Tour and the Promo page as scripts/site-build.ts builds them (docs/next/, from docs/site/):
// the committed files are the ones the source builds, inside their budgets, saying nothing the code
// doesn't; the Tour is one file that the policy an outpost serves it under lets through whole, and
// it reads the outpost's name and theme pack the way the server puts them in.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("site-build");

// jsdom comes with no types and the repo keeps none for it: this is the little of it the test uses.
type Dom = { window: Window & typeof globalThis };
const { JSDOM, VirtualConsole } = (await import("jsdom" as string)) as {
  JSDOM: new (html: string, options: object) => Dom;
  VirtualConsole: new () => { on(event: string, heard: (e: unknown) => void): void };
};

const { build, outOfStep, over, disagrees, mayCarryFonts, BUDGET, CONTENT, PAGES } = await import("../../scripts/site-build.ts");
const { facts, FACES } = await import("../../scripts/site-build/facts.ts");
const { textOf, wordsIn } = await import("../../scripts/site-build/frame.ts");
const { SPLASH_CSP, PARTS_CSP } = await import("../../src/services/outposts/ui-files.service.ts");
const { withOutpost } = await import("../../src/config/outpost.ts");
const crew = await import("../../src/services/crew/crew.service.ts");
const { withPack } = await import("../../src/services/crew/words.service.ts");
const { PACKS, PACK_CREW, PACK_PALETTES } = await import("../../src/shared/packs.ts");
const { COMMAND_REGISTRY } = await import("../../src/shared/commands.ts");
type Content = typeof CONTENT;
type Stop = Content["tour"]["chapters"][number]["stops"][number];

after(() => crew.setPack("guild"));

const site = await build();
const f = await facts();

// The Tour's content with one chapter changed, to break something on purpose.
const withChapter = (change: (ch: Content["tour"]["chapters"][number]) => void): Content => {
  const content = structuredClone(CONTENT);
  change(content.tour.chapters[1]);
  return content;
};
const STOP: Stop = { title: "A stop", picture: { todo: "a picture" }, what: "What it is.", why: "Why you'd use it.", more: { text: "In full", to: "how-it-works.md#the-crew" } };
const problemsOf = async (content: Content) => { const s = await build(content); return [...s.tour.problems, ...s.promo.problems].join("\n"); };

// What a policy would refuse in a page: everything the page would load or run, held against the
// policy's own words. (A link you follow isn't a load; forms, frames and <base> have their own directives.)
function refused(policy: string, html: string): string[] {
  const directives = new Map(policy.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources] as const));
  const allowed = (directive: string, url: string) => {
    const sources = directives.get(directive) ?? directives.get("default-src") ?? [];
    return sources.some((s) => (s === "data:" ? url.startsWith("data:") : /^https?:/.test(s) && url.startsWith(s)));
  };
  const inline = (directive: string) => (directives.get(directive) ?? directives.get("default-src") ?? []).includes("'unsafe-inline'");
  const out: string[] = [];
  const no = (what: string, url: string) => out.push(`${what}: ${url.slice(0, 60)}`);
  for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
    const src = /\ssrc="([^"]*)"/.exec(tag)?.[1];
    if (src !== undefined) { if (!allowed("script-src", src)) no("a script", src); }
    else if (!/type="application\/json"/.test(tag) && !inline("script-src")) no("an inline script", tag);
  }
  if (/<style\b|\sstyle="/.test(html) && !inline("style-src")) no("inline style", "");
  if (/\son[a-z]+="/.test(html.replace(/<script\b[^]*?<\/script>/g, "")) && !inline("script-src")) no("an inline handler", "");
  for (const tag of html.match(/<link\b[^>]*>/g) ?? []) {
    const href = /\shref="([^"]*)"/.exec(tag)?.[1] ?? "";
    if (/rel="stylesheet"/.test(tag) && !allowed("style-src", href)) no("a stylesheet", href);
    if (/rel="(?:icon|apple-touch-icon)"/.test(tag) && !allowed("img-src", href)) no("an icon", href);
    if (/rel="(?:preload|modulepreload|prefetch|preconnect|manifest)"/.test(tag)) no("a link that fetches", href);
  }
  for (const tag of html.match(/<(?:img|source|video|audio|iframe|object|embed|track)\b[^>]*>/g) ?? []) {
    const src = /\s(?:src|srcset|data)="([^"]*)"/.exec(tag)?.[1] ?? "";
    if (!tag.startsWith("<img") || !allowed("img-src", src)) no(`<${/<(\w+)/.exec(tag)![1]}>`, src);
  }
  for (const style of html.match(/<style\b[^>]*>[^]*?<\/style>/g) ?? []) {
    for (const face of style.match(/@font-face\s*\{[^}]*\}/g) ?? []) for (const [, url] of face.matchAll(/url\("?([^")]+)"?\)/g)) if (!allowed("font-src", url)) no("a font", url);
    for (const [, url] of style.replace(/@font-face\s*\{[^}]*\}/g, "").matchAll(/url\("?([^")]+)"?\)/g)) if (!allowed("img-src", url)) no("a picture in the stylesheet", url);
    if (/@import/.test(style)) no("an @import", "");
  }
  for (const script of html.match(/<script\b[^>]*>[^]*?<\/script>/g) ?? []) {
    if (/type="application\/json"/.test(script)) continue;
    if (/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|\bimport\(/.test(script)) no("a request from the script", "");
    if (/\beval\(|new Function\(/.test(script)) no("eval in the script", "");
  }
  if (/<(?:form|base)\b/.test(html)) no("a form or a <base>", "");
  return out;
}

// The page as a browser would have it once its script has run.
function opened(html: string) {
  const errors: string[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (e) => errors.push(String(e)));
  const dom = new JSDOM(html, { runScripts: "dangerously", url: "http://localhost:4747/splash", virtualConsole });
  const doc = dom.window.document;
  const texts = (sel: string) => [...doc.querySelectorAll(sel)].map((el) => el.textContent ?? "");
  return { dom, doc, errors, texts };
}

test("the built pages are the ones docs/site/ builds, and --check says so when they aren't", (t) => {
  assert.deepEqual(outOfStep(site), [], "docs/next/ is out of step with docs/site/: run `npm run site:build`");
  const dir = mkdtempSync(join(tmpdir(), "site-build-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(outOfStep(site, dir), ["docs/next/tour.html", "docs/next/promo.html"], "a page that isn't there is out of step");
  writeFileSync(join(dir, PAGES.tour), site.tour.html);
  writeFileSync(join(dir, PAGES.promo), site.promo.html.replace("Seven", "Six"));
  assert.deepEqual(outOfStep(site, dir), ["docs/next/promo.html"], "and so is one edited by hand");
});

test("both pages are inside their budgets, and say nothing the code doesn't", () => {
  assert.deepEqual(site.tour.problems, []);
  assert.deepEqual(site.promo.problems, []);
  assert.equal(BUDGET.tour.words, 2_500);
  assert.equal(BUDGET.promo.words, 550);
  // What's measured is what a reader reads: a button, a drawing and a note about a picture aren't words.
  assert.equal(wordsIn('<p>Two words</p><button>Not these</button><svg><path d="M0 0"/></svg><div class="todo-shot"><span>nor these</span></div><span class="tag">in outline</span>'), 2);
  assert.equal(textOf("<p>a &amp; b</p>"), "a & b");
});

test("a budget fails the build when it's passed: words a stop, stops a chapter, words a chapter, words and bytes a page", async () => {
  const long = Array.from({ length: BUDGET.tour.stopWords + 1 }, () => "word").join(" ");
  assert.match(await problemsOf(withChapter((ch) => { ch.stops[0].what = long; })), /The stop "One of your own" \(crew\) is \d+ words, over its budget of 90\./);
  assert.match(await problemsOf(withChapter((ch) => { ch.stops[0].bullets = ["one", "two", "three", "four"]; })), /The stop "One of your own" \(crew\) has 4 bullets, over its budget of 3\./);
  assert.match(await problemsOf(withChapter((ch) => { ch.stops = Array.from({ length: BUDGET.tour.chapterStops + 1 }, () => STOP); })), /The chapter "crew" has 5 stops, over its budget of 4\./);
  assert.match(await problemsOf(withChapter((ch) => { ch.lede += ` ${long}`; })), /The chapter "crew" is \d+ words, over its budget of 320\./);
  const dropped = structuredClone(CONTENT); dropped.tour.chapters.pop();
  assert.match(await problemsOf(dropped), /The Tour has 8 chapters, and its budget is 9\./);
  // The page's own totals, against a budget smaller than the page.
  const { measure, bytes } = site.tour;
  assert.deepEqual(over("tour", measure, bytes), []);
  assert.match(over("tour", measure, bytes, { ...BUDGET.tour, words: measure.words - 1 }).join(), /The Tour is [\d,]+ words, over its budget of/);
  assert.match(over("tour", measure, bytes, { ...BUDGET.tour, bytes: bytes - 1 }).join(), /The Tour is [\d,]+ bytes, over its budget of/);
  assert.match(over("promo", site.promo.measure, site.promo.bytes, { ...BUDGET.promo, words: 10 }).join(), /The Promo page is \d+ words, over its budget of 10\./);
  assert.match(over("tour", { ...measure, parts: [...measure.parts, { id: "extra", words: 1, stub: false, stops: Array.from({ length: 25 }, () => ({ title: "s", words: 1, bullets: 0 })) }] }, bytes).join("\n"), /The Tour has \d+ stops, over its budget of 24\./);
});

test("a crew member, a pack, a /command or a link the code doesn't have fails the build", async () => {
  const said = (text: string) => problemsOf(withChapter((ch) => { ch.lede = text; }));
  assert.match(await said("Ask {the @pilot} to try it."), /\{the @pilot\} names a crew member the code doesn't have/);
  assert.match(await said("The Test Pilot takes the hard ones."), /"Test Pilot" is a crew member's name typed out/);
  assert.match(await said("Then the Scout goes first."), /"Scout" is a crew member's name typed out/);
  assert.match(await said("On a ship, the Navigator goes first."), /"Navigator" is a crew member's name typed out/);
  assert.match(await said("Try the {pack steampunk} pack."), /\{pack steampunk\} names a theme pack the code doesn't have/);
  assert.match(await said("Each quest has a brief."), /"quest" is one of the theme pack's words\. Write \{quest\}/);
  assert.match(await said("Open Mission Control."), /Write \{hq\}/);
  assert.match(await said("There are {#moons} of them."), /\{#moons\} isn't something the build counts/);
  assert.match(await said("A {gizmo} here."), /\{gizmo\} isn't one of the things in braces/);
  assert.match(await said("Type `/paralell` to ask several."), /names \/paralell, which isn't a command/);
  assert.match(await problemsOf(withChapter((ch) => { ch.stops[0].more.to = "how-it-works.md#no-such-heading"; })), /goes to a file or heading that isn't in docs\//);
  assert.match(await problemsOf(withChapter((ch) => { ch.stops[0].more.to = "#nowhere"; })), /the link "#nowhere" goes nowhere on the page/);
  assert.match(await problemsOf(withChapter((ch) => { ch.stops[0].picture = { shot: "no-such-shot", alt: "A picture that was never taken, for the test." }; })), /docs\/shots has no no-such-shot-light\.webp/);
  // What does pass: a real command, a real pack, a name by its handle, and the words in braces.
  assert.equal(await said("Type `/parallel`, try the {pack starship} pack, ask {the @scout} about {a quest}, all {#crew} of them."), "");
  const ok = (await build(withChapter((ch) => { ch.lede = "Ask {the @scout} about {a quest} on {pack winter}: all {#crew}."; }))).tour.html;
  assert.match(ok, /Ask <span data-n="scout" data-f="the">the Scout<\/span> about <span data-w="a quest">a quest<\/span> on Winter: all seven\./);
  // And the built page is held to the code whatever wrote it: a command, a pack and a crew member put straight into the html.
  const main = (inside: string) => `<main>${inside}</main>`;
  assert.match(disagrees("tour", main("<p>Run /teleport now, or see /splash.</p>"), f).join("\n"), /names \/teleport[^]*names \/splash/);
  assert.deepEqual(disagrees("tour", main("<p>Run /parallel, or read https://github.com/rameden/the-outpost and npm install -g @anthropic-ai/claude-code.</p>"), f), []);
  assert.match(disagrees("tour", main('<button data-pack="guild"></button><button data-pack="steampunk"></button>'), f).join(), /pack picker offers guild, steampunk/);
  assert.match(disagrees("promo", main(PACK_CREW.slice(0, 6).map((id) => `<span class="mark" data-who="${id}"`).join("")), f).join(), /draws the crew as quartermaster, scout, scribe, artificer, warden, wizard; the crew is/);
  assert.match(disagrees("tour", main('<h3 data-n="pilot">Test Pilot</h3>'), f).join(), /names the crew member "pilot"/);
  for (const c of COMMAND_REGISTRY) assert.ok(f.commands.has(c.name));
});

test("the crew is the code's seven wherever it's drawn, under every pack the app comes with", () => {
  assert.equal(PACK_CREW.length, 7);
  const builtIn = PACKS.filter((p) => !p.custom);
  assert.equal(builtIn.length, 12);
  const { doc, texts, errors } = opened(site.tour.html);
  assert.deepEqual(errors, []);
  const guild = builtIn[0];
  assert.deepEqual(texts("#crew .crew h3"), PACK_CREW.map((id) => guild.crew[id].name), "the Tour's seven cards, in the app's order");
  assert.deepEqual([...doc.querySelectorAll("#crew .crew .mark")].map((el) => el.getAttribute("data-who")), [...PACK_CREW]);
  assert.deepEqual(texts("#crew [data-pack]"), builtIn.map((p) => p.name), "the picker offers every pack");
  // Each pack in turn: the chapter's names and marks are that pack's, as the code has them.
  const drawn = new Set<string>();
  for (const pack of builtIn) {
    doc.querySelector<HTMLElement>(`[data-pack="${pack.id}"]`)!.click();
    assert.deepEqual(texts("#crew .crew h3"), PACK_CREW.map((id) => pack.crew[id].name), `${pack.name}'s names`);
    assert.deepEqual(texts('#crew [data-pack][aria-pressed="true"]'), [pack.name]);
    assert.equal(doc.querySelector("[data-pack-about]")!.textContent, pack.about);
    const marks = [...doc.querySelectorAll("#crew .crew .mark svg")].map((svg) => svg.innerHTML);
    assert.deepEqual(marks, PACK_CREW.map((id) => f.packs.find((p) => p.id === pack.id)!.marks[id]), `${pack.name}'s marks`);
    for (const m of marks) { assert.match(m, /^<(path|circle|rect|ellipse|g)\b/, "a mark is a line drawing"); drawn.add(m); }
  }
  assert.ok(drawn.size > 70, `each pack draws its own crew (${drawn.size} different marks of 84)`);
  // The picker changes the crew chapter and nothing else.
  assert.deepEqual(texts(".rail a"), CONTENT.tour.chapters.map((_, i) => doc.querySelectorAll(".chapter h2")[i].textContent));
  assert.match(doc.querySelector("#run .outline")!.textContent!, /Ask, plan, quests, report/);
  // The Promo page's row is the same seven from the same table, with the Guild's names and marks.
  const promo = opened(site.promo.html);
  assert.deepEqual(promo.errors, []);
  assert.deepEqual(promo.texts(".crew-row b"), PACK_CREW.map((id) => guild.crew[id].name));
  assert.deepEqual([...promo.doc.querySelectorAll(".crew-row .mark svg")].map((svg) => svg.innerHTML), PACK_CREW.map((id) => f.packs[0].marks[id]));
  assert.match(promo.doc.querySelector("#crew h2")!.textContent!, /^Seven specialists/);
  // No emoji drawn as an icon anywhere, and no count typed out that the code would contradict.
  for (const page of [site.tour.html, site.promo.html]) {
    assert.doesNotMatch(page, /\p{Extended_Pictographic}/u, "no emoji in a built page");
    assert.doesNotMatch(textOf(page), /\bsix (specialists|crew)\b|\bcrew of six\b/i);
  }
});

test("the colours, the palettes and the fonts are the app's own", () => {
  const style = /<style>([^]*?)<\/style>/.exec(site.promo.html)![1];
  for (const id of PACK_PALETTES) {
    assert.match(site.tour.html, new RegExp(`data-palette-pick="${id}"`), `the ${id} palette has its swatch`);
    if (id !== "camp") assert.match(style, new RegExp(`:root\\[data-palette="?${id}"?\\]\\{[^}]*--accent:#`), `${id}'s colours are in the page`);
  }
  for (const id of PACK_CREW) assert.match(style, new RegExp(`\\[data-who="?${id}"?\\]\\{color:var\\(--c-${id}\\)\\}`));
  assert.match(style, /:root\{[^}]*--bg:#f5efe4/, "the camp's own paper, from tokens.css");
  assert.match(style, /:root\[data-theme="?dark"?\]\{[^}]*--bg:#13110f/);
  assert.match(style, /:root\[data-palette="?harbor"?\]\[data-theme="?dark"?\]\{[^}]*--accent:#63b0f4/);
  // Every colour the stylesheet uses is one the page defines.
  const defined = new Set([...style.matchAll(/(--[\w-]+):/g)].map((m) => m[1]));
  for (const [, name] of style.matchAll(/var\((--[\w-]+)/g)) assert.ok(defined.has(name), `${name} is set`);
  assert.equal(style.match(/@font-face/g)?.length, FACES.length, "the Promo page carries each face once");
  assert.doesNotMatch(site.tour.html, /fonts\.googleapis|fonts\.gstatic/, "and neither page asks anyone else for one");
  assert.ok(f.fontBytes > 40_000 && f.fontBytes < 70_000, `four faces add about 64 KB to a page (${f.fontBytes} bytes): a fifth is a budget to raise on purpose`);
});

test("the Tour is one file that the policy an outpost serves it under lets through whole", async () => {
  assert.deepEqual(refused(SPLASH_CSP, site.tour.html), []);
  // The policy lets a page carry its fonts as data, so the Tour does, each face once, and asks nobody for one.
  assert.equal(mayCarryFonts(SPLASH_CSP), true);
  assert.equal(mayCarryFonts(PARTS_CSP), true);
  assert.equal(site.tour.html.match(/@font-face/g)?.length, FACES.length);
  assert.deepEqual(site.tour.problems, [], "and it is inside the Tour's budget with them");
  assert.deepEqual(refused(PARTS_CSP, site.promo.html), []);
  // The check sees what a policy refuses: under one whose font-src doesn't say data:, each of those fonts.
  const without = SPLASH_CSP.replace(/font-src [^;]*/, "font-src https://fonts.gstatic.com");
  assert.equal(mayCarryFonts(without), false);
  assert.deepEqual(refused(without, site.tour.html).map((r) => r.slice(0, 6)), FACES.map(() => "a font"));
  // And the build goes by the policy: under that one the Tour is built without them, and passes.
  const bare = (await build(CONTENT, without)).tour;
  assert.doesNotMatch(bare.html, /@font-face/);
  assert.deepEqual(refused(without, bare.html), []);
  assert.deepEqual(bare.problems, []);
  // Things the check would catch.
  assert.equal(refused(SPLASH_CSP, '<script src="https://example.com/a.js"></script><img src="shots/a.webp"><iframe src="x"></iframe><form></form><script>fetch("/api/state")</script>').length, 5);
});

test("served by an outpost, the Tour reads the name and the theme pack the server puts in", () => {
  crew.setPack("starship");
  const served = withPack(withOutpost(site.tour.html, "Meltwater"));
  crew.setPack("guild");
  assert.notEqual(served, site.tour.html);
  assert.match(served, /<title>Outpost: Meltwater<\/title>/);
  assert.match(served, /<meta name="outpost" content="Meltwater">/);
  assert.match(served, /<script type="application\/json" id="outpost-pack">\{"id":"starship"[^\n]*<\/script>\n<\/head>/);
  assert.deepEqual(refused(SPLASH_CSP, served), [], "and it still passes its policy");

  const { doc, texts, errors } = opened(served);
  assert.deepEqual(errors, []);
  const ship = PACKS.find((p) => p.id === "starship")!;
  assert.equal(doc.querySelector("[data-outpost]")!.textContent, "Meltwater", "the outpost's name beside the logo");
  assert.equal(doc.querySelector("a[data-brand]")!.getAttribute("href"), "/", "the logo goes back to the outpost");
  assert.equal(doc.querySelector("a[data-brand]")!.getAttribute("title"), "Back to the bridge");
  assert.deepEqual(texts("#crew .crew h3"), PACK_CREW.map((id) => ship.crew[id].name), "a Commander and his crew");
  assert.deepEqual(texts('#crew [data-pack][aria-pressed="true"]'), ["Starship"], "the picker starts on the outpost's pack");
  assert.equal(doc.querySelector("#crew .crew .mark svg")!.innerHTML, f.packs.find((p) => p.id === "starship")!.marks.quartermaster, "drawn the Starship's way");
  const page = doc.querySelector("main")!.textContent!;
  assert.match(page, /Ask, plan, missions, report/, "quests are missions, from top to bottom");
  assert.doesNotMatch(page, /\bquests?\b|\bmission control\b|Quartermaster|\bScout\b/i, "nothing left in the Guild's words");
  assert.deepEqual(texts(".rail a")[2], "The bridge");
  assert.equal(doc.querySelector("#mission-control h2")!.textContent, "The bridge");

  // Opened from the site or from disk, nothing was put in: the Guild's names, and the logo goes to the top of the page.
  const plain = opened(site.tour.html);
  assert.deepEqual(plain.errors, []);
  assert.equal(plain.doc.querySelector("[data-outpost]")!.textContent, "");
  assert.equal(plain.doc.querySelector("a[data-brand]")!.getAttribute("href"), "#");
  assert.deepEqual(plain.texts("#crew .crew h3"), PACK_CREW.map((id) => PACKS[0].crew[id].name));

  // A pack of your own has names and words and no drawings: its crew keeps the Guild's marks, and none of the picker's is on.
  const mine = site.tour.html.replace("</head>", `<script type="application/json" id="outpost-pack">${JSON.stringify({ id: "mine", crew: { scout: { name: "Pathfinder", emoji: "x" } }, words: { quest: "errand", quests: "errands" } })}</script>\n</head>`);
  const own = opened(mine);
  assert.deepEqual(own.errors, []);
  assert.deepEqual(own.texts("#crew .crew h3").slice(0, 2), ["Quartermaster", "Pathfinder"]);
  assert.match(own.doc.querySelector("main")!.textContent!, /Ask, plan, errands, report/);
  assert.equal(own.doc.querySelectorAll("#crew .crew .mark svg")[1].innerHTML, f.packs[0].marks.scout);
  assert.deepEqual(own.texts('#crew [data-pack][aria-pressed="true"]'), []);
});

test("light or dark and the palette are the app's own keys, so the Tour looks like the outpost you came from", () => {
  const { dom, doc } = opened(site.tour.html);
  const root = doc.documentElement, store = dom.window.localStorage;
  assert.equal(root.dataset.theme, "light", "with no choice kept and no system answer, light");
  assert.equal(root.dataset.palette, undefined);
  doc.querySelector<HTMLElement>("[data-toggle-theme]")!.click();
  assert.equal(root.dataset.theme, "dark");
  assert.equal(store.getItem("camp-theme"), "dark");
  assert.equal(doc.querySelector("[data-toggle-theme]")!.textContent, "Light mode", "the button names the side you'd switch to");
  doc.querySelector<HTMLElement>('[data-palette-pick="moss"]')!.click();
  assert.equal(root.dataset.palette, "moss");
  assert.equal(store.getItem("camp-palette-dark"), "moss", "a palette picked in dark is the dark side's");
  assert.equal(store.getItem("camp-palette"), null);
  doc.querySelector<HTMLElement>("[data-toggle-theme]")!.click();
  assert.equal(root.dataset.palette, undefined, "light keeps the camp's own");
  doc.querySelector<HTMLElement>('[data-palette-pick="ochre"]')!.click();
  assert.equal(store.getItem("camp-palette"), "ochre");
  assert.deepEqual([...doc.querySelectorAll('[data-palette-pick][aria-pressed="true"]')].map((b) => b.getAttribute("data-palette-pick")), ["ochre"]);
  doc.querySelector<HTMLElement>('[data-palette-pick="camp"]')!.click();
  assert.equal(store.getItem("camp-palette"), "");
  assert.equal(root.dataset.palette, undefined);
});

test("the install steps are written once and both pages show them", () => {
  for (const page of [site.tour.html, site.promo.html]) {
    const steps = [...page.matchAll(/<li><code>([^<]*)<\/code>/g)].map((m) => textOf(m[1]));
    assert.deepEqual(steps, CONTENT.install.steps.map((s) => s.run));
  }
  assert.match(textOf(site.promo.html), /Five commands to your first outpost\./, "and the heading counts them");
});
