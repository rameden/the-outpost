// Put the films into the tour: the motion graphics in docs/films/ → the Films section of
// docs/index.html (six films, a tab each) and two films shown on their own beside what they show
// (the trail map in Orbit, the constellation in the kit's memory tab), all drawn live in the page.
//   npm run tour:films            write them into docs/index.html
//   tsx scripts/tour-films.ts --check   say whether docs/index.html is in step, and change nothing
//
// Each film is a page of its own (open it in a browser to watch or work on it). The tour can't load
// another file: the camp serves it as one page under a policy that fetches nothing. So this copies
// each film whole into the tour: the styles they share once (the ticket film's), the few rules a film
// adds of its own, its stage as a <template>, and the code that draws it. In the tour a film is mounted in a shadow root,
// so its styles and the tour's never meet, and it takes its colours from the page: the tour's light
// or dark mode and its palettes. Edit a film in docs/films/, then run this. Running it again replaces
// what it wrote before (everything between the "films", "films-code" and "film-<key>" markers).

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKS } from "../src/shared/packs.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TOUR = join(ROOT, "docs", "index.html");
const FILMS_DIR = join(ROOT, "docs", "films");

// section: the films section, where each film has a tab. into: a film shown on its own, inside the
// part of the tour that describes what it shows, between <!-- film-<key>:start --> and its end marker
// (those markers are written by hand in docs/index.html; this fills in what's between them).
const FILMS: { key: string; file: string; note: string; tab?: string; length?: string; section?: string; into?: string; hidden?: boolean }[] = [
  {
    key: "sky", section: "films", file: "ground-to-sky.html", tab: "Ground to sky", length: "1:16",
    note: "Outpost in one shot, from the ground to the sky. You claim your ground, your outpost lifts into orbit, you kick off <span data-word='a quest'>a mission</span>, the <span data-word='crew'>crew</span>'s <span data-word='quests'>missions</span> go round, what they learn becomes stars that link up, a router fits a model to each task, and the stars settle into the mark.",
  },
  {
    key: "whole", section: "films", file: "whole-sky.html", tab: "The whole sky", length: "1:26",
    note: "All of Outpost in one loop. It opens on the star chart, where each outpost keeps its own <span data-word='crew'>crew</span>, memory and keys. Then a request comes in and goes round the <span data-word='crew'>crew</span> as comets, the <span data-crew='5'>Test Pilot</span> comes in for the hardest part, the work becomes a trail you approve from your phone, what was learned settles as stars, and the night shift drafts while the outpost is idle.",
  },
  {
    key: "ticket", section: "films", file: "one-ticket.html", tab: "One ticket", length: "0:54",
    note: "One example Jira ticket, from kicking off <span data-word='a quest'>a mission</span> to a reviewed pull request. Every click in it is yours: starting the work, approving the plan, the commit, opening the pull request and posting the review.",
  },
  {
    key: "audit", section: "films", file: "three-audit-findings.html", tab: "Three audit findings", length: "1:03",
    note: "Three findings from a SOC 2 Type I and ISO 27001 readiness review. You kick off <span data-word='a quest'>a mission</span> from the first, and it goes from ticket to reviewed pull request step by step; the other two follow the same route.",
  },
  {
    key: "night", section: "films", file: "night-shift.html", tab: "Night shift", length: "0:35",
    note: "The night shift: off until you switch it on, then it drafts and reports while the outpost is idle. Nothing is applied, deleted or changed until you approve it.",
  },
  {
    key: "mark", section: "films", file: "stars-to-mark.html", tab: "Stars to mark", length: "0:11",
    note: "The end of the first film as a loop with no seam: the stars run together into the mark, and the mark bursts back into stars. It is what the desktop app shows while it starts.",
  },
  {
    key: "trail", into: "orbit-trail", file: "trail-map.html",
    note: "One plan as waypoints, lit as the <span data-word='crew'>crew</span> reaches each one, then every plan of the day on one map, as rings or as a tree.",
  },
  {
    key: "stars", into: "kit-memory", file: "constellation.html",
    note: "Every line the <span data-word='crew'>crew</span> remembers, as a star in its place that grows each time it is used. Pick one to pin it, merge it with another or forget it.",
  },
];
// The films section: where it goes in the tour, and its link in the top bar.
const SECTIONS = [
  {
    id: "films", name: "Films", label: "Films", title: "Watch the work go round the crew.",
    lede: "Six short films, drawn live in this page. All of Outpost in a single shot, then all of it in one loop, two pieces of work going round the <span data-word='crew'>crew</span>, the night shift at work while you sleep, and the stars that settle into the mark.",
    before: '<div class="rules-band" id="rules">', linkBefore: '        <a href="#versus">vs Claude Code</a>', // after Orbit, before the rules
  },
];
// The film whose styles the others share. What a film has beyond them goes in with that film alone.
const STYLES_FROM = "one-ticket.html";

