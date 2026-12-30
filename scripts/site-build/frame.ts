// The frame of the Tour, the Promo page and the Films page: the html round what docs/site/ says. A page is one file
// with its stylesheet, its marks and its script in it, and two kinds of file beside it that it
// links: its fonts and its screenshots. That is all the policy an outpost serves the Tour under
// lets it ask for (SPLASH_CSP, src/services/outposts/ui-files.service.ts), with one more: a film
// from the folder beside it (docs/films), put in a frame. The Tour frames one when its Play is
// pressed (the frame is made by reel.ts, so the built page has none in it); the Promo page, which
// no outpost serves, opens on one.
// The Films page is every film that way: eight stills, each framed when its Play is pressed.
// The classes here are docs/site/site.css's, with tour.css's, promo.css's or films.css's (and
// reel.css's where a film is played); what the page then does is docs/site/site.ts, with
// stepper.ts, reel.ts and dressing.ts on the Tour, film.ts on the Promo page and reel.ts on the
// Films page.
import { fill, many } from "../../src/services/crew/wordfill.service.ts";
import { counted, named } from "../../docs/site/said.ts";
import type { Chapter, CrewLines, Faq, Film, Films, Install, Link, Picture, Pledge, Promo, Reason, Reel, Section, Step, Stop, Tour } from "../../docs/site/shape.ts";
import type { Facts } from "./facts.ts";

export const REPO = "https://github.com/rameden/the-outpost";
export const SITE = "https://outpostmae.app";

export type Content = { tour: Tour; promo: Promo; films: Films; crew: CrewLines; pickerNote: string; install: Install };
// What a built page holds, for the budgets (scripts/site-build.ts). A picture is one place the page
// shows a screenshot, with the file or two it loads there (light and dark).
export type Measure = {
  words: number;
  parts: { id: string; words: number; stub: boolean; stops: { title: string; words: number; bullets: number }[]; steps?: { title: string; words: number }[]; promises?: { title: string; words: number; lines: number }[] }[];
  pictures: { shot: string; files: { name: string; bytes: number }[] }[];
  faq?: { q: string; words: number }[];   // the Tour's questions, each with its answer's words
  todo?: string[];                         // pictures still to take: what each should show
};
// What a page links beside it: the folders its screenshots and its film are in, as the page would
// write them ("shots/", "films/").
// tourAt and filmsPageAt: the Tour's and the Films page's own files, beside whichever page links them.
export type Assets = { css: string; js: string; shotsAt: string; filmsAt: string; tourAt: string; filmsPageAt: string };
export type Built = { html: string; measure: Measure; problems: string[] };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// What a reader reads in a piece of the page: no drawings, no buttons, no "still to take" notes, no "in outline" tags.
export const textOf = (html: string) => html.replace(/<(svg|script|style|button)\b[^]*?<\/\1>/g, " ").replace(/<(div|span) class="(?:todo-shot|tag)">[^]*?<\/\1>/g, " ")
  .replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
export const wordsIn = (html: string) => (textOf(html).match(/\S*[\p{L}\p{N}]\S*/gu) ?? []).length;

// Marked-up words as an attribute's: the tags gone and nothing put where they were.
const plain = (html: string) => textOf(html.replace(/<\/?span\b[^>]*>/g, ""));

const alt = (names: string[]) => names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|");

// Says the content's text as html: the {braces} filled from the code, `code` and [[keys]] marked up.
// In the Tour each of the pack's words and names is a span the page's script can say again in
// another pack; the Promo page is only ever the Guild's, so there they're plain text.
export class Scribe {
  readonly problems: string[] = [];
  readonly anchors: { to: string; where: string }[] = [];
  readonly pictures: Measure["pictures"] = [];
  private readonly guild;
  private readonly typedWord: RegExp;
  private readonly typedName: RegExp;
  private readonly typedOther: RegExp;
  tourAt = "";                 // where a link to "tour" goes: set by the page that may make one
  filmsAt = "";                // where a link to "films" goes (the Films page), and the films it has a place for
  filmIds: readonly string[] = [];
  readonly todo: string[] = []; // pictures still to take

  constructor(private readonly facts: Facts, private readonly counts: Record<string, number>, private readonly dressed: boolean) {
    const g = this.guild = facts.packs[0], w = g.words;
    this.typedWord = new RegExp(`\\b(${alt([w.crew, w.quest, w.quests, w.camp, many(w.camp), w.expedition, many(w.expedition), w.hq])})\\b`, "i");
    this.typedName = new RegExp(`\\b(${alt([...Object.values(g.crew).map((c) => c.name), ...facts.packs.flatMap((p) => Object.values(p.crew).flatMap((c) => c.was ?? []))])})\\b`);
    this.typedOther = new RegExp(`\\b(?:[Tt]he|[Aa]n?) (${alt(facts.packs.slice(1).flatMap((p) => Object.values(p.crew).map((c) => c.name)))})\\b`);
  }

