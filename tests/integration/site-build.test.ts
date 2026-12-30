// The Tour, the Promo page and the Films page as scripts/site-build.ts builds them (docs/index.html, docs/landing.html and docs/films.html, from docs/site/):
// the committed files are the ones the source builds, inside their budgets, saying nothing the code
// doesn't; a page carries no font and no picture, and links the ones beside it where an outpost
// serves them and the policy it serves the Tour under lets them through; and the Tour reads the
// outpost's name and theme pack the way the server puts them in, as text and nothing else. And the
// things only some of it has: the run stepped through in chapter 1, a film played in a frame (the
// Tour's two, and the Films page's eight), chapter 8's promises and the five questions.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { enterSandbox } from "../helpers/sandbox.ts";

enterSandbox("site-build");

// jsdom comes with no types and the repo keeps none for it: this is the little of it the test uses.
type Dom = { window: Window & typeof globalThis };
const { JSDOM, VirtualConsole } = (await import("jsdom" as string)) as {
  JSDOM: new (html: string, options: object) => Dom;
  VirtualConsole: new () => { on(event: string, heard: (e: unknown) => void): void };
};

const { build, outOfStep, over, disagrees, BUDGET, CONTENT, PAGES, OUT, FONTS_AT, SHOTS_AT, FILMS_AT } = await import("../../scripts/site-build.ts");
const { facts, webpSize, FACES, ROOT } = await import("../../scripts/site-build/facts.ts");
const { textOf, wordsIn } = await import("../../scripts/site-build/frame.ts");
const { SPLASH_CSP, PARTS_CSP } = await import("../../src/services/outposts/ui-files.service.ts");
const { siteFile, SITE_FONTS, SITE_FILM_CSP } = await import("../../src/services/outposts/site-files.service.ts");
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
// The Tour's pictures, in the order the page shows them, and each one's two files as the page links them.
const TOUR_SHOTS = [
  "ask", "plan", "quests", "run", "next", "whole-sky", "crew-draft", "badges", "conversation", "workbench", "palette", "dictation", "velocity", "read-aloud",
  "memory", "rules", "skills", "constellation", "folders", "tickets", "bug-report", "parallel", "jobs", "pulls", "night", "phone", "star-chart", "chart-outpost", "devices",
];
// The films, by the name each has in docs/films and in docs/shots.
const FILM_NAMES = ["whole-sky", "constellation", "ground-to-sky", "one-ticket", "three-audit-findings", "night-shift", "trail-map", "stars-to-mark"];
const TOUR_FILES = TOUR_SHOTS.flatMap((shot) => [`${shot}-light.webp`, `${shot}-dark.webp`]);

// The Tour's content with one chapter changed, to break something on purpose.
const withChapter = (change: (ch: Content["tour"]["chapters"][number]) => void): Content => {
  const content = structuredClone(CONTENT);
  change(content.tour.chapters[1]);
  return content;
};
const STOP: Stop = { title: "A stop", picture: { shot: "plan", alt: "A plan waiting for an OK." }, what: "What it is.", why: "Why you'd use it.", more: { text: "In full", to: "how-it-works.md#the-crew" } };
const problemsOf = async (content: Content) => { const s = await build(content); return [...s.tour.problems, ...s.promo.problems, ...s.films.problems].join("\n"); };

// What a policy would refuse in a page: everything the page would load or run, held against the
// policy's own words. (A link you follow isn't a load; forms and <base> have their own directives.)
// 'self' is an address with no site of its own in it: the page's own, wherever it's served from.
function refused(policy: string, html: string): string[] {
  const directives = new Map(policy.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources] as const));
  const allowed = (directive: string, url: string) => {
    const sources = directives.get(directive) ?? directives.get("default-src") ?? [];
    return sources.some((s) => (s === "data:" ? url.startsWith("data:") : s === "'self'" ? url !== "" && !/^[a-z][a-z0-9+.-]*:|^\/\/|^\\/i.test(url) : /^https?:/.test(s) && url.startsWith(s)));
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
    const by = tag.startsWith("<img") ? "img-src" : tag.startsWith("<iframe") ? "frame-src" : "";
    if (!by || !allowed(by, src)) no(`<${/<(\w+)/.exec(tag)![1]}>`, src);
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
  // (pretendToBeVisual: the page has animation frames, as any browser's does. The film act asks for one.)
  const dom = new JSDOM(html, { runScripts: "dangerously", url: "http://localhost:4747/splash", virtualConsole, pretendToBeVisual: true });
  const doc = dom.window.document;
  const texts = (sel: string) => [...doc.querySelectorAll(sel)].map((el) => el.textContent ?? "");
  return { dom, doc, errors, texts };
}