// Colours the tour already has, which the films take from it.
const TOUR_TOKENS = ["bg", "surface", "surface-2", "border", "border-strong", "text", "muted", "faint", "accent", "accent-soft", "accent-ink", "good", "good-soft",
  "c-qm", "c-scout", "c-scribe", "c-art", "c-warden", "c-wiz", "ink", "night", "night-text", "night-muted", "night-line", "shadow", "display", "body", "mono", "radius", "logo-ink", "logo-dot"];
// The few the films use that the tour has no other need of, light and dark.
const EXTRA: Record<"light" | "dark", Record<string, string>> = {
  light: { bad: "#a94630", "bad-soft": "#f5dfd8", "night-good": "#93c47d", shade: "rgba(60, 40, 20, .13)", "logo-stroke": "4", "on-light": "1", "on-dark": "0", sky: "#1d2b4c",
    deep: "#e0d2ba", zenith: "#eadcc4", line: "#c2b196", hot: "#fff3d9", "c-pilot": "#9b4ea3", "c-surveyor": "#6b7312",
    "c-night": "#6f6a78", dusk: "#1b2135", "dusk-a": ".64", "star-night": "#f4ecdc" },
  dark: { bad: "#e88468", "bad-soft": "#33201a", "night-good": "#93c47d", shade: "rgba(0, 0, 0, .5)", "logo-stroke": "3", "on-light": "0", "on-dark": "1", sky: "#111c38",
    deep: "#070605", zenith: "#14233f", line: "#574c40", hot: "#fff1cf", "c-pilot": "#d79be0", "c-surveyor": "#c5c869",
    "c-night": "#a59fb3", dusk: "#04060d", "dusk-a": ".7", "star-night": "#f4ecdc" },
};
// Set by the films' own classes, not by the page.
const OWN = ["tone", "sw"];