  say(text: string, where: string): string {
    const typed = text.replace(/\{[^}]*\}|`[^`]*`/g, " ");
    const word = this.typedWord.exec(typed), name = this.typedName.exec(typed) ?? this.typedOther.exec(typed);
    if (word) this.problems.push(`${where}: "${word[1]}" is one of the theme pack's words. Write {${word[1].toLowerCase() === this.guild.words.hq ? "hq" : word[1]}}, so an outpost on another pack reads its own.`);
    if (name) this.problems.push(`${where}: "${name[1]}" is a crew member's name typed out. Write their handle, as {@scout} or {the @scout}, so the name comes from src/shared/packs.ts.`);
    return text.split(/(\{[^}]*\}|`[^`]+`|\[\[[^\]]+\]\])/).map((part) => {
      if (/^`.+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
      if (/^\[\[.+\]\]$/.test(part)) return `<kbd>${esc(part.slice(2, -2))}</kbd>`;
      if (/^\{.*\}$/.test(part)) return this.filled(part, where);
      return esc(part);
    }).join("");
  }

  private filled(token: string, where: string): string {
    const who = /^\{(?:(the|The|a|A) )?@([a-z]+)\}$/.exec(token), count = /^\{#([A-Za-z]+)\}$/.exec(token), pack = /^\{pack ([\w-]+)\}$/.exec(token);
    if (who) {
      const n = (this.guild.crew as Record<string, { name: string; bare?: boolean }>)[who[2]];
      if (!n) { this.problems.push(`${where}: ${token} names a crew member the code doesn't have (src/shared/packs.ts lists ${this.facts.crew.join(", ")}).`); return ""; }
      const said = esc(named(n, who[1]));
      return this.dressed ? `<span data-n="${who[2]}"${who[1] ? ` data-f="${who[1]}"` : ""}>${said}</span>` : said;
    }
    if (count) {
      const n = this.counts[count[1].toLowerCase()];
      if (n === undefined) { this.problems.push(`${where}: ${token} isn't something the build counts (${Object.keys(this.counts).map((k) => `{#${k}}`).join(", ")}).`); return ""; }
      const said = counted(n);
      return /^[A-Z]/.test(count[1]) ? said[0].toUpperCase() + said.slice(1) : said;
    }
    if (pack) {
      const p = this.facts.packs.find((x) => x.id === pack[1]);
      if (!p) this.problems.push(`${where}: ${token} names a theme pack the code doesn't have (src/shared/packs.ts has ${this.facts.packs.map((x) => x.id).join(", ")}).`);
      return esc(p?.name ?? "");
    }
    const said = fill(this.guild.words, token);
    if (said === token) { this.problems.push(`${where}: ${token} isn't one of the things in braces the build fills in (docs/site/shape.ts lists them).`); return ""; }
    return this.dressed ? `<span data-w="${esc(token.slice(1, -1))}">${esc(said)}</span>` : esc(said);
  }

  // Where a link goes: a heading in the reference (checked to be there), a place on this page
  // (checked once the page is whole), or a full address.
  href(link: Link, where: string): string {
    const doc = /^([\w-]+\.md)(?:#([\w-]+))?$/.exec(link.to);
    if (doc) {
      if (!this.facts.heading(doc[1], doc[2] ?? "")) this.problems.push(`${where}: the link "${link.to}" goes to a file or heading that isn't in docs/.`);
      return `${REPO}/blob/main/docs/${link.to}`;
    }
    if (link.to.startsWith("#")) { this.anchors.push({ to: link.to.slice(1), where }); return link.to; }
    if (link.to === "tour" && this.tourAt) return esc(this.tourAt);
    const film = /^films(?:#([a-z0-9-]+))?$/.exec(link.to);
    if (film && this.filmsAt) {
      if (film[1] && !this.filmIds.includes(film[1])) this.problems.push(`${where}: the link "${link.to}" names a film the Films page doesn't have (docs/site/films.ts has ${this.filmIds.join(", ")}).`);
      return esc(this.filmsAt + (film[1] ? `#${film[1]}` : ""));
    }
    if (!/^https:\/\//.test(link.to)) this.problems.push(`${where}: the link "${link.to}" isn't a file in docs/, a place on the page (#…)${this.tourAt ? ', the Tour ("tour")' : ""}${this.filmsAt ? ', the Films page ("films", "films#night-shift")' : ""} or a full https address.`);
    return esc(link.to);
  }
  link(link: Link, where: string, cls = ""): string {
    return `<a${cls ? ` class="${cls}"` : ""} href="${this.href(link, where)}">${this.say(link.text, where)}</a>`;
  }
}

// ---------- The pieces ----------
const mark = (f: Facts, id: string, dressed: boolean) =>
  `<span class="mark" data-who="${id}"${dressed ? ` data-mark="${id}"` : ""} aria-hidden="true"><svg viewBox="0 0 24 24">${(f.packs[0].marks as Record<string, string>)[id]}</svg></span>`;

// A picture: a screenshot linked from the folder beside the page, with its size written in (so the
// page keeps its shape while one loads) and loaded when the reader comes to it. With a light and a
// dark side, both are in the page and site.css shows the one for the side the page is on; the
// other isn't drawn, so it isn't loaded until the reader switches.
// A screenshot's <img>s (one, or a light and a dark), counted as one of the page's pictures.
// (alt "": the picture's words are said once on what holds its two sides, as a film's still's are.)
function shown(f: Facts, s: Scribe, p: { shot: string; alt: string; only?: "light" | "dark" }, where: string, shotsAt: string): string {
  const sides = (p.only ? [p.only] : ["light", "dark"] as const).map((side) => ({ side, shot: f.shot(p.shot, side) }));
  const missing = sides.filter((x) => !x.shot).map((x) => `${p.shot}-${x.side}.webp`);
  if (missing.length) { s.problems.push(`${where}: docs/shots has no ${missing.join(" or ")} (a screenshot's name is small letters, figures and hyphens, and it's a WebP).`); return ""; }
  const shots = sides.map((x) => ({ side: x.side, ...x.shot! }));
  if (shots.some((x) => x.width !== shots[0].width || x.height !== shots[0].height)) s.problems.push(`${where}: ${shots.map((x) => `${x.file} is ${x.width} by ${x.height}`).join(" and ")}. A picture's two sides have to be the same size.`);
  if (p.alt && p.alt.length < 20) s.problems.push(`${where}: the picture's alt text should say what it shows.`);
  s.pictures.push({ shot: p.shot, files: shots.map((x) => ({ name: x.file, bytes: x.bytes })) });
  const img = (x: (typeof shots)[number], cls = "") => `<img${cls ? ` class="${cls}"` : ""} src="${esc(shotsAt + x.file)}" alt="${esc(p.alt)}" width="${x.width}" height="${x.height}" loading="lazy" decoding="async">`;
  return p.only ? img(shots[0]) : shots.map((x) => img(x, `for-${x.side}`)).join("");
}
function picture(f: Facts, s: Scribe, p: Picture, where: string, shotsAt: string): string {
  // A picture still to take is a note to the writer while a stop is drafted. The pages are live, so
  // it stops the build: nothing is written until the picture is taken (npm run site:shots) and named.
  if ("todo" in p) { s.todo.push(`${where}: ${p.todo}`); s.problems.push(`${where}: its picture is still to take ("${p.todo}"). Take it with \`npm run site:shots\` and name it (picture: { shot: "…", alt: "…" }).`); return `<div class="todo-shot"><span>Screenshot to take:</span><span>${esc(p.todo)}</span></div>`; }
  const imgs = shown(f, s, p, where, shotsAt);
  return imgs && `<figure class="shot"><div class="chrome"><i></i><i></i><i></i></div>${imgs}${p.caption ? `<figcaption>${s.say(p.caption, where)}</figcaption>` : ""}</figure>`;
}

// The run, stepped through: a list of its steps, each with its words and its picture, so the page
// reads whole without its script. With it (docs/site/stepper.ts) one picture shows at a time, and
// Back and Next under the list (drawn only then) step through them.
function stepper(f: Facts, s: Scribe, steps: Step[], where: string, shotsAt: string): { html: string; each: string[] } {
  const each = steps.map((st) => {
    const at = `${where}, the step "${st.title}"`;
    return `<li>\n<div class="say"><h3>${s.say(st.title, at)}</h3><p>${s.say(st.line, at)}</p></div>\n${picture(f, s, st.picture, at, shotsAt)}\n</li>`;
  });
  return { each, html: `<div class="run" data-run>
<ol class="steps">
${each.join("\n")}
</ol>
<div class="ctl"><button type="button" class="btn small" data-back>Back</button><button type="button" class="btn small primary" data-next>Next</button><span class="meta" data-at aria-live="polite"></span></div>
</div>` };
}

// A film the Tour plays where it stands: its still under a Play button, and a line under that.
// The button is a link to the film's own page, which is all it is without the script; with it
// (docs/site/reel.ts) pressing it frames the film here, from the same address with ?embed.
// (On the Films page a film has a place of its own, `id`, for a link to land on.)
export const filmId = (file: string) => file.replace(/\.html$/, "");
function reel(f: Facts, s: Scribe, r: Reel, where: string, a: Assets, id = ""): string {
  const at = `${where}, the film "${r.title}"`;
  if (!f.film(r.file)) s.problems.push(`${at}: ${r.file} isn't a film in docs/films that an outpost serves (SITE_FILMS, src/services/outposts/site-files.service.ts).`);
  if (r.said.length < 80) s.problems.push(`${at}: the film's description should say what it shows, for a reader who can't see it.`);
  if (!/^\d:\d\d$/.test(r.length)) s.problems.push(`${at}: its length is minutes and seconds, as 1:26.`);
  const title = s.say(r.title, at);
  return `<figure class="reel"${id ? ` id="${esc(id)}"` : ""} data-reel>
<div class="screen"><span class="still" role="img" aria-label="${esc(plain(s.say(r.said, at)))}">${shown(f, s, { ...r.still, alt: "" }, at, a.shotsAt)}</span><a class="btn primary play" href="${esc(a.filmsAt + r.file)}" data-play data-title="${esc(textOf(title))}">Play the film<span>${esc(r.length)}</span></a></div>
<figcaption><b>${title}.</b> ${s.say(r.line, at)}</figcaption>
</figure>`;
}

function stop(f: Facts, s: Scribe, st: Stop, flip: boolean, where: string, shotsAt: string): string {
  const at = `${where}, the stop "${st.title}"`;
  return `<div class="stop${flip ? " flip" : ""}">
${picture(f, s, st.picture, at, shotsAt)}
<div>
<h3>${s.say(st.title, at)}</h3>
<p>${s.say(st.what, at)}</p>
<p>${s.say(st.why, at)}</p>
${st.bullets?.length ? `<ul>${st.bullets.map((b) => `<li>${s.say(b, at)}</li>`).join("")}</ul>\n` : ""}${s.link(st.more, at, "more")}
</div>
</div>`;
}

// A promise (chapter 8): no picture. Its title, what is kept, a few short lines and the way into the rules in full.
function promise(s: Scribe, p: Pledge, where: string): string {
  const at = `${where}, the promise "${p.title}"`;
  return `<article class="promise">
<h3>${s.say(p.title, at)}</h3>
<p>${s.say(p.text, at)}</p>
${p.lines?.length ? `<ul>${p.lines.map((l) => `<li>${s.say(l, at)}</li>`).join("")}</ul>\n` : ""}${s.link(p.more, at, "more")}
</article>`;
}

// A question and its answer, after the last chapter.
function asked(s: Scribe, q: Faq, where: string): string {
  const at = `${where}, "${q.q}"`;
  return `<div><dt>${s.say(q.q, at)}</dt><dd>${s.say(q.a, at)}${q.more ? ` ${s.link(q.more, at, "more")}` : ""}</dd></div>`;
}

// The seven cards, with the picker over every pack the app comes with (the Tour), or the row (the Promo page).
function crewCards(f: Facts, s: Scribe, c: Content, where: string): string {
  const guild = f.packs[0];
  const cards = f.crew.map((id, i) => `<article${i === 0 ? ' class="lead"' : ""}>${mark(f, id, true)}<h3 data-n="${id}">${esc(guild.crew[id].name)}</h3><p>${s.say(c.crew[id].does, `${where}, what ${id} does`)}</p><p class="wont"><b>Won't</b>${s.say(c.crew[id].wont, `${where}, what ${id} won't`)}</p></article>`);
  return `<div class="packs" role="group" aria-label="Theme pack" data-packs>
${f.packs.map((p, i) => `<button type="button" data-pack="${p.id}" aria-pressed="${i === 0}">${esc(p.name)}</button>`).join("\n")}
</div>
<p class="packs-note"><span class="meta" data-pack-about>${esc(guild.about)}</span><span class="meta">${s.say(c.pickerNote, `${where}, the picker's note`)}</span></p>
<div class="crew">
${cards.join("\n")}
</div>`;
}
function crewRow(f: Facts, s: Scribe, c: Content, where: string): string {
  return `<div class="crew-row">
${f.crew.map((id) => `<div>${mark(f, id, false)}<b>${esc(f.packs[0].crew[id].name)}</b><small>${s.say(c.crew[id].brief, `${where}, ${id} in brief`)}</small></div>`).join("\n")}
</div>`;
}

// The install steps beside what you need; `under` is drawn below that list (the Promo page's buttons).
function install(s: Scribe, i: Install, under = ""): string {
  const at = "docs/site/install.ts", needs = `<ul class="needs">${i.needs.map((n) => `<li>${s.say(n, at)}</li>`).join("")}</ul>`;
  return `<div class="get">
${under ? `<div>${needs}\n${under}</div>` : needs}
<div class="term"><ol>
${i.steps.map((st) => `<li><code>${esc(st.run)}</code>${st.note ? `<span>${s.say(st.note, at)}</span>` : ""}</li>`).join("\n")}
</ol></div>
</div>
<p class="caption">${s.say(i.mac, at)}</p>`;
}

// ---------- The page ----------
type Shell = { title: string; description: string; canonical: string; outpost: boolean; head?: string; bar: string; body: string; foot: string; data?: unknown; css: string; js: string };

// A script in a page can't carry "</script" or "<!--" as written.
const inScript = (js: string) => {
  if (js.includes("<!--")) throw new Error('The page\'s script has "<!--" in it, which a script in a page can\'t carry as it is.');
  return js.replace(/<\/(script)/gi, "<\\/$1");
};

function page(f: Facts, sh: Shell): string {
  const palettes = f.palettes.map((p) => p.id).filter((id) => id !== "camp").join("|");
  return `<!doctype html>
<!-- Written by scripts/site-build.ts from docs/site/ (npm run site:build): don't edit it by hand. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(sh.title)}</title>
${sh.outpost ? '<meta name="outpost" content="">\n' : ""}<meta name="description" content="${esc(sh.description)}">
<link rel="canonical" href="${sh.canonical}">
<link rel="icon" type="image/svg+xml" href="${f.icon}">
${sh.head ? `${sh.head}\n` : ""}<script>
// The look before the first paint: light or dark and the colours, as the app keeps them (docs/site/site.ts has the rest).
(function () {
  var d = document.documentElement; d.className = "js";
  try {
    var t = localStorage.getItem("camp-theme"), side = t === "light" || t === "dark" ? t : window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    d.setAttribute("data-theme", side);
    var p = side === "dark" ? localStorage.getItem("camp-palette-dark") : null;
    if (p === null) p = localStorage.getItem("camp-palette");
    if (p === null) p = (localStorage.getItem("camp-pack") || "").split(" ")[1] || "";
    if (/^(${palettes})$/.test(p)) d.setAttribute("data-palette", p);
  } catch (e) {}
})();
</script>
<style>
${sh.css}
</style>
</head>
<body>
${sh.bar}
${sh.body}
${sh.foot}
${sh.data ? `<script type="application/json" id="site-data">${JSON.stringify(sh.data).replace(/<\//g, "<\\/").replace(/<!--/g, "\\u003c!--")}</script>\n` : ""}<script>${inScript(sh.js)}</script>
</body>
</html>
`;
}

// The top bar: the mark (with the outpost's name beside it, where an outpost serves the page), the
// page's links, the five palettes and light or dark.
function bar(f: Facts, links: string, after = ""): string {
  return `<div class="bar"><div class="wrap">
<a class="brand" href="#" data-brand aria-label="Outpost">${f.brand}<b>Outpost</b><span class="outpost" data-outpost></span></a>
<nav>${links}</nav>
<div class="look">
<div class="swatches" role="group" aria-label="Colours">${f.palettes.map((p) => `<button type="button" data-palette-pick="${p.id}" aria-pressed="${p.id === "camp"}" aria-label="${p.name} colours" title="${p.name}"><i></i></button>`).join("")}</div>
<button type="button" class="btn small ghost" data-toggle-theme aria-label="Switch to dark mode">Dark mode</button>
${after}</div>
</div></div>`;
}

const foot = (words: string, links: string) => `<footer class="foot"><div class="wrap">
<span>${words}</span>
${links}
</div></footer>`;

// A link the page makes to a place on itself has to land somewhere.
function landed(s: Scribe, html: string) {
  for (const a of s.anchors) if (!html.includes(` id="${a.to}"`)) s.problems.push(`${a.where}: the link "#${a.to}" goes nowhere on the page.`);
}

export function tourPage(f: Facts, c: Content, assets: Assets): Built {
  const counts = { crew: f.crew.length, packs: f.packs.length, palettes: f.palettes.length, steps: c.install.steps.length, chapters: c.tour.chapters.length, faq: c.tour.faq.entries.length, films: c.films.groups.reduce((n, g) => n + g.reels.length, 0) };
  const s = new Scribe(f, counts, true), t = c.tour;
  s.filmsAt = assets.filmsPageAt; s.filmIds = c.films.groups.flatMap((g) => g.reels.map((r) => filmId(r.file)));
  const parts: Measure["parts"] = [];
  const chapters = t.chapters.map((ch: Chapter, i) => {
    const at = `Chapter ${i + 1} (${ch.id})`;
    if (!/^[a-z][a-z0-9-]*$/.test(ch.id)) s.problems.push(`${at}: its id is its address on the page, so small letters, figures and hyphens only.`);
    // An outline stands in for a chapter while it is drafted, and the pages are live: it stops the build.
    if (ch.outline) s.problems.push(`${at} is still in outline. Write its stops and take \`outline\` out before the page is built.`);
    const stops = ch.stops.map((st, n) => stop(f, s, st, n % 2 === 1, at, assets.shotsAt));
    const steps = ch.steps?.length ? stepper(f, s, ch.steps, at, assets.shotsAt) : null;
    const promises = (ch.promises ?? []).map((p) => promise(s, p, at));
    const html = `<section class="chapter" id="${esc(ch.id)}">
<header><span class="num">${i + 1}</span><h2>${s.say(ch.title, at)}</h2>${ch.outline ? '<span class="tag">in outline</span>' : ""}</header>
<p class="lede">${s.say(ch.lede, at)}</p>
${[
  steps?.html ?? "",
  ch.piece === "crew" ? crewCards(f, s, c, at) : "",
  ...stops,
  promises.length ? `<div class="promises">\n${promises.join("\n")}\n</div>` : "",
  ch.outline ? `<ul class="outline">\n${ch.outline.map((o) => `<li><b>${s.say(o.title, at)}</b><span>${s.say(o.line, at)}</span></li>`).join("\n")}\n</ul>` : "",
  ch.piece === "install" ? install(s, c.install) : "",
  ch.close ? `<p class="caption">${s.say(ch.close.text, at)}${ch.close.more ? ` ${s.link(ch.close.more, at)}` : ""}</p>` : "",
  ch.film ? reel(f, s, ch.film, at, assets) : "",
].filter(Boolean).join("\n")}
</section>`;
    parts.push({
      id: ch.id, words: wordsIn(html), stub: !!ch.outline,
      stops: ch.stops.map((st, n) => ({ title: st.title, words: wordsIn(stops[n]), bullets: st.bullets?.length ?? 0 })),
      ...(steps ? { steps: ch.steps!.map((st, n) => ({ title: st.title, words: wordsIn(steps.each[n]) })) } : {}),
      ...(promises.length ? { promises: ch.promises!.map((p, n) => ({ title: p.title, words: wordsIn(promises[n]), lines: p.lines?.length ?? 0 })) } : {}),
    });
    return html;
  });
  // The questions, after the last chapter: not a chapter (no number, no stops), and counted by themselves.
  const answers = t.faq.entries.map((q) => asked(s, q, "The Tour's questions"));
  const faqTitle = s.say(t.faq.title, "The Tour's questions");
  const faq = `<section class="faq" id="faq">
<header><span class="num">?</span><h2>${faqTitle}</h2></header>
<dl>
${answers.join("\n")}
</dl>
</section>`;
  const main = `<main>
<header class="tour-head">
<p class="eyebrow">${s.say(t.eyebrow, "The Tour's opening")}</p>
<h1>${s.say(t.title, "The Tour's opening")}</h1>
<p class="lede">${s.say(t.lede, "The Tour's opening")}</p>
</header>
${chapters.join("\n\n")}

${faq}
</main>`;
  const last = t.chapters.at(-1)?.id ?? "";
  const body = `<div class="wrap tour">
<aside class="rail" aria-label="Chapters">
<ol>
${t.chapters.map((ch, i) => `<li><a href="#${esc(ch.id)}"><span>${s.say(ch.title, `Chapter ${i + 1} (${ch.id})`)}</span></a></li>`).join("\n")}
<li class="q"><a href="#faq"><span>${faqTitle}</span></a></li>
</ol>
<span class="meta">${s.say(t.length, "The Tour's rail")}</span>
</aside>
${main}
</div>`;
  const html = page(f, {
    title: "Outpost: the Tour", // (an outpost puts its own name after "Outpost:", src/config/outpost.ts)
    description: textOf(s.say(t.lede, "The Tour's opening")), canonical: `${SITE}/about`, outpost: true, css: assets.css, js: assets.js,
    bar: bar(f, `<a href="#${esc(last)}">Get started</a><a href="${REPO}/blob/main/docs/how-it-works.md">How Outpost works</a><a href="${REPO}">GitHub</a>`),
    body, foot: foot(s.say(t.foot, "The Tour's foot"), `<a href="${esc(assets.filmsPageAt)}">Films</a>\n<a href="${SITE}/">Promo page</a>\n<a href="${REPO}">GitHub</a>`),
    data: { crew: f.crew, packs: f.packs.map((p) => ({ id: p.id, name: p.name, about: p.about, words: p.words, marks: p.marks, crew: Object.fromEntries(f.crew.map((id) => [id, { name: p.crew[id].name, ...(p.crew[id].bare ? { bare: true } : {}) }])) })) },
  });
  landed(s, html);
  return { html, measure: { words: wordsIn(main), parts, pictures: s.pictures, faq: t.faq.entries.map((q, n) => ({ q: q.q, words: wordsIn(answers[n]) })), todo: s.todo }, problems: s.problems };
}

// ---------- The Films page ----------
// Every film in docs/films as the Tour shows its two: a still under Play, framed where it stands
// when pressed (docs/site/reel.ts), each with a place of its own on the page for a link to land on.
export function filmsPage(f: Facts, c: Content, assets: Assets): Built {
  const all = c.films.groups.flatMap((g) => g.reels);
  const counts = { crew: f.crew.length, packs: f.packs.length, palettes: f.palettes.length, films: all.length };
  const s = new Scribe(f, counts, false), p = c.films, at = "The Films page";
  s.tourAt = assets.tourAt;
  const ids = all.map((r) => filmId(r.file));
  for (const id of ids) if (ids.indexOf(id) !== ids.lastIndexOf(id)) s.problems.push(`${at}: ${id}.html is on the page twice.`);
  for (const file of f.films) if (!ids.includes(filmId(file))) s.problems.push(`${at}: docs/films has ${file}, and the page has no place for it. Every film an outpost serves is on the Films page.`);
  const parts: Measure["parts"] = [];
  const groups = p.groups.map((g, i) => {
    const where = `${at}'s group ${i + 1} (${g.id})`;
    if (!/^[a-z][a-z0-9-]*$/.test(g.id) || ids.includes(g.id)) s.problems.push(`${where}: its id is its address on the page, so small letters, figures and hyphens only, and not a film's own.`);
    const html = `<section class="films" id="${esc(g.id)}">
<h2>${s.say(g.title, where)}</h2>
${g.lede ? `<p class="lede">${s.say(g.lede, where)}</p>\n` : ""}${g.reels.map((r) => reel(f, s, r, where, assets, filmId(r.file))).join("\n")}
</section>`;
    parts.push({ id: g.id, words: wordsIn(html), stub: false, stops: [] });
    return html;
  });
  const main = `<main>
<div class="wrap">
<header class="films-head">
<p class="eyebrow">${s.say(p.eyebrow, at)}</p>
<h1>${s.say(p.title, at)}</h1>
<p class="lede">${s.say(p.lede, at)}</p>
</header>
${groups.join("\n\n")}
</div>
</main>`;
  const html = page(f, {
    title: textOf(s.say(p.head.title, at)), description: textOf(s.say(p.head.description, at)), canonical: `${SITE}/films`, outpost: false, css: assets.css, js: assets.js,
    bar: bar(f, `<a href="${esc(assets.tourAt)}">Tour</a><a href="${REPO}">GitHub</a>`),
    body: main, foot: foot(s.say(p.foot, `${at}'s foot`), `<a href="${esc(assets.tourAt)}">Tour</a>\n<a href="${SITE}/">Promo page</a>\n<a href="${REPO}">GitHub</a>`),
  });
  landed(s, html);
  return { html, measure: { words: wordsIn(main), parts, pictures: s.pictures }, problems: s.problems };
}

// ---------- The Promo page ----------
const acts = (s: Scribe, links: Link[], where: string) => `<div class="acts">${links.map((l, i) => s.link(l, where, i === 0 ? "btn primary" : "btn")).join("")}</div>`;

// The opening act: the film in its frame, pinned to the screen (docs/site/promo.css), with the
// section's own words over its first frame. docs/site/film.ts lays the frame out, plays the film
// with the scroll and sets its captions; without the script the film stands at its first frame
// under the words. What the film shows is said on the frame itself, for a reader who can't see it.
function filmAct(f: Facts, s: Scribe, sec: Section, film: Film, at: string, filmsAt: string): string {
  if (!f.film(film.file)) s.problems.push(`${at}: docs/films has no ${film.file} (a film's name is small letters, figures and hyphens, and it's an .html file).`);
  if (film.said.length < 80) s.problems.push(`${at}: the film's description should say what it shows, for a reader who can't see it.`);
  return `<section class="film" id="${esc(sec.id)}" data-film>
<div class="pin">
<div class="stage" role="img" aria-label="${esc(textOf(s.say(film.said, at)))}"><iframe src="${esc(filmsAt + film.file)}?embed" title="${esc(film.title)}" tabindex="-1" aria-hidden="true"></iframe></div>
<div class="hero">
<div class="hero-top">
<p class="eyebrow">${s.say(sec.eyebrow, at)}</p>
<h1>${s.say(sec.title, at)}</h1>
</div>
<div class="hero-bottom">
${[
  sec.lede ? `<p class="lede">${s.say(sec.lede, at)}</p>` : "",
  sec.acts?.length ? acts(s, sec.acts, at) : "",
  sec.small ? `<p class="meta">${s.say(sec.small, at)}</p>` : "",
].filter(Boolean).join("\n")}
</div>
</div>
<div class="caps" aria-hidden="true"></div>
${s.link(film.skip, at, "btn small skip")}
<i class="played"></i>
</div>
</section>`;
}

// A reason: beside its picture, or as a card with its short lines.
function reason(f: Facts, s: Scribe, r: Reason, at: string, shotsAt: string): string {
  const where = `${at}, the reason "${r.title}"`;
  const words = `<h3>${s.say(r.title, where)}</h3>
<p>${s.say(r.text, where)}</p>${r.lines?.length ? `\n<ul class="ticks">${r.lines.map((l) => `<li>${s.say(l, where)}</li>`).join("")}</ul>` : ""}`;
  return r.picture ? `<div class="split">\n<div>\n${words}\n</div>\n${picture(f, s, r.picture, where, shotsAt)}\n</div>` : `<div class="card">\n${words}\n</div>`;
}

export function promoPage(f: Facts, c: Content, assets: Assets): Built {
  const tourAt = assets.tourAt;
  const counts: Record<string, number> = { crew: f.crew.length, packs: f.packs.length, palettes: f.palettes.length, steps: c.install.steps.length, chapters: c.tour.chapters.length };
  const s = new Scribe(f, counts, false);
  s.tourAt = tourAt;
  const parts: Measure["parts"] = [];
  let filmAt = "", filmOwn = "";
  const sections = c.promo.sections.map((sec: Section, i) => {
    const at = `The Promo page's section ${i + 1} (${sec.id})`;
    if (!/^[a-z][a-z0-9-]*$/.test(sec.id)) s.problems.push(`${at}: its id is its address on the page, so small letters, figures and hyphens only.`);
    // How many beats and reasons this section has, for its own words to say.
    for (const [key, list] of [["beats", sec.beats], ["reasons", sec.reasons]] as const) { if (list?.length) counts[key] = list.length; else delete counts[key]; }
    const reasons = (sec.reasons ?? []).map((r) => reason(f, s, r, at, assets.shotsAt));
    const stops = (sec.reasons ?? []).map((r, n) => ({ title: r.title, words: wordsIn(reasons[n]), bullets: r.lines?.length ?? 0 }));
    let html: string;
    if (sec.film) {
      if (i !== 0 || filmAt) s.problems.push(`${at}: the film is the page's opening act, so it's the first section's and there is one.`);
      filmAt = assets.filmsAt + sec.film.file; filmOwn = s.say(sec.film.own, at);
      html = filmAct(f, s, sec, sec.film, at, assets.filmsAt);
    } else {
      const h = i === 0 ? "h1" : "h2", cards = reasons.filter((_, n) => !sec.reasons![n].picture);
      const buttons = sec.acts?.length ? acts(s, sec.acts, at) : "";
      html = `<section class="sec" id="${esc(sec.id)}"><div class="wrap">
<p class="eyebrow">${s.say(sec.eyebrow, at)}</p>
<${h}>${s.say(sec.title, at)}</${h}>
${[
  sec.lede ? `<p class="lede">${s.say(sec.lede, at)}</p>` : "",
  sec.picture ? picture(f, s, sec.picture, at, assets.shotsAt) : "",
  sec.beats?.length ? `<ol class="beats">\n${sec.beats.map((b, n) => `<li><span class="n">${n + 1}</span><h3>${s.say(b.title, at)}</h3><p>${s.say(b.line, at)}</p></li>`).join("\n")}\n</ol>` : "",
  sec.piece === "crew" ? crewRow(f, s, c, at) : "",
  ...reasons.filter((_, n) => sec.reasons![n].picture),
  cards.length ? `<div class="pair">\n${cards.join("\n")}\n</div>` : "",
  sec.piece === "install" ? install(s, c.install, buttons) : buttons,
  sec.small ? `<p class="meta">${s.say(sec.small, at)}</p>` : "",
  sec.close ? `<p class="caption">${s.say(sec.close, at)}</p>` : "",
].filter(Boolean).join("\n")}
</div></section>`;
    }
    parts.push({ id: sec.id, words: wordsIn(html), stub: false, stops });
    return html;
  });
  const main = `<main>\n${sections.join("\n\n")}\n</main>`;
  const get = c.promo.sections.find((x) => x.piece === "install")?.id, head = c.promo.head, at = "The Promo page's head";
  const plain = (text: string) => esc(textOf(s.say(text, at)));
  if (!f.card) s.problems.push(`${at}: docs/og.png, the picture a link to the page unfolds into, isn't there.`);
  const html = page(f, {
    title: textOf(s.say(head.title, at)), description: textOf(s.say(head.description, at)), canonical: `${SITE}/`, outpost: false, css: assets.css, js: assets.js,
    // What a link to the page unfolds into where it's shared, and the colour a phone's browser wears round it.
    head: `<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/">
<meta property="og:title" content="${plain(head.card.title)}">
<meta property="og:description" content="${plain(head.card.description)}">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${f.ground.light}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${f.ground.dark}">`,
    bar: bar(f, `<a href="${tourAt}">Tour</a><a href="${REPO}">GitHub</a>`, get ? `<a class="btn small primary" href="#${esc(get)}">Get Outpost</a>\n` : ""),
    body: main, foot: foot(s.say(c.promo.foot, "The Promo page's foot"), `<a href="${tourAt}">Tour</a>\n${filmAt ? `<a href="${esc(filmAt)}">${filmOwn}</a>\n` : ""}<a href="${REPO}">GitHub</a>\n<span>Open source, ISC licence.</span>`),
  });
  landed(s, html);
  return { html, measure: { words: wordsIn(main), parts, pictures: s.pictures }, problems: s.problems };
}