test("the built pages are the ones docs/site/ builds, and --check says so when they aren't", (t) => {
  assert.deepEqual(outOfStep(site), [], "the pages in docs/ are out of step with docs/site/: run `npm run site:build`");
  const dir = mkdtempSync(join(tmpdir(), "site-build-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(outOfStep(site, dir), ["docs/index.html", "docs/landing.html", "docs/films.html"], "a page that isn't there is out of step");
  writeFileSync(join(dir, PAGES.tour), site.tour.html);
  writeFileSync(join(dir, PAGES.films), site.films.html);
  writeFileSync(join(dir, PAGES.promo), site.promo.html.replace("Seven", "Six"));
  assert.deepEqual(outOfStep(site, dir), ["docs/landing.html"], "and so is one edited by hand");
});

test("every page is inside its budgets, and says nothing the code doesn't", () => {
  assert.deepEqual(site.tour.problems, []);
  assert.deepEqual(site.promo.problems, []);
  assert.deepEqual(site.films.problems, []);
  // The Tour's words were raised once, when its last five chapters and the FAQ were written, and
  // not past 3,000 (the reasons are beside the number, in scripts/site-build.ts).
  assert.equal(BUDGET.tour.words, 2_750);
  assert.equal(BUDGET.promo.words, 550);
  assert.equal(BUDGET.films.words, 400);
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

test("a page's bytes are the page alone; a picture has a limit of its own, and a page so many of them", async () => {
  // Neither page carries a font or a picture: what's counted is words, styles, marks and script.
  for (const id of ["tour", "promo", "films"] as const) {
    assert.doesNotMatch(site[id].html, /data:(?:font|application\/font|image\/(?:webp|png|jpe?g))|base64,(?:d09GMg|UklGR)/, `${id} carries no font and no picture`);
    assert.equal(site[id].bytes, Buffer.byteLength(site[id].html));
    assert.ok(site[id].bytes > BUDGET[id].bytes * 0.8, `${id}'s byte budget is near what it is (${site[id].bytes} of ${BUDGET[id].bytes}): a budget far over the page holds nothing`);
  }
  assert.ok(BUDGET.tour.bytes <= 105_000 && BUDGET.promo.bytes <= 35_000 && BUDGET.films.bytes <= 30_000);
  // The Promo page's two pictures: the plan over the four beats and Today beside the first reason,
  // both sides of each, each file inside the limit.
  assert.deepEqual(site.promo.measure.pictures.map((p) => [p.shot, p.files.map((x) => x.name)]), [["plan", ["plan-light.webp", "plan-dark.webp"]], ["today", ["today-light.webp", "today-dark.webp"]]]);
  // The Tour's, in the order a reader comes to them: the run's five steps and the film's still in
  // chapter 1, then a picture at every stop (chapter 8 has promises and no picture), with the
  // constellation's still closing chapter 5. Both sides of each. None is still to be taken.
  assert.deepEqual(site.tour.measure.todo, []);
  assert.doesNotMatch(site.tour.html + site.promo.html + site.films.html, /class="todo-shot"|class="tag"/, "and no chapter is an outline");
  assert.deepEqual(site.tour.measure.pictures.map((p) => p.shot), TOUR_SHOTS);
  for (const p of site.tour.measure.pictures) assert.deepEqual(p.files.map((x) => x.name), [`${p.shot}-light.webp`, `${p.shot}-dark.webp`]);
  for (const file of [...site.promo.measure.pictures, ...site.tour.measure.pictures].flatMap((p) => p.files)) {
    assert.equal(file.bytes, readFileSync(join(ROOT, "docs/shots", file.name)).length);
    assert.ok(file.bytes <= BUDGET.promo.pictureBytes);
  }
  assert.equal(BUDGET.tour.pictureBytes, 150_000);
  assert.equal(BUDGET.tour.pictures, BUDGET.tour.stops + BUDGET.tour.steps + 2, "a picture a stop, one a step of the run, and a still for each of the Tour's two films");
  // Every screenshot kept today is inside the limit, so any of them can be named.
  for (const shot of [...TOUR_SHOTS, "today"]) for (const side of ["light", "dark"] as const) assert.ok(f.shot(shot, side)!.bytes <= BUDGET.tour.pictureBytes, `${shot}-${side}`);
  // Over either: the build says which picture, or how many.
  const { measure, bytes } = site.promo;
  const heavy = { ...measure, pictures: [{ shot: "plan", files: [{ name: "plan-light.webp", bytes: 150_001 }, { name: "plan-dark.webp", bytes: 150_000 }] }] };
  assert.deepEqual(over("promo", heavy, bytes), ["The picture docs/shots/plan-light.webp is 150,001 bytes, over its budget of 150,000."]);
  const plan = measure.pictures[0].files[0], under = Math.max(...measure.pictures.flatMap((p) => p.files).map((x) => x.bytes).filter((n) => n < plan.bytes));
  assert.deepEqual(over("promo", measure, bytes, { ...BUDGET.promo, pictureBytes: plan.bytes - 1 }).filter((line) => line.includes(plan.name)), [`The picture docs/shots/plan-light.webp is ${plan.bytes.toLocaleString("en-US")} bytes, over its budget of ${(plan.bytes - 1).toLocaleString("en-US")}.`]);
  assert.ok(under < plan.bytes);
  const many = { ...measure, pictures: Array.from({ length: BUDGET.promo.pictures + 1 }, () => measure.pictures[0]) };
  assert.deepEqual(over("promo", many, bytes), ["The Promo page has 5 pictures, over its budget of 4."]);
  // And the build itself counts them: a picture at every stop of a chapter, the same shot or not.
  const two = await build(withChapter((ch) => { for (const st of ch.stops) st.picture = { shot: "run", alt: "A run in an outpost, three at work at once." }; }));
  assert.deepEqual(two.tour.measure.pictures.map((p) => p.shot), TOUR_SHOTS.map((shot) => (shot === "crew-draft" || shot === "badges" ? "run" : shot)));
  assert.deepEqual(two.tour.problems, []);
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
  const pictured = (picture: Stop["picture"]) => problemsOf(withChapter((ch) => { ch.stops[0].picture = picture; }));
  assert.match(await pictured({ shot: "no-such-shot", alt: "A picture that was never taken, for the test." }), /docs\/shots has no no-such-shot-light\.webp or no-such-shot-dark\.webp/);
  assert.match(await pictured({ shot: "chart", alt: "The star chart has a dark side and no light one." }), /docs\/shots has no chart-light\.webp \(/);
  assert.match(await pictured({ shot: "../brand/outpost", alt: "A picture from another folder isn't one of the Tour's." }), /docs\/shots has no /);
  assert.match(await pictured({ shot: "plan", alt: "Too short." }), /the picture's alt text should say what it shows/);
  assert.equal(await pictured({ shot: "chart", only: "dark", alt: "The star chart, which has only a dark side, shown on both." }), "");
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
  assert.deepEqual(texts(".rail li:not(.q) a"), CONTENT.tour.chapters.map((_, i) => doc.querySelectorAll(".chapter h2")[i].textContent));
  assert.deepEqual([...doc.querySelectorAll(".rail li.q a")].map((a) => [a.getAttribute("href"), a.textContent]), [["#faq", doc.querySelector("#faq h2")!.textContent]], "and one row for the questions, after the chapters");
  assert.match(doc.querySelector("#run .steps")!.textContent!, /Quests set out/);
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
  // The fonts are the app's own files, linked from the folder beside the page: each face once, and
  // exactly the ones an outpost serves there.
  assert.deepEqual([...f.fonts].sort(), [...SITE_FONTS].sort(), "the build links the fonts an outpost serves, all of them and no other");
  assert.equal(FACES.length, SITE_FONTS.length);
  for (const page of [site.tour.html, site.promo.html]) {
    const faces = [.../<style>([^]*?)<\/style>/.exec(page)![1].matchAll(/@font-face\{[^}]*src:url\(([^)]*)\) format\("woff2"\)\}/g)].map((m) => m[1]);
    assert.deepEqual(faces, f.fonts.map((file) => `${FONTS_AT}${file}`));
    assert.equal(page.match(/@font-face/g)?.length, FACES.length);
    assert.doesNotMatch(page, /<link\b[^>]*rel="stylesheet"|@import|url\(\s*["']?(?:https?:)?\/\//, "and neither page asks anyone else for one");
  }
  for (const file of f.fonts) assert.deepEqual(readFileSync(join(ROOT, "ui/src/styles/fonts", file)).subarray(0, 4).toString("latin1"), "wOF2", `${file} is the app's own font file`);
});

// The Tour as built: chapters 1 to 4 have their pictures, light and dark.
const pictured = site.tour.html;

test("the policy an outpost serves the Tour under lets through the page, its fonts and its pictures, and nothing else", () => {
  assert.deepEqual(refused(SPLASH_CSP, site.tour.html), []);
  // The Promo page is the public site's, and no outpost serves it. It asks for nothing the Tour
  // may not: its film is framed from the folder beside it, as the Tour's is once Play is pressed.
  assert.deepEqual(refused(SPLASH_CSP, site.promo.html), []);
  // What they link is all they'd ask anyone for: under a policy that allows no request at all
  // (the Parts Catalog's), exactly the fonts, each picture's two sides and the film's frame are refused.
  assert.deepEqual(refused(PARTS_CSP, site.tour.html).map((r) => r.replace(/: .*\//, " ")), [...TOUR_FILES.map((file) => `<img> ${file}`), ...f.fonts.map((file) => `a font ${file}`)]);
  assert.deepEqual(refused(PARTS_CSP, site.promo.html).map((r) => r.replace(/: .*\//, " ")), ["<iframe> ground-to-sky.html?embed", "<img> plan-light.webp", "<img> plan-dark.webp", "<img> today-light.webp", "<img> today-dark.webp", ...f.fonts.map((file) => `a font ${file}`)]);
  // The Films page is served under the same policy (/films), and asks for nothing it refuses either.
  assert.deepEqual(refused(SPLASH_CSP, site.films.html), []);
  // A font comes from the outpost and from nowhere else: not written into the page, and not from
  // another host (the two font hosts the policy once named left it with the old Tour, the last page that asked them).
  assert.match(SPLASH_CSP, /; style-src 'unsafe-inline'; font-src 'self'; /);
  assert.doesNotMatch(SPLASH_CSP, /https?:|font-src[^;]*data:/);
  assert.deepEqual(refused(SPLASH_CSP, '<link rel="stylesheet" href="https://fonts.example.com/css2?family=X"><style>@font-face{font-family:X;src:url(https://fonts.example.com/s/x.woff2)}</style>').length, 2);
  assert.deepEqual(refused(SPLASH_CSP, '<style>@font-face{font-family:X;src:url(data:font/woff2;base64,d09GMg) format("woff2")}</style>'), ["a font: data:font/woff2;base64,d09GMg"]);
  // The one frame it lets through is one of the outpost's own, which is what a film is. Every other
  // page an outpost serves answers frame-ancestors 'none' and stays out of it (ui-files.service.test.ts);
  // a film answers 'self' (site-files.service.test.ts). No other site's page is framed.
  assert.match(SPLASH_CSP, /; frame-src 'self';/);
  assert.equal(SPLASH_CSP.match(/'self'/g)?.length, 3, "its own fonts, pictures and frames, and nothing else of its own");
  assert.deepEqual(refused(SPLASH_CSP, '<iframe src="films/whole-sky.html?embed"></iframe><iframe src="/films/whole-sky.html?embed"></iframe>'), []);
  assert.deepEqual(refused(SPLASH_CSP, '<iframe src="https://example.com/films/whole-sky.html"></iframe><iframe src="//example.com/"></iframe><iframe src="data:text/html,x"></iframe>').length, 3);
  assert.match(SITE_FILM_CSP, /frame-ancestors 'self'$/);
  // Things the check would catch: a script, a stylesheet, a form or a request from anywhere, the
  // outpost's own address included, and a font, a picture or a frame from anywhere else.
  const not = (html: string) => refused(SPLASH_CSP, html).length;
  assert.equal(not('<script src="https://example.com/a.js"></script><script src="/assets/index.js"></script><script src="a.js"></script>'), 3);
  assert.equal(not('<link rel="stylesheet" href="/assets/index.css"><link rel="stylesheet" href="site.css">'), 2);
  assert.equal(not('<iframe src="https://example.com/"></iframe><form></form><script>fetch("/api/state")</script><video src="/shots/a.webp"></video>'), 4);
  assert.equal(not('<img src="https://example.com/a.webp"><img src="//example.com/a.webp"><style>@font-face{src:url(https://example.com/a.woff2)}</style>'), 3);
  assert.equal(not('<img src="shots/a.webp"><img src="/shots/a.webp"><img src="data:image/webp;base64,UklGR"><style>@font-face{src:url(fonts/a.woff2)}</style>'), 0);
});

test("a page's fonts and pictures are where it says, in each of the three places it's read", () => {
  const linked = (html: string) => [
    ...[...html.matchAll(/<img\b[^>]*\ssrc="([^"]*)"/g)].map((m) => m[1]),
    ...[.../<style>([^]*?)<\/style>/.exec(html)![1].matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]),
  ];
  assert.equal(OUT, "docs");
  assert.deepEqual(PAGES, { tour: "index.html", promo: "landing.html", films: "films.html" }, "the live pages' own files");
  assert.equal(existsSync(join(ROOT, "docs/next")), false, "and the folder they were built into while they were being written is gone");
  assert.deepEqual([FONTS_AT, SHOTS_AT, FILMS_AT], ["fonts/", "shots/", "films/"], "the folders beside the pages in docs/");
  const links = { tour: linked(pictured), promo: linked(site.promo.html) };
  assert.deepEqual(links.tour, [...TOUR_FILES.map((file) => `shots/${file}`), ...f.fonts.map((file) => `fonts/${file}`)]);
  assert.deepEqual(links.promo, ["shots/plan-light.webp", "shots/plan-dark.webp", "shots/today-light.webp", "shots/today-dark.webp", ...f.fonts.map((file) => `fonts/${file}`)]);
  for (const src of [...links.tour, ...links.promo]) {
    const name = src.split("/").at(-1)!, folder = name.endsWith(".webp") ? "shots" : "fonts";
    // Served by an outpost at /splash: the address is one the outpost answers, with that very file.
    const served = new URL(src, "http://localhost:4747/splash");
    assert.equal(served.pathname, `/${folder}/${name}`);
    assert.equal(served.origin, "http://localhost:4747", "the outpost's own address: 'self'");
    const file = siteFile(served.pathname);
    assert.ok(file, `an outpost serves ${served.pathname}`);
    assert.deepEqual(file.body, readFileSync(join(ROOT, folder === "shots" ? "docs/shots" : "ui/src/styles/fonts", name)));
    assert.equal(file.type, folder === "shots" ? "image/webp" : "font/woff2");
    // The Films page is /films there, and its pictures and fonts are in the same two folders.
    assert.equal(new URL(src, "http://localhost:4747/films").pathname, `/${folder}/${name}`);
    // On the public site, where the Promo page is /, the Tour is /about and the Films page /films: the same two folders beside them.
    for (const at of ["https://outpostmae.app/", "https://outpostmae.app/about", "https://outpostmae.app/films"]) assert.equal(new URL(src, at).href, `https://outpostmae.app/${folder}/${name}`);
    // Opened from disk: the pictures are there. The fonts aren't (there is no docs/fonts: they are
    // the app's own, in ui/src/styles/fonts, with no second copy), so the page is set in the reader's own.
    assert.equal(existsSync(resolve(ROOT, OUT, src)), folder === "shots", `${src} from ${OUT}/`);
  }
  // A page links another by its file's name, which is right from docs/ as it stands. An outpost
  // points those at /splash and /films as it serves a page (ui-files.service.test.ts), and
  // scripts/site.sh at /about and /films as it stages one (site-deploy.test.ts).
  const pages = (html: string) => [...new Set([...html.matchAll(/href="([a-z]+\.html)(?:#[a-z-]+)?"/g)].map((m) => m[1]))];
  assert.deepEqual({ tour: pages(site.tour.html), promo: pages(site.promo.html), films: pages(site.films.html) }, { tour: [PAGES.films], promo: [PAGES.tour], films: [PAGES.tour] });
  for (const file of Object.values(PAGES)) assert.ok(existsSync(join(ROOT, OUT, file)), `${OUT}/${file} is there`);
});

test("a live page takes no stand-in: a picture still to take or a chapter in outline stops the build", async () => {
  // While the pages were being written a stop could say what its picture would show and a chapter
  // could stand as an outline. Both are refused now, in words that say what to do.
  const todo = await build(withChapter((ch) => { ch.stops[0].picture = { todo: "the crew dialog, open" }; }));
  assert.match(todo.tour.problems.join("\n"), /Chapter 2 \(crew\), the stop "[^"]+": its picture is still to take \("the crew dialog, open"\)\. Take it with `npm run site:shots`/);
  const outline = await build(withChapter((ch) => { ch.outline = [{ title: "Later", line: "What it will cover." }]; }));
  assert.match(outline.tour.problems.join("\n"), /Chapter 2 \(crew\) is still in outline\. Write its stops and take `outline` out/);
  // The pages as they stand have neither, and nothing else wrong with them: they'd be written.
  for (const id of ["tour", "promo", "films"] as const) assert.deepEqual(site[id].problems, [], id);
  assert.deepEqual([site.tour.measure.todo, site.tour.measure.parts.filter((p) => p.stub)], [[], []]);
});

test("every screenshot kept is one a page, the README or a doc shows", () => {
  // docs/shots is what the public site and an outpost serve from, so a picture nothing shows any
  // more is taken out with the stop that showed it. (scripts/site.sh puts up only the ones the
  // three pages name; the README and the docs show theirs on GitHub.)
  const shown = new Map<string, string[]>();
  const sources = [...Object.values(PAGES).map((file) => `docs/${file}`), "README.md", ...readdirSync(join(ROOT, "docs")).filter((name) => name.endsWith(".md")).map((name) => `docs/${name}`)];
  for (const source of sources) {
    for (const [, name] of readFileSync(join(ROOT, source), "utf8").matchAll(/(?<![a-z0-9.-])shots\/([a-z0-9-]+\.webp)/g)) shown.set(name, [...(shown.get(name) ?? []), source]);
  }
  const kept = readdirSync(join(ROOT, "docs/shots")).sort();
  assert.deepEqual(kept.filter((name) => !shown.has(name)), [], "a file in docs/shots that nothing shows: take it out, or show it");
  assert.deepEqual([...shown.keys()].filter((name) => !kept.includes(name)), [], "and nothing shows a picture that isn't there");
  // The three pages show every picture but the two the docs alone do.
  const onPages = kept.filter((name) => shown.get(name)!.some((source) => source.endsWith(".html")));
  assert.deepEqual(kept.filter((name) => !onPages.includes(name)), ["chart-dark.webp", "orbit-dark.webp"]);
});

test("a picture is written with its size, loaded when it's come to, and shown light or dark with the page", () => {
  const { doc, dom } = opened(site.promo.html);
  const imgs = [...doc.querySelectorAll<HTMLImageElement>("#beats figure.shot img")];
  assert.deepEqual(imgs.map((i) => [i.className, i.getAttribute("src")]), [["for-light", "shots/plan-light.webp"], ["for-dark", "shots/plan-dark.webp"]]);
  for (const img of imgs) {
    const size = webpSize(readFileSync(join(ROOT, "docs/shots", img.getAttribute("src")!.split("/").at(-1)!)))!;
    assert.deepEqual([img.getAttribute("width"), img.getAttribute("height")], [String(size.width), String(size.height)], "the file's own size, read from it");
    assert.deepEqual([size.width, size.height], [2720, 1700]);
    assert.equal(img.getAttribute("loading"), "lazy");
    assert.match(img.alt, /^An outpost's page in the browser\. You asked for research and a write-up/);
  }
  assert.equal(doc.querySelector("#beats figure.shot figcaption")!.textContent, "A demo outpost, with made-up content.");
  assert.deepEqual([...doc.querySelectorAll("figure.shot")].map((fig) => fig.closest("section")!.id), ["beats", "why"], "one over the four beats, one beside the first reason");
  assert.ok(doc.querySelector("#beats")!.compareDocumentPosition(doc.querySelector("#crew")!) & 4, "the four beats come before the crew");
  // The side that isn't the page's isn't drawn (so a browser doesn't load it), and the page's own
  // light and dark control swaps them.
  const shown = () => imgs.map((i) => dom.window.getComputedStyle(i).display !== "none");
  assert.equal(doc.documentElement.dataset.theme, "light");
  assert.deepEqual(shown(), [true, false]);
  doc.querySelector<HTMLElement>("[data-toggle-theme]")!.click();
  assert.equal(doc.documentElement.dataset.theme, "dark");
  assert.deepEqual(shown(), [false, true]);
  doc.querySelector<HTMLElement>("[data-toggle-theme]")!.click();
  assert.deepEqual(shown(), [true, false]);
  // One side only is one picture, shown on both.
  assert.equal(webpSize(Buffer.from("not a picture at all, whatever its name says")), null);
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
  assert.match(page, /Missions set out/, "quests are missions, from top to bottom");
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
  assert.match(own.doc.querySelector("main")!.textContent!, /Errands set out/);
  assert.equal(own.doc.querySelectorAll("#crew .crew .mark svg")[1].innerHTML, f.packs[0].marks.scout);
  assert.deepEqual(own.texts('#crew [data-pack][aria-pressed="true"]'), []);
});

test("what an outpost puts in the page (its name, its pack's names and words) is only ever text: never markup, a style or an address", (t) => {
  // A pack of your own, with names and words that try: a tag, a quote that would end an attribute,
  // a url( for a stylesheet, a script's end. They are as long as a name may be.
  const hostile = {
    name: 'Mine <img src=/shots/x>',
    crew: {
      quartermaster: { name: 'Qm<img src=/api/state>' }, scout: { name: 'Sc" onerror="alert(1)' }, scribe: { name: "Scr</script><b>bold</b>" },
      artificer: { name: "Art url(/api/state)" }, warden: { name: "War<svg onload=x()>" }, wizard: { name: "Wiz'><i>it</i>" }, surveyor: { name: "Sur&lt;u&gt;vey&amp;" },
    },
    words: { crew: 'cr"><b>ew</b>', quest: "url(/shots/q.webp)", quests: "<i>quests</i>", camp: "ca</style>mp", expedition: "<a href=/>ex</a>", hq: '"><img src=/api/x onerror=x()>' },
  };
  const made = crew.addPack(hostile);
  t.after(() => { crew.setPack("guild"); crew.removePack(made.id); });
  crew.setPack(made.id);
  const served = withPack(withOutpost(pictured, 'Melt<b>"\'w</b> url(/x)'));
  crew.setPack("guild");
  // The names really did get as far as the page, as they were typed.
  const json = /<script type="application\/json" id="outpost-pack">([^\n]*)<\/script>\n<\/head>/.exec(served)![1];
  const sent = JSON.parse(json) as { id: string; crew: Record<string, { name: string }>; words: Record<string, string> };
  assert.equal(sent.crew.quartermaster.name, hostile.crew.quartermaster.name);
  assert.equal(sent.crew.scout.name, hostile.crew.scout.name);
  assert.equal(sent.words.quest, hostile.words.quest);
  assert.equal(sent.words.hq, hostile.words.hq);
  assert.doesNotMatch(json, /</, "and the block they travel in can't be ended from inside");
  // What the server wrote differs from the built page in three places and no other: the title, the
  // name's meta and that block.
  const bare = (html: string) => html.replace(/<title>[^<]*<\/title>/, "").replace(/<meta name="outpost" content="[^"]*">/, "").replace(/<script type="application\/json" id="outpost-pack">[^\n]*<\/script>\n/, "");
  assert.ok(bare(served) === bare(pictured), "the served page is the built page everywhere else");
  // (Compared as short strings: a failure here shouldn't print the page.)
  assert.equal(/<title>([^<]*)<\/title>/.exec(served)![1], "Outpost: Meltb&#39;wb urlx", "the outpost's name is letters, figures and a few marks by the time it's written, and those escaped");
  assert.equal(/<meta name="outpost" content="([^"]*)">/.exec(served)![1], "Meltb&#39;wb urlx");
  assert.deepEqual(refused(SPLASH_CSP, served), []);

  // In the page, once its script has dressed it: the same elements as the page with no pack put in
  // (and the one block), the same addresses and styles, and the names there to read as text.
  const plain = opened(pictured), own = opened(served);
  assert.deepEqual(own.errors, []);
  const tags = (doc: Document) => [...doc.querySelectorAll("*")].map((el) => el.tagName).join(" ");
  assert.equal(tags(own.doc), tags(plain.doc).replace(/ BODY /, " SCRIPT BODY "), "no element came from a name");
  const reaching = (doc: Document) => [...doc.querySelectorAll("*")].flatMap((el) => [...el.attributes].filter((a) => /^(src|srcset|href|style|action|data|poster|on.*)$/.test(a.name) && !el.matches("a[data-brand]")).map((a) => `${el.tagName} ${a.name}=${a.value}`));
  assert.deepEqual(reaching(own.doc), reaching(plain.doc), "no address, style or handler came from a name");
  assert.equal(own.doc.querySelector("a[data-brand]")!.getAttribute("href"), "/", "the logo goes to the outpost, and nowhere a name says");
  assert.deepEqual([...own.doc.querySelectorAll("style")].map((el) => el.textContent), [...plain.doc.querySelectorAll("style")].map((el) => el.textContent));
  assert.deepEqual([...own.doc.querySelectorAll("img")].map((i) => i.getAttribute("src")), TOUR_FILES.map((file) => `shots/${file}`));
  assert.deepEqual(own.texts("#crew .crew h3"), PACK_CREW.map((id) => hostile.crew[id].name), "each name, read back letter for letter");
  assert.equal(own.doc.querySelector("#mission-control h2")!.textContent, hostile.words.hq[0].toUpperCase() + hostile.words.hq.slice(1));
  assert.match(own.doc.querySelector("main")!.textContent!, /url\(\/shots\/q\.webp\)|<i>quests<\/i>/, "its words are in the page as words");
  assert.equal(own.doc.querySelector("a[data-brand]")!.getAttribute("title"), `Back to ${hostile.words.hq}`);
  assert.equal(own.doc.querySelector("[data-outpost]")!.children.length, 0);
  assert.equal(own.doc.querySelector("[data-outpost]")!.textContent, own.doc.querySelector<HTMLMetaElement>('meta[name="outpost"]')!.content);
  // And with nothing of the app's checks in the way: the same block written by hand, as raw as JSON allows.
  const raw = pictured.replace("</head>", `<script type="application/json" id="outpost-pack">${JSON.stringify({ id: '"><img src=x>', crew: { scout: { name: '<img src="/api/state" onerror="alert(1)">' } }, words: { quest: "</p><iframe src=/>", quests: "url(javascript:alert(1))", hq: "javascript:alert(1)" } }).replace(/</g, "\\u003c")}</script>\n</head>`);
  const byHand = opened(raw);
  assert.deepEqual(byHand.errors, []);
  assert.equal(tags(byHand.doc), tags(own.doc));
  assert.deepEqual(reaching(byHand.doc), reaching(plain.doc));
  assert.equal(byHand.texts("#crew .crew h3")[1], '<img src="/api/state" onerror="alert(1)">');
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

test("the run in chapter 1 reads whole as a list, and steps through with buttons and the arrow keys", async () => {
  const run = CONTENT.tour.chapters[0], titles = ["Ask", "Approve the plan", "Quests set out", "Reports come home", "One next step"];
  assert.equal(run.id, "run");
  // As built, before any script: five steps in order, each a heading, a line or two and its picture.
  const bare = new JSDOM(site.tour.html, {}).window.document;
  const items = [...bare.querySelectorAll("#run [data-run] > ol.steps > li")];
  assert.deepEqual(items.map((li) => li.querySelector("h3")!.textContent), titles);
  for (const li of items) {
    assert.ok(li.querySelector(".say p")!.textContent!.length > 60, "what is happening, in a line or two");
    assert.equal(li.querySelectorAll("figure.shot img").length, 2, "what you see, light and dark");
    assert.equal(li.querySelector("button"), null);
    assert.equal(li.hasAttribute("aria-current"), false, "none is marked open: all five are read");
  }
  assert.deepEqual([...bare.querySelectorAll("#run .steps img.for-light")].map((i) => i.getAttribute("src")), ["ask", "plan", "quests", "run", "next"].map((shot) => `shots/${shot}-light.webp`));
  assert.equal(bare.querySelector("#run .run")!.classList.contains("live"), false);
  assert.match(/<style>([^]*?)<\/style>/.exec(site.tour.html)![1], /\.ctl\{display:none\}/, "Back and Next aren't shown until the script makes them work");
  // Its words are counted: each step inside its budget, all of them in the chapter's and the page's.
  const part = site.tour.measure.parts[0];
  assert.deepEqual(part.steps!.map((st) => st.title), run.steps!.map((st) => st.title));
  for (const st of part.steps!) assert.ok(st.words > 10 && st.words <= BUDGET.tour.stepWords, `${st.title}: ${st.words} words`);
  assert.ok(part.words >= part.steps!.reduce((n, st) => n + st.words, 0));
  assert.deepEqual([BUDGET.tour.steps, BUDGET.tour.stepWords, BUDGET.promo.steps], [5, 40, 0]);
  const long = structuredClone(CONTENT);
  long.tour.chapters[0].steps![1].line += " and so on".repeat(20);
  long.tour.chapters[0].steps!.push(long.tour.chapters[0].steps![0]);
  const said = (await build(long)).tour.problems.join("\n");
  assert.match(said, /The step "Approve the plan" \(run\) is \d+ words, over its budget of 40\./);
  assert.match(said, /The chapter "run" has 6 steps, over its budget of 5\./);

  // With the script: one step open, its heading a button that says so, and the others' pictures not drawn.
  const { doc, dom, errors, texts } = opened(site.tour.html);
  assert.deepEqual(errors, []);
  const live = doc.querySelector<HTMLElement>("#run [data-run]")!, steps = [...live.querySelectorAll<HTMLElement>(".steps > li")];
  const picks = steps.map((li) => li.querySelector<HTMLButtonElement>("h3 > button")!);
  const back = live.querySelector<HTMLButtonElement>("[data-back]")!, next = live.querySelector<HTMLButtonElement>("[data-next]")!, count = live.querySelector<HTMLElement>("[data-at]")!;
  const at = () => ({ open: steps.findIndex((li) => li.getAttribute("aria-current") === "step"), said: picks.map((b) => b.getAttribute("aria-expanded")).indexOf("true"), count: count.textContent, drawn: steps.map((li) => dom.window.getComputedStyle(li.querySelector("figure")!).display !== "none").join() });
  const only = (n: number) => ({ open: n, said: n, count: `${n + 1} of 5`, drawn: steps.map((_, i) => i === n).join() });
  assert.ok(live.classList.contains("live"));
  assert.deepEqual(texts("#run .steps h3 .t"), titles, "a heading keeps its own words");
  assert.deepEqual(texts("#run .steps h3 .n"), ["1", "2", "3", "4", "5"]);
  for (const [i, b] of picks.entries()) assert.equal(doc.getElementById(b.getAttribute("aria-controls")!), steps[i].querySelector("figure"), "each button names the picture it shows");
  assert.equal(steps.filter((li) => li.getAttribute("aria-current")).length, 1);
  assert.equal(count.getAttribute("aria-live"), "polite");
  assert.deepEqual(at(), only(0));
  assert.equal(back.disabled, true);
  // By mouse: Next, a heading, Back.
  next.click();
  assert.deepEqual(at(), only(1));
  assert.equal(back.disabled, false);
  picks[3].click();
  assert.deepEqual(at(), only(3));
  back.click();
  assert.deepEqual(at(), only(2));
  // By keyboard, from a heading: the arrows step and the keyboard goes with them; Home and End go to the ends.
  const key = (k: string, from: HTMLElement, more: object = {}) => { from.focus(); return from.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); };
  assert.equal(key("ArrowRight", picks[2]), false, "the key is the stepper's: the page doesn't scroll");
  assert.deepEqual(at(), only(3));
  assert.equal(doc.activeElement, picks[3]);
  key("ArrowLeft", picks[3]); key("ArrowUp", picks[2]);
  assert.deepEqual(at(), only(1));
  key("ArrowDown", picks[1]);
  assert.deepEqual(at(), only(2));
  key("End", picks[2]);
  assert.deepEqual(at(), only(4));
  assert.equal(doc.activeElement, picks[4]);
  assert.equal(next.textContent, "Again");
  key("ArrowRight", picks[4]);
  assert.deepEqual(at(), only(4), "the arrows stop at the ends");
  key("Home", picks[4]);
  assert.deepEqual(at(), only(0));
  key("ArrowLeft", picks[0]);
  assert.deepEqual(at(), only(0));
  // A key held with another is the browser's, and one pressed outside the run is nobody's.
  assert.equal(key("ArrowRight", picks[0], { altKey: true }), true);
  key("ArrowRight", doc.querySelector<HTMLElement>("#crew [data-pack]")!);
  assert.deepEqual(at(), only(0));
  // From Next the arrows step and the keyboard stays where it is; Next on the last step starts again.
  key("End", next);
  assert.equal(doc.activeElement, next);
  next.click();
  assert.deepEqual(at(), only(0));
  assert.equal(next.textContent, "Next");
  // A click on a step's words opens it too.
  steps[2].querySelector<HTMLElement>(".say")!.click();
  assert.deepEqual(at(), only(2));
});

test("a film in the Tour is a still and a link until Play is pressed, then the film's own page in a frame", async () => {
  const reel = CONTENT.tour.chapters[0].film!;
  assert.deepEqual([reel.file, reel.title, reel.length, reel.still.shot], ["whole-sky.html", "The whole sky", "1:26", "whole-sky"]);
  // As built: no frame anywhere in the page, so nothing of the film is loaded by opening it.
  assert.doesNotMatch(site.tour.html, /<iframe\b/);
  const bare = new JSDOM(site.tour.html, {}).window.document;
  const fig = bare.querySelector("#run > figure.reel[data-reel]")!;
  assert.equal(bare.querySelector("#run")!.lastElementChild, fig, "the film closes the chapter");
  // Its still, light and dark, with what the film shows said once, on what holds the two.
  const still = fig.querySelector('.screen > .still[role="img"]')!, words = still.getAttribute("aria-label")!;
  assert.ok(words.length > 300, "what the film shows, for a reader who can't see it");
  assert.match(words, /^An animated film of Outpost, a minute and a half long\./);
  assert.doesNotMatch(words, /[<>{}]| [,.]/, "said as plain words");
  assert.deepEqual([...still.querySelectorAll("img")].map((i) => [i.className, i.getAttribute("src"), i.getAttribute("alt"), i.getAttribute("width"), i.getAttribute("height"), i.getAttribute("loading")]),
    [["for-light", "shots/whole-sky-light.webp", "", "2560", "1440", "lazy"], ["for-dark", "shots/whole-sky-dark.webp", "", "2560", "1440", "lazy"]]);
  const longer = structuredClone(CONTENT); longer.tour.chapters[0].film!.said += " And more is said of it here.";
  assert.equal(wordsIn(`<p>${words}</p>`) > 80 && (await build(longer)).tour.measure.words === site.tour.measure.words, true, "and, like a picture's alt, not counted as the page's words");
  // Play is a link to the film's own page: all it is with the script off.
  const link = fig.querySelector<HTMLAnchorElement>(".screen > a[data-play]")!;
  assert.equal(link.getAttribute("href"), `${FILMS_AT}whole-sky.html`);
  assert.equal(link.textContent, "Play the film1:26");
  assert.equal(link.hasAttribute("role"), false);
  assert.match(fig.querySelector("figcaption")!.textContent!, /^The whole sky\. The same loop on film/);
  // That address is one an outpost answers with the film itself under the film's own policy, the
  // public site has at /films/, and the page finds beside it on disk.
  for (const address of [link.getAttribute("href")!, `${link.getAttribute("href")}?embed=reel`]) {
    const served = new URL(address, "http://localhost:4747/splash");
    assert.deepEqual([served.origin, served.pathname], ["http://localhost:4747", "/films/whole-sky.html"]);
    const file = siteFile(served.pathname)!;
    assert.deepEqual([file.type, file.policy], ["text/html; charset=utf-8", SITE_FILM_CSP]);
    assert.deepEqual(file.body, readFileSync(join(ROOT, "docs/films/whole-sky.html")));
    for (const at of ["https://outpostmae.app/", "https://outpostmae.app/about"]) assert.equal(new URL(address, at).pathname, "/films/whole-sky.html");
  }
  assert.ok(existsSync(resolve(ROOT, OUT, link.getAttribute("href")!)));
  // Every film knows how to stand in a frame: the stage over its own transport bar, saying when
  // it's ready and taking the page's side and its Play.
  for (const name of FILM_NAMES) {
    const film = readFileSync(join(ROOT, "docs/films", `${name}.html`), "utf8");
    assert.match(film, /\[\?&\]embed(?:=reel)?\(\?:/, `${name} reads the frame's mode from its address`);
    assert.match(film, /film: 'ready'/, `${name} says when it's ready`);
    assert.match(film, /film === 'play'/, `${name} plays when the page says`);
    assert.match(film, /film === 'theme'/, `${name} takes the page's side`);
  }

  // With the script: a button, and still no frame until it's pressed.
  const { doc, dom, errors } = opened(site.tour.html);
  assert.deepEqual(errors, []);
  const live = doc.querySelector<HTMLElement>("#run .reel")!, play = live.querySelector<HTMLAnchorElement>("a[data-play]")!;
  assert.equal(play.getAttribute("role"), "button");
  assert.equal(doc.querySelector("iframe"), null);
  doc.querySelector<HTMLElement>("[data-toggle-theme]")!.click(); // nothing to tell yet
  assert.equal(doc.querySelector("iframe"), null);
  assert.equal(play.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true })), false, "the press is the page's: the link isn't followed");
  const frames = [...doc.querySelectorAll("iframe")];
  assert.equal(frames.length, 1);
  const frame = frames[0];
  assert.equal(frame.parentElement, live.querySelector(".screen"));
  assert.deepEqual([frame.getAttribute("src"), frame.getAttribute("sandbox"), frame.title], ["films/whole-sky.html?embed=reel", "allow-scripts", "The whole sky"]);
  assert.deepEqual([live.classList.contains("loading"), live.classList.contains("playing")], [true, false]);
  play.click();
  play.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
  assert.equal(doc.querySelectorAll("iframe").length, 1, "pressed again, still the one frame");
  // The film is shown once it says it's ready, and only the film in that frame can say so.
  const tell = (source: unknown, data: unknown) => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data, source: source as MessageEventSource }));
  tell(dom.window, { film: "ready" });
  tell(frame.contentWindow, "ready");
  tell(frame.contentWindow, { film: "theme", theme: "dark" });
  assert.equal(live.classList.contains("playing"), false);
  // What the page says back: its side, and, this first time only, to play. That one message is
  // why a reader who asked for less motion presses Play once, on the page, and not again in the film.
  const told: unknown[] = [];
  frame.contentWindow!.postMessage = ((m: unknown) => { told.push(m); }) as Window["postMessage"];
  tell(frame.contentWindow, { film: "ready", dur: 86 });
  assert.deepEqual([live.classList.contains("loading"), live.classList.contains("playing")], [false, true]);
  const side = { film: "theme", theme: doc.documentElement.dataset.theme ?? null };
  assert.equal(JSON.stringify(told), JSON.stringify([side, { film: "play" }]));
  tell(frame.contentWindow, { film: "ready", dur: 86 });
  assert.equal(JSON.stringify(told.slice(2)), JSON.stringify([side]), "said again, it is told the side and not to play: a film paused since stays paused");
  const shows = (el: Element) => dom.window.getComputedStyle(el).display !== "none";
  assert.deepEqual([shows(live.querySelector(".still")!), shows(play), dom.window.getComputedStyle(frame).visibility], [false, false, "visible"]);
  assert.equal(live.innerHTML.includes("86"), false, "nothing the film sends is written into the page");

  // A film the outpost doesn't serve, one with nothing said of it, or a length that isn't one: the build says so.
  const wrong = async (change: (r: NonNullable<Content["tour"]["chapters"][number]["film"]>) => void) => { const c = structuredClone(CONTENT); change(c.tour.chapters[0].film!); return (await build(c)).tour.problems.join("\n"); };
  assert.match(await wrong((r) => { r.file = "no-such-film.html"; }), /no-such-film\.html isn't a film in docs\/films that an outpost serves/);
  assert.match(await wrong((r) => { r.file = "../index.html"; }), /isn't a film in docs\/films/);
  assert.match(await wrong((r) => { r.said = "A film."; }), /the film's description should say what it shows/);
  assert.match(await wrong((r) => { r.length = "86 seconds"; }), /its length is minutes and seconds/);
  assert.match(await wrong((r) => { r.still = { shot: "no-such-still" }; }), /docs\/shots has no no-such-still-light\.webp/);
  assert.match(await wrong((r) => { r.line = "The Scout stars in it."; }), /"Scout" is a crew member's name typed out/);
});

test("the Promo page opens on its film: framed from beside it, said in words for who can't see it, with a way past", () => {
  const { doc, errors } = opened(site.promo.html);
  assert.deepEqual(errors, []);
  const act = doc.querySelector<HTMLElement>("main > section#top.film[data-film]")!;
  assert.equal(doc.querySelector("main")!.firstElementChild, act, "the film is the page's first act");
  // The film is its own file in docs/films, framed bare, from the folder beside the page, which is
  // /films/ on the public site, where the page is /.
  const frame = act.querySelector("iframe")!, file = CONTENT.promo.sections[0].film!.file;
  assert.equal(FILMS_AT, "films/");
  assert.equal(frame.getAttribute("src"), `${FILMS_AT}${file}?embed`);
  assert.ok(existsSync(resolve(ROOT, OUT, FILMS_AT, file)), "the film is there");
  assert.equal(new URL(`films/${file}?embed`, "https://outpostmae.app/").pathname, `/films/${file}`);
  // Nobody tabs into the frame or hears it read: the stage round it is one picture with the film in words.
  assert.deepEqual([frame.getAttribute("tabindex"), frame.getAttribute("aria-hidden")], ["-1", "true"]);
  const stage = frame.parentElement!;
  assert.equal(stage.getAttribute("role"), "img");
  assert.match(stage.getAttribute("aria-label")!, /^A film that follows one ask through Outpost.* all seven of the crew under it\.$/);
  assert.equal(act.querySelector(".caps")!.getAttribute("aria-hidden"), "true", "the captions are the film's, and the description says them");
  // The line, the sentence and the two ways on are the page's own words, there without the script.
  assert.equal(act.querySelector("h1")!.textContent, "Your outpost. Your crew. Your call.");
  assert.deepEqual([...act.querySelectorAll<HTMLAnchorElement>(".acts a")].map((a) => [a.textContent, a.getAttribute("href")]), [["Get Outpost, free", "#get"], ["Take the Tour", PAGES.tour]]);
  // The act is as tall as the scroll that plays the film only once the film's captions are in the
  // page, which film.ts writes when the film says it's ready: a film that never loads leaves one
  // screen to scroll past, as the page without its script does, and so does less motion asked for.
  const sheet = /<style>([^]*?)<\/style>/.exec(site.promo.html)![1];
  assert.match(sheet, /html\.js \.film:has\(\.cap\)\{height:1000vh\}/);
  assert.match(sheet, /@media ?\(prefers-reduced-motion: ?reduce\)\{html\.js \.film:has\(\.cap\)\{height:auto\}/);
  assert.doesNotMatch(sheet, /\.film\{[^}]*height:1000vh/, "and never for the section alone");
  assert.equal(act.querySelectorAll(".cap").length, 0, "the built page has no captions in it");
  const skip = act.querySelector<HTMLAnchorElement>("a.skip")!;
  assert.equal(skip.textContent, "Skip the film");
  assert.equal(doc.querySelector(skip.getAttribute("href")!), act.nextElementSibling);
  assert.equal(doc.querySelector<HTMLAnchorElement>(`footer a[href="${FILMS_AT}${file}"]`)!.textContent, "The film");
  // Its other half: the film says what it holds and takes a time and a side, as film.ts expects.
  const film = readFileSync(join(ROOT, "docs/films", file), "utf8");
  for (const word of ["film: 'ready'", "m.film === 'hello'", "m.film === 'seek'", "m.film === 'theme'"]) assert.ok(film.includes(word), `the film still has ${word}`);
  // Where it stops: after the last of the seven names is whole (the film's "mark" beat + 8.5 s),
  // before the camera dives back in for the loop.
  const beat = (name: string) => Number(new RegExp(`\\b${name}: ([\\d.]+)`).exec(/const T = \{[^}]*\}/.exec(film)![0])![1]);
  const stop = Number(/const END_AFTER_MARK = ([\d.]+);/.exec(readFileSync(join(ROOT, "docs/site/film.ts"), "utf8"))![1]);
  assert.ok(stop >= 8.5 && beat("mark") + stop < beat("dive") - 1, `the film stops ${stop}s after its mark (${beat("mark")}), and dives at ${beat("dive")}`);
});

test("the film's captions are written in the page as text, from the frame and nowhere else", () => {
  const { doc, dom, errors } = opened(site.promo.html);
  const frame = doc.querySelector("iframe")!, caps = () => [...doc.querySelectorAll(".film .cap")];
  const say = (data: unknown, source: unknown) => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data, source: source as MessageEventSource }));
  const ready = { film: "ready", dur: 80, beats: { mark: 62.6 }, caps: [{ a: 1, b: 4, eb: "THE ASK", l: ["One ask", '<img src="/api/state" onerror="alert(1)">'] }, { a: 5, b: 8, eb: "<b>THE PLAN</b>", l: ["It waits."] }] };
  // Not from the film's frame, or not what the film says: nothing is written.
  say(ready, dom.window);
  say({ film: "ready", beats: {}, caps: "no" }, frame.contentWindow);
  say({ ...ready, caps: [{ a: 1, b: 2, eb: 3, l: [] }] }, frame.contentWindow);
  assert.equal(caps().length, 0);
  say(ready, frame.contentWindow);
  assert.deepEqual(caps().map((c) => c.textContent), ['01THE ASKOne ask<img src="/api/state" onerror="alert(1)">', "02<b>THE PLAN</b>It waits."]);
  assert.equal(doc.querySelectorAll(".film .cap img, .film .cap p b").length, 0, "what the film sends is never markup");
  // And once is all: a second answer adds nothing.
  say(ready, frame.contentWindow);
  assert.equal(caps().length, 2);
  assert.deepEqual(errors, []);
});

test("the Promo page is whole: four beats, three reasons, a head a shared link unfolds from, and nothing still to come", () => {
  const { doc } = opened(site.promo.html), text = (sel: string) => [...doc.querySelectorAll(sel)].map((el) => el.textContent);
  assert.deepEqual([...doc.querySelectorAll("main > section")].map((sec) => sec.id), ["top", "beats", "crew", "why", "get"]);
  assert.deepEqual(text("#beats .beats h3"), ["Ask", "Approve", "The crew works", "You decide"]);
  assert.match(doc.querySelector("#beats h2")!.textContent!, /Four beats/, "and the heading counts them");
  assert.deepEqual(text("#why h3"), ["It keeps going while you're away.", "It remembers.", "It's still your call."]);
  assert.equal(doc.querySelectorAll("#why .ticks li").length, 4);
  // The first ask it suggests is addressed to the Quartermaster: outside a project a message with no @ is a plain chat with a model, with no plan and no crew (send.service.ts).
  assert.match(site.promo.html, /<p class="caption">First ask: @quartermaster research /);
  assert.equal(site.promo.measure.parts.every((p) => !p.stub), true);
  assert.doesNotMatch(site.promo.html, /class="[^"]*\b(?:stub|todo)\b/);
  // The head: what a search result and a link's preview show, with the card that's kept in docs/.
  const meta = (sel: string) => doc.head.querySelector(sel)?.getAttribute("content");
  assert.equal(doc.title, "Outpost: your crew of Claude agents");
  assert.match(meta('meta[name="description"]')!, /^Outpost is a crew of Claude agents on your own machine\./);
  assert.equal(meta('meta[property="og:title"]'), "Outpost: your outpost, your crew, your call");
  for (const said of [doc.title, meta('meta[name="description"]')!, meta('meta[property="og:title"]')!, meta('meta[property="og:description"]')!]) assert.doesNotMatch(said, /[{}<]/, "words, with every name filled in");
  assert.equal(meta('meta[property="og:image"]'), "https://outpostmae.app/og.png");
  assert.ok(existsSync(join(ROOT, "docs/og.png")));
  assert.equal(meta('meta[name="twitter:card"]'), "summary_large_image");
  assert.deepEqual([...doc.head.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute("content")), ["#f5efe4", "#13110f"], "the page's own ground, light and dark");
  assert.match(doc.head.querySelector('link[rel="icon"]')!.getAttribute("href")!, /^data:image\/svg\+xml/);
});

test("the install steps are written once and both pages show them", () => {
  for (const page of [site.tour.html, site.promo.html]) {
    const steps = [...page.matchAll(/<li><code>([^<]*)<\/code>/g)].map((m) => textOf(m[1]));
    assert.deepEqual(steps, CONTENT.install.steps.map((s) => s.run));
  }
  assert.match(textOf(site.promo.html), /Five commands to your first outpost\./, "and the heading counts them");
  // The Node they ask for is the one package.json asks for: the lowest release it takes on 22 and on 24, named whole.
  const engines: string = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).engines.node;
  const lowest = [...engines.matchAll(/\^(\d+\.\d+)\.(\d+)/g)].map((m) => (m[2] === "0" ? m[1] : `${m[1]}.${m[2]}`));
  assert.deepEqual(lowest, ["22.22.2", "24.15"]);
  assert.equal(CONTENT.install.needs[0], `Node ${lowest.map((v) => `${v}+`).join(" or ")}, with npm`);
  for (const page of [site.tour.html, site.promo.html]) assert.ok(page.includes(`<li>${CONTENT.install.needs[0]}</li>`));
});

test("the README says what the pages say: the same install steps, the same crew, and links that land", () => {
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  // Its first block of commands is the install steps, in order (each may have a note after it).
  const block = /## Install and first run[^]*?```bash\n([^]*?)```/.exec(readme)![1];
  assert.deepEqual(block.trim().split("\n").map((line) => line.replace(/\s+#.*$/, "")), CONTENT.install.steps.map((s) => s.run), "docs/site/install.ts and the README's first run are the same commands");
  // The crew it names is the app's, all of them, by the names a new outpost has (the Guild's).
  const words = /## Words you'll meet\n\n([^\n]*)/.exec(readme)![1], guild = f.packs[0];
  for (const id of f.crew) assert.match(words, new RegExp(`\\b${guild.crew[id].name}\\b`), `the README names the ${guild.crew[id].name}`);
  assert.equal(f.crew.length, 7);
  assert.doesNotMatch(readme, /\b(?:six|five) (?:specialists|agents|crew)|Test Pilot/i);
  // Where it sends a reader: the public pages by their addresses, and the built files by their paths.
  for (const address of ["https://outpostmae.app/about", "https://outpostmae.app/films", "https://outpostmae.app"]) assert.ok(readme.includes(`(${address})`), address);
  for (const [, file] of readme.matchAll(/\]\((docs\/[a-z-]+\.html)\)/g)) assert.ok((Object.values(PAGES) as string[]).includes(file.slice(5)) && existsSync(join(ROOT, file)), `${file} is one of the built pages`);
  assert.match(readme, /`docs\/site\/`/, "and it says where they are written");
});

test("the Tour is whole: nine chapters written, the constellation closing chapter 5, four promises in chapter 8, five questions, and a way to the films", async () => {
  const { doc, errors, texts } = opened(site.tour.html);
  assert.deepEqual(errors, []);
  assert.deepEqual(CONTENT.tour.chapters.map((ch) => ch.id), ["run", "crew", "mission-control", "talk", "memory", "code", "away", "your-call", "outposts"]);
  assert.deepEqual(site.tour.measure.parts.map((p) => [p.id, p.stub, p.stops.length, p.promises?.length ?? 0]),
    [["run", false, 0, 0], ["crew", false, 2, 0], ["mission-control", false, 3, 0], ["talk", false, 3, 0], ["memory", false, 3, 0], ["code", false, 4, 0], ["away", false, 4, 0], ["your-call", false, 0, 4], ["outposts", false, 3, 0]]);
  assert.ok(site.tour.measure.parts.reduce((n, p) => n + p.stops.length, 0) <= 23, "the promises stand where four stops would");

  // Chapter 5 ends on its film: the constellation, a still and Play like chapter 1's.
  const reel = CONTENT.tour.chapters[4].film!;
  assert.deepEqual([reel.file, reel.title, reel.length, reel.still.shot], ["constellation.html", "The constellation", "0:39", "constellation"]);
  const fig = doc.querySelector("#memory > figure.reel[data-reel]")!;
  assert.equal(doc.querySelector("#memory")!.lastElementChild, fig);
  assert.equal(fig.querySelector("a[data-play]")!.getAttribute("href"), `${FILMS_AT}constellation.html`);
  assert.match(fig.querySelector('.still[role="img"]')!.getAttribute("aria-label")!, /^An animated film of an outpost's memory drawn as a night sky\./);
  assert.deepEqual([...doc.querySelectorAll("figure.reel[data-reel]")].map((r) => r.parentElement!.id), ["run", "memory"], "the Tour plays two films, and links the rest");
  // The two play apart: a press on one frames that film only.
  (fig.querySelector("a[data-play]") as HTMLElement).click();
  assert.deepEqual([...doc.querySelectorAll("iframe")].map((x) => [x.getAttribute("src"), x.closest("section")!.id]), [["films/constellation.html?embed=reel", "memory"]]);

  // Chapter 8: four promises, a shape of their own. A title, a sentence or two, at most three
  // short lines and one link into docs/safety.md, and no picture.
  const promises = [...doc.querySelectorAll("#your-call .promises > .promise")];
  assert.deepEqual(promises.map((p) => p.querySelector("h3")!.textContent), ["Your secrets stay put", "It asks first", "The web is information", "Budgets hold"]);
  assert.equal(doc.querySelectorAll("#your-call .stop, #your-call img, #your-call .todo-shot").length, 0);
  for (const p of promises) {
    assert.ok(p.querySelectorAll("li").length <= BUDGET.tour.promiseLines);
    assert.match(p.querySelector("a.more")!.getAttribute("href")!, /\/docs\/safety\.md(#[a-z0-9-]+)?$/);
  }
  assert.equal(CONTENT.tour.chapters[7].promises!.length, BUDGET.tour.promises);
  // What the first promise says of a command's environment is what docs/safety.md says: an approved command works as the GitHub account the outpost chose, so neither page says that no command is given a sign-in or a variable named like a secret.
  assert.match(readFileSync(join(ROOT, "docs/safety.md"), "utf8"), /The GitHub account the outpost chose is the one thing given besides, to a command outside the sandbox/);
  assert.match(promises[0].querySelector("p")!.textContent!, /Model keys and sign-ins stay out of every command's environment, except your chosen GitHub account and any you let through\.$/);
  assert.doesNotMatch(textOf(site.promo.html), /no command gets/);
  const more = async (change: (c: Content) => void) => { const c = structuredClone(CONTENT); change(c); return (await build(c)).tour.problems.join("\n"); };
  const long = Array.from({ length: BUDGET.tour.promiseWords + 1 }, () => "word").join(" ");
  assert.match(await more((c) => { c.tour.chapters[7].promises![0].text = long; }), /The promise "Your secrets stay put" \(your-call\) is \d+ words, over its budget of 70\./);
  assert.match(await more((c) => { c.tour.chapters[7].promises![0].lines = ["one", "two", "three", "four"]; }), /The promise "Your secrets stay put" \(your-call\) has 4 lines, over its budget of 3\./);
  assert.match(await more((c) => { c.tour.chapters[7].promises!.push(c.tour.chapters[7].promises![0]); }), /The Tour has 5 promises, over its budget of 4\./);
  assert.match(await more((c) => { c.tour.chapters[7].promises![0].more = { text: "In full", to: "safety.md#no-such-heading" }; }), /safety\.md/);

  // The questions: five, after the last chapter, each an answer of two or three sentences, and the
  // one a reader with Claude Code comes with is among them.
  assert.equal(doc.querySelector("main")!.lastElementChild, doc.querySelector("section#faq"));
  // (An answer's own words: the link some end on is a way out, not a sentence.)
  const asked = texts("#faq dt"), answers = [...doc.querySelectorAll("#faq dd")].map((dd) => { const own = dd.cloneNode(true) as Element; own.querySelector("a")?.remove(); return own.textContent!.trim(); });
  assert.equal(asked.length, 5);
  assert.equal(asked[0], "Outpost or Claude Code?");
  for (const a of answers) assert.ok([2, 3].includes(a.split(/(?<=[.?])\s+/).length), `two or three sentences: ${a}`);
  assert.deepEqual(site.tour.measure.faq!.map((q) => q.q), asked);
  assert.ok(site.tour.measure.faq!.every((q) => q.words <= BUDGET.tour.faqWords));
  assert.match(await more((c) => { c.tour.faq.entries.pop(); }), /The Tour has 4 questions, and its budget is 5\./);
  assert.match(await more((c) => { c.tour.faq.entries[0].a = long; }), /over its budget of 50\./);
  // No question's heading is a stop's: the FAQ doesn't say a stop again.
  const titles = new Set(texts(".stop h3, .promise h3").map((x) => x.toLowerCase()));
  for (const q of asked) assert.equal(titles.has(q.toLowerCase()), false);

  // The films: the foot links the Films page, and so do the chapters a film belongs to, at the film.
  assert.equal(doc.querySelector('footer a[href="films.html"]')!.textContent, "Films");
  assert.deepEqual([...doc.querySelectorAll('main a[href^="films.html"]')].map((a) => [a.closest("section")!.id, a.getAttribute("href")]), [["code", "films.html#one-ticket"], ["away", "films.html#night-shift"]]);
  for (const a of doc.querySelectorAll('a[href^="films.html"]')) {
    const id = a.getAttribute("href")!.split("#")[1];
    if (id) assert.ok(new JSDOM(site.films.html, {}).window.document.getElementById(id)?.matches("figure.reel"), `the Films page has #${id}`);
  }
  assert.match(await more((c) => { c.tour.chapters[5].close!.more = { text: "Watch", to: "films#no-such-film" }; }), /no-such-film/);
});

test("the Films page plays all eight films, each a still and a link until Play is pressed", () => {
  assert.equal(PAGES.films, "films.html");
  const { doc, dom, errors, texts } = opened(site.films.html);
  assert.deepEqual(errors, []);
  // Every film an outpost serves, once each, the Tour's two first.
  const reels = [...doc.querySelectorAll<HTMLElement>("main figure.reel[data-reel]")];
  assert.deepEqual(reels.map((r) => r.id), FILM_NAMES);
  assert.deepEqual(reels.map((r) => `${r.id}.html`).sort(), [...f.films].sort(), "all of docs/films that an outpost serves, and nothing else");
  assert.deepEqual([...doc.querySelectorAll("main section.films")].map((sec) => [sec.id, sec.querySelectorAll("figure.reel").length]), [["in-the-tour", 2], ["the-others", 6]]);
  assert.match(doc.querySelector("main .lede")!.textContent!, /^Eight short films/);
  // The Tour's two are the same films it plays, said in the same words.
  const tour = new JSDOM(site.tour.html, {}).window.document;
  for (const id of ["whole-sky", "constellation"]) {
    const here = doc.querySelector(`#${id} .still`)!.getAttribute("aria-label");
    assert.equal(here, tour.querySelector(`a[data-play][href$="${id}.html"]`)!.parentElement!.querySelector(".still")!.getAttribute("aria-label"));
  }
  // Each: its still, both sides, taken from the film's own page; what it shows in words; its length; a line.
  assert.deepEqual(site.films.measure.pictures.map((p) => p.shot), FILM_NAMES);
  for (const r of reels) {
    const said = r.querySelector('.still[role="img"]')!.getAttribute("aria-label")!;
    assert.ok(said.length > 150 && !/[<>{}]/.test(said), `${r.id}: what the film shows, for a reader who can't see it`);
    assert.deepEqual([...r.querySelectorAll("img")].map((i) => [i.getAttribute("src"), i.getAttribute("alt"), i.getAttribute("width"), i.getAttribute("height"), i.getAttribute("loading")]),
      [[`shots/${r.id}-light.webp`, "", "2560", "1440", "lazy"], [`shots/${r.id}-dark.webp`, "", "2560", "1440", "lazy"]]);
    for (const side of ["light", "dark"] as const) {
      const shot = f.shot(r.id, side)!;
      assert.ok(shot.bytes <= BUDGET.films.pictureBytes, `${r.id}-${side}`);
      assert.deepEqual(webpSize(readFileSync(join(ROOT, "docs/shots", `${r.id}-${side}.webp`))), { width: 2560, height: 1440 });
    }
    const link = r.querySelector<HTMLAnchorElement>("a[data-play]")!;
    assert.equal(link.getAttribute("href"), `${FILMS_AT}${r.id}.html`);
    assert.match(link.textContent!, /^Play the film\d:\d\d$/);
    assert.ok(existsSync(resolve(ROOT, OUT, link.getAttribute("href")!)));
    assert.equal(siteFile(`/films/${r.id}.html`)!.policy, SITE_FILM_CSP);
    assert.ok(r.querySelector("figcaption")!.textContent!.length > 60);
  }
  // A film's length is its own: the DUR (or the loop) its page plays to.
  for (const r of reels) {
    const film = readFileSync(join(ROOT, "docs/films", `${r.id}.html`), "utf8");
    const sum = /\bPRE = (\d+), MAIN = (\d+), DUR = PRE \+ MAIN\b/.exec(film); // the whole sky: the star chart, then the film proper
    const dur = sum ? Number(sum[1]) + Number(sum[2]) : Number(/\b(?:DUR|LOOP)\s*=\s*([\d.]+)/.exec(film)?.[1]);
    const [m, sec] = r.querySelector("a[data-play] span")!.textContent!.split(":").map(Number);
    assert.ok(Math.abs(m * 60 + sec - dur) < 1, `${r.id} runs ${dur}s and the page says ${m}:${sec}`);
  }
  // Nothing of a film is loaded by opening the page; a press frames that film and no other.
  assert.equal(doc.querySelector("iframe"), null);
  assert.doesNotMatch(site.films.html, /<iframe\b/);
  reels[3].querySelector<HTMLElement>("a[data-play]")!.click();
  reels[5].querySelector<HTMLElement>("a[data-play]")!.click();
  assert.deepEqual([...doc.querySelectorAll("iframe")].map((x) => [x.getAttribute("src"), x.getAttribute("sandbox"), x.closest("figure")!.id]),
    [["films/one-ticket.html?embed=reel", "allow-scripts", "one-ticket"], ["films/night-shift.html?embed=reel", "allow-scripts", "night-shift"]]);
  const ready = (frame: HTMLIFrameElement) => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { film: "ready" }, source: frame.contentWindow as unknown as MessageEventSource }));
  ready(doc.querySelector<HTMLIFrameElement>("#night-shift iframe")!);
  assert.deepEqual([reels[3].classList.contains("playing"), reels[5].classList.contains("playing")], [false, true], "each film answers for itself");
  // The page asks for nothing the Tour may not, under the policy an outpost would serve it with.
  assert.deepEqual(refused(SPLASH_CSP, site.films.html), []);
  assert.deepEqual(refused(PARTS_CSP, site.films.html).map((r) => r.replace(/: .*\//, " ")), [...FILM_NAMES.flatMap((n) => [`<img> ${n}-light.webp`, `<img> ${n}-dark.webp`]), ...f.fonts.map((file) => `a font ${file}`)]);
  // It carries its own rules and the film's script, and none of the Tour's or the Promo page's.
  assert.doesNotMatch(site.films.html, /data-pack|\.rail\b|\.promises\b|film-act/);
  // Its way back: the Tour beside it, by a link that goes where the Tour's file goes.
  assert.deepEqual([...doc.querySelectorAll(`a[href="${PAGES.tour}"]`)].map((a) => a.textContent), ["Tour", "Tour"]);
  assert.deepEqual(texts("main h2"), ["The two in the Tour", "The others"]);
  // Inside its budget, with the number near the page.
  assert.deepEqual(over("films", site.films.measure, site.films.bytes), []);
  assert.match(over("films", site.films.measure, site.films.bytes, { ...BUDGET.films, pictures: 7 }).join(), /The Films page has 8 pictures, over its budget of 7\./);
});