// The films are written with names and words (Commander, Navigator, "the crew", "missions"…) that
// belong to no one pack. In the tour they read the one active pack, window.TOUR_PACK (the page's
// script sets it up: name(role), an(role), w(word), W(word), a(word), A(word)): every string in a
// film's code that has a crew name or one of the pack's nouns becomes a template literal that asks
// the pack, so all the films and the picker agree. Names are matched in the capitals they're written
// in (Scout, SCOUT), so ids like 'scout' and 'c-scout' stay as they are.
const NAME_ROLES: [string, string[]][] = [
  ["qm", ["Quartermaster", "Commander"]], ["scout", ["Scout", "Navigator"]], ["scribe", ["Scribe", "Comms Officer"]],
  ["art", ["Artificer", "Engineer"]], ["warden", ["Warden", "Security Chief"]], ["pilot", ["Test Pilot", "Wizard"]],
  ["surveyor", ["Surveyor", "Chief Engineer"]],
];
// The seventh crew member, the Surveyor, is in two of the films and not yet in the tour's pack picker, which
// lists six. So the films' code is given that one name here, for each built-in pack (and a pack the camp put
// in the page brings its own), and asks the page's pack for everything else.
const SEVENTH = Object.fromEntries(PACKS.map((p) => [p.id, p.crew.surveyor.name]));
const roleOf = new Map<string, string>();
for (const [role, names] of NAME_ROLES) for (const n of names) { roleOf.set(n, role); roleOf.set(n.toUpperCase(), role); }
const NAME_ALT = [...roleOf.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const WORD_TOKEN = new RegExp(
  `(?:\\b(a|an) )?\\b(${NAME_ALT})\\b|\\b([Aa]n?) (?:(crew|camp|quest|expedition|mission))\\b|(?<![-\\w])(mission control|missions?|crews?|camps?|quests?|expeditions?)(?![-\\w])`,
  "gi",
);
const NOUN_KEY: Record<string, string> = { "mission control": "hq", mission: "quest", missions: "quests" };
const allCaps = (s: string) => s.length > 1 && s === s.toUpperCase();
function packString(content: string): string | null {
  if (content.includes("`") || content.includes("${") || content.includes("\n") || /^[a-z]+$/.test(content)) return null;
  let changed = false;
  const out = content.replace(WORD_TOKEN, (m, art: string | undefined, name: string | undefined, art2: string | undefined, nn: string | undefined, noun: string | undefined) => {
    // The names are only those written with their capitals: the regex is case-blind for the nouns, so check here.
    if (name !== undefined) {
      const role = roleOf.get(name);
      if (!role) return m;
      changed = true;
      const e = art ? `TP.an('${role}')` : `TP.name('${role}')`;
      return "${" + e + (allCaps(name) ? ".toUpperCase()" : "") + "}";
    }
    if (nn !== undefined) {
      changed = true;
      const k = NOUN_KEY[nn.toLowerCase()] ?? nn.toLowerCase();
      return "${TP." + (art2![0] === "A" ? "A" : "a") + `('${k}')` + (allCaps(nn) ? ".toUpperCase()" : "") + "}";
    }
    changed = true;
    const k = NOUN_KEY[noun!.toLowerCase()] ?? noun!.toLowerCase();
    if (allCaps(noun!)) return "${TP.w('" + k + "').toUpperCase()}";
    return "${TP." + (noun![0] === noun![0].toUpperCase() ? "W" : "w") + `('${k}')}`;
  });
  return changed ? out : null;
}
/** A film's code with its names and nouns asking the pack (see above). Comments, regexes and template literals are left as they are. */
export function packWords(code: string): string {
  const n = code.length;
  let out = "", i = 0, prev = "";
  const skipTemplate = (from: number): number => {
    let j = from + 1;
    while (j < n) {
      const c = code[j];
      if (c === "\\") { j += 2; continue; }
      if (c === "`") return j + 1;
      if (c === "$" && code[j + 1] === "{") {
        let depth = 1; j += 2;
        while (j < n && depth) {
          const d = code[j];
          if (d === "{") depth++;
          else if (d === "}") depth--;
          else if (d === "'" || d === '"') { j++; while (code[j] !== d) { if (code[j] === "\\") j++; j++; } }
          else if (d === "`") j = skipTemplate(j) - 1;
          j++;
        }
        continue;
      }
      j++;
    }
    return j;
  };
  while (i < n) {
    const c = code[i];
    if (c === "/" && code[i + 1] === "/") { const j = code.indexOf("\n", i); out += code.slice(i, j); i = j; continue; }
    if (c === "/" && code[i + 1] === "*") { const j = code.indexOf("*/", i) + 2; out += code.slice(i, j); i = j; continue; }
    if (c === "`") { const j = skipTemplate(i); out += code.slice(i, j); i = j; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (code[j] !== c) { if (code[j] === "\\") j++; j++; }
      const made = packString(code.slice(i + 1, j));
      out += made === null ? code.slice(i, j + 1) : "`" + made + "`";
      i = j + 1; prev = c; continue;
    }
    if (c === "/" && "(,=:[!&|?{;".includes(prev)) {
      let j = i + 1;
      while (code[j] !== "/") { if (code[j] === "\\") j++; j++; }
      out += code.slice(i, j + 1); i = j + 1; prev = "/"; continue;
    }
    out += c;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

function cut(text: string, from: string, to: string): string {
  const i = text.indexOf(from);
  if (i < 0) throw new Error(`Not found: ${from}`);
  const j = text.indexOf(to, i + from.length);
  if (j < 0) throw new Error(`Not found after "${from}": ${to}`);
  return text.slice(i + from.length, j);
}
function swap(text: string, from: string, to: string): string {
  const n = text.split(from).length - 1;
  if (n !== 1) throw new Error(`Expected one "${from.slice(0, 80)}", found ${n}`);
  return text.replace(from, () => to);
}

/** The tour with the films in it. `film` reads a film's page by its file name (docs/films/ unless told otherwise). */
export function withFilms(tour: string, read: (file: string) => string = (file) => readFileSync(join(FILMS_DIR, file), "utf8")): string {
  // A film saved with CRLF line endings is cut up the same as any other.
  const film = (file: string) => read(file).replace(/\r\n/g, "\n");
  // The films' styles, without the page around the stage and without their own copy of the colours.
  const stageCss = (file: string) => {
    const all = cut(film(file), "<style>", "</style>");
    return all.slice(all.indexOf("* { box-sizing: border-box; }")).split("\n").filter((line) => !/^(body|\.wrap|\.note) \{/.test(line));
  };
  const shared = stageCss(STYLES_FROM);
  // In the tour a film has no frame: no border, corners or shadow, so it sits straight on the page, which is the same colour.
  let css = swap(shared.join("\n"), " border: 1px solid var(--border); border-radius: 16px; overflow: hidden; cursor: pointer; box-shadow: 0 16px 40px var(--shade);", " overflow: hidden; cursor: pointer;");
  // A film painted on a canvas fills its stage with sky, so its last few percent fade out into the page.
  const fade = "linear-gradient(90deg, transparent, #000 3.5%, #000 96.5%, transparent), linear-gradient(transparent, #000 6%, #000 94%, transparent)";
  css = ":host { display: grid; gap: 14px; }\n" + css.trim() + `\n.stage canvas { -webkit-mask-image: ${fade}; -webkit-mask-composite: source-in; mask-image: ${fade}; mask-composite: intersect; }`;

  const parts = FILMS.map((f) => {
    const page = film(f.file);
    // Its stage: drawn as SVG, or painted on a canvas.
    const [open, close] = page.includes('<canvas id="stage"') ? ['<canvas id="stage"', "</canvas>"] : ['<svg id="stage"', "</svg>"];
    const stage = open + cut(page, open, close) + close;
    const controls = page.match(/<div class="controls">[\s\S]*?<\/div>/)?.[0];
    if (!controls) throw new Error(`${f.file} has no controls`);
    // The film's code, looking for its stage and controls in its own shadow root, and running only while the tour says it can be seen.
    let js = cut(page, "<script>\n(() => {\n", "})();\n</script>");
    js = js.split("document.getElementById(").join("root.getElementById(");
    js = swap(js, "playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;", "playing = !matchMedia('(prefers-reduced-motion: reduce)').matches, shown = false;");
    js = swap(js, "if (playing && last != null) {", "if (playing && shown && last != null) {");
    // No frame in the tour, so no darkening toward the edges either: it would show where the film stops.
    js = js.split(" vignette();").join("");
    js = packWords(js);
    // It can be stopped for good (the tour builds it again when a pack is picked): its frame loop, its resize and colour-scheme listeners.
    const FRAME = "requestAnimationFrame(frame)";
    if (!js.includes(FRAME)) throw new Error(`${f.file} has no frame loop`);
    js = js.split(FRAME).join(`(dead || (raf = ${FRAME}))`);
    const STOP_VARS = "let dead = false, raf = 0; const cleanups = [];";
    js = js.includes("'use strict';") ? js.replace("'use strict';", `'use strict';\n${STOP_VARS}`) : `${STOP_VARS}\n${js}`;
    js = js.replace(/if \(window\.ResizeObserver\) new ResizeObserver\(redraw\)\.observe\(cv\); else addEventListener\('resize', redraw\);/,
      "if (window.ResizeObserver) { const ro = new ResizeObserver(redraw); ro.observe(cv); cleanups.push(() => ro.disconnect()); } else { addEventListener('resize', redraw); cleanups.push(() => removeEventListener('resize', redraw)); }");
    js = js.replace(/matchMedia\('\(prefers-color-scheme: dark\)'\)\.addEventListener\('change', (redraw|\(\) => \{ readDusk\(\); render\(t\); \})\);/,
      "{ const mq = matchMedia('(prefers-color-scheme: dark)'), onScheme = $1; mq.addEventListener('change', onScheme); cleanups.push(() => mq.removeEventListener('change', onScheme)); }");
    js += "// the page says when this film can be seen: it only runs then; stop() ends it for good\nreturn { show: v => { shown = !!v; }, stop: () => { dead = true; cancelAnimationFrame(raf); cleanups.forEach(c => c()); } };\n";
    if (/<\/script/i.test(js)) throw new Error(`${f.file}: its code would end the tour's script early`);
    // The rules this film has that the shared styles don't.
    const own = f.file === STYLES_FROM ? "" : stageCss(f.file).filter((line) => line.trim() && !shared.includes(line)).join("\n");
    // Every colour it asks the page for is one the tour has: var(--name) in its styles and stage, and '--name' where its code reads one to paint with.
    for (const [, name] of [...(css + own + js + stage).matchAll(/var\(--([a-z0-9-]+)/g), ...js.matchAll(/'--([a-z0-9-]+)'/g)]) {
      if (!TOUR_TOKENS.includes(name) && !(name in EXTRA.light) && !OWN.includes(name)) throw new Error(`${f.file} uses --${name}, which the tour doesn't have`);
    }
    return { ...f, stage, controls, js, own };
  });

  const declare = (set: Record<string, string>) => Object.entries(set).map(([name, value]) => `--${name}: ${value};`).join(" ");
  const styles = `/* films:start */
/* The films: in the Films section, a tab each over one stage. The tab that's showing has a solid 2px line under it. */
.film-tabs { display: flex; flex-wrap: wrap; gap: 0 28px; margin-bottom: 20px; border-bottom: 1px solid var(--border); }
.film-tabs button { font: 600 15px var(--body); color: var(--muted); background: none; border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; padding: 10px 0; cursor: pointer; }
.film-tabs button span { font: 400 12px var(--mono); color: var(--faint); margin-left: 8px; }
.film-tabs button:hover { color: var(--text); }
.film-tabs button[aria-selected="true"] { color: var(--text); border-bottom-color: var(--accent); }
.film-tabs button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.film-stage { display: block; color: var(--muted); font-size: 15px; }
.film-inline { margin-top: 18px; }
.film-note { margin: 14px 0 0; color: var(--muted); font-size: 15px; max-width: 72ch; }
.film-note code { font-family: var(--mono); font-size: .92em; white-space: nowrap; }
/* The few colours the films use that the page has no other need of. */
:root { ${declare(EXTRA.light)} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${declare(EXTRA.dark)} } }
:root[data-theme="dark"] { ${declare(EXTRA.dark)} }
/* films:end */
`;
  // A hidden film has no tab and no panel, and its section's code never asks for it. Its stage and the
  // code that draws it are still written in below, so it stays in step with its page in docs/films/.
  const shownIn = (id: string) => parts.filter((f) => f.section === id && !f.hidden);
  const sections = SECTIONS.map((s) => {
    const shown = shownIn(s.id);
    return `<!-- ${s.id}:start -->
<section id="${s.id}">
  <div class="wrap">
    <div class="sec-head">
      <div class="eyebrow">${s.name}</div>
      <h2>${s.title}</h2>
      <p class="lede">${s.lede}</p>
    </div>
    <div class="film-tabs" role="tablist" aria-label="${s.label}">
${shown.map((f, i) => `      <button type="button" role="tab" id="film-tab-${f.key}" aria-controls="film-${f.key}" aria-selected="${i ? "false" : "true"}" data-film="${f.key}">${f.tab} <span>${f.length}</span></button>`).join("\n")}
    </div>
${shown.map((f, i) => `    <div class="film" id="film-${f.key}" role="tabpanel" aria-labelledby="film-tab-${f.key}"${i ? " hidden" : ""}>
      <div class="film-stage">This film is drawn by the page itself, and needs a newer browser than this one.</div>
      <p class="film-note">${f.note} It loops. Click the stage to pause.</p>
    </div>`).join("\n")}
  </div>
</section>
<!-- ${s.id}:end -->

`;
  });
  // A film shown on its own, in the part of the tour about what it shows: no tab, just the stage and its note.
  const inline = parts.filter((f) => f.into).map((f) => ({ ...f, html: `<!-- film-${f.key}:start -->
      <div class="film film-inline" id="film-${f.key}">
        <div class="film-stage">This film is drawn by the page itself, and needs a newer browser than this one.</div>
        <p class="film-note">${f.note} It loops. Click the stage to pause.</p>
      </div>
      <!-- film-${f.key}:end -->` }));
  const code = `<!-- films-code:start -->
<!-- The films (the Films section, and the two shown beside what they show), written here by \`npm run tour:films\` (scripts/tour-films.ts)
     from the pages in docs/films/. Edit those and run it again, rather than changing anything between
     these markers. What follows is the styles the films share, each one's own rules and stage, then the code that draws it.
     Each is mounted in a shadow root, so nothing here meets the page's own styles, and takes its
     colours from the page. -->
<template id="film-css"><style>
${css}
</style></template>
${parts.map((f) => `${f.own ? `<template id="film-${f.key}-css"><style>\n${f.own}\n</style></template>\n` : ""}<template id="film-${f.key}-stage">
  <div class="stage" id="frame">
    ${f.stage}
  </div>
  ${f.controls}
</template>`).join("\n")}
<script>
(function () {
  if (!Element.prototype.attachShadow || !('content' in document.createElement('template'))) return;
  // The pack's names and words (window.TOUR_PACK, made by the tour's pack picker): each film reads them as TP.
  // The picker lists six crew members. The seventh, the Surveyor, is named here by pack, and everything else is the page's.
  var PAGE = window.TOUR_PACK, TP = Object.create(PAGE), SEVENTH = ${JSON.stringify(SEVENTH)};
  var seventh = function () {
    if (SEVENTH[PAGE.id]) return SEVENTH[PAGE.id];
    try { var j = JSON.parse(document.getElementById('outpost-pack').textContent); if (j.id === PAGE.id && j.crew.surveyor.name) return String(j.crew.surveyor.name); } catch (e) {}
    return SEVENTH.guild;
  };
  TP.name = function (r) { return r === 'surveyor' ? seventh() : PAGE.name(r); };
  TP.an = function (r) { var n = TP.name(r); return r === 'surveyor' ? (/^[aeiou]/i.test(n) ? 'an ' : 'a ') + n : PAGE.an(r); };
  TP.tr = function (text) { return PAGE.tr(String(text).split('Chief Engineer').join('\\u0003').split('Surveyor').join('\\u0003')).split('\\u0003').join(seventh()); };
  // The code that draws each film, given the shadow root its stage is in. It answers with show(yes or no).
  var DRAW = {
${parts.map((f) => `${f.key}: function (root) {\n${f.js}}`).join(",\n")}
  };
  var film = {};
  // A film is built the first time it is on screen, and only moves while it is.
  function mount(key) {
    var f = film[key], root = f.panel.querySelector('.film-stage').attachShadow({ mode: 'open' });
    root.appendChild(document.getElementById('film-css').content.cloneNode(true));
    var own = document.getElementById('film-' + key + '-css');
    if (own) root.appendChild(own.content.cloneNode(true));
    root.appendChild(document.getElementById('film-' + key + '-stage').content.cloneNode(true));
    // the stage's own description, in the pack's names and words
    root.querySelectorAll('[aria-label]').forEach(function (el) { el.setAttribute('aria-label', TP.tr(el.getAttribute('aria-label'))); });
    f.ctl = DRAW[key](root);
  }
  // A film is drawn from the names the pack had when it was built: after a pick, one that was built is built again.
  function rebuild(f) {
    var stage = f.panel.querySelector('.film-stage'), fresh = stage.cloneNode(false);
    if (f.ctl) { f.ctl.show(false); f.ctl.stop(); }
    f.ctl = null;
    stage.parentNode.replaceChild(fresh, stage);
  }
  // The films section has tabs, and its films move only while it is on screen. A film shown on its
  // own is a group of one, with no tab, that moves only while it is itself on screen (not while its tab is hidden).
  [${[...SECTIONS.map((s) => `{ id: '${s.id}', keys: [${shownIn(s.id).map((f) => `'${f.key}'`).join(", ")}] }`), ...inline.map((f) => `{ id: 'film-${f.key}', keys: ['${f.key}'] }`)].join(", ")}].forEach(function (sec) {
    var keys = sec.keys, active = keys[0], inView = false;
    function update() {
      keys.forEach(function (key) {
        var f = film[key], on = key === active;
        if (f.tab) { f.panel.hidden = !on; f.tab.setAttribute('aria-selected', on ? 'true' : 'false'); }
        if (on && inView && !f.ctl) mount(key);
        if (f.ctl) f.ctl.show(on && inView);
      });
    }
    window.addEventListener('tour-pack', function () {
      keys.forEach(function (key) { if (film[key] && film[key].ctl) rebuild(film[key]); });
      update();
    });
    keys.forEach(function (key) {
      film[key] = { panel: document.getElementById('film-' + key), tab: document.getElementById('film-tab-' + key), ctl: null };
      if (film[key].tab) film[key].tab.addEventListener('click', function () { active = key; update(); });
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) { inView = entries[entries.length - 1].isIntersecting; update(); }, { threshold: .2 }).observe(document.getElementById(sec.id));
    } else { inView = true; }
    update();
  });
})();
</script>
<!-- films-code:end -->
`;

  // Out with what was written last time, then in with this.
  let page = tour;
  const strip = (from: string, to: string) => {
    const i = page.indexOf(from);
    if (i < 0) return;
    const j = page.indexOf(to, i);
    if (j < 0) throw new Error(`"${from}" is in the tour without its "${to}"`);
    page = page.slice(0, i) + page.slice(j + to.length).replace(/^\n+/, "");
  };
  strip("/* films:start */", "/* films:end */\n");
  for (const s of SECTIONS) strip(`<!-- ${s.id}:start -->`, `<!-- ${s.id}:end -->`);
  strip("<!-- films-code:start -->", "<!-- films-code:end -->");
  for (const f of inline) {
    const from = `<!-- film-${f.key}:start -->`, to = `<!-- film-${f.key}:end -->`, i = page.indexOf(from), j = page.indexOf(to, i);
    if (i < 0 || j < 0) throw new Error(`The tour has no place for the ${f.key} film: put ${from} and ${to} where it goes (in ${f.into})`);
    page = page.slice(0, i) + f.html + page.slice(j + to.length);
  }
  const link = (s: (typeof SECTIONS)[number]) => `        <a href="#${s.id}">${s.name}</a>\n`;
  for (const s of SECTIONS) page = page.replace(link(s), "");
  const before = (marker: string, text: string) => { page = swap(page, marker, text + marker); };
  before("@media (max-width: 960px) {", styles);
  SECTIONS.forEach((s, i) => { before(s.before, sections[i]); before(s.linkBefore, link(s)); });
  before("</body>", code);
  return page;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = readFileSync(TOUR, "utf8"), next = withFilms(now);
  if (process.argv.includes("--check")) {
    if (next !== now) { console.error("docs/index.html is out of step with docs/films/. Run `npm run tour:films`."); process.exit(1); }
    console.log("docs/index.html has the films as they are in docs/films/.");
  } else if (next === now) {
    console.log("docs/index.html already has the films as they are in docs/films/.");
  } else {
    writeFileSync(TOUR, next);
    console.log(`Wrote the films into docs/index.html (${next.length.toLocaleString("en-US")} bytes).`);
  }
}
