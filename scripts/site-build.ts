// Writes the Tour and the Promo page, each as one file with everything in it, from docs/site/:
// what the pages say (tour.ts, promo.ts, a file per chapter in chapters/, crew.ts, install.ts), one
// stylesheet (site.css) and one script (site.ts). The frame round the words is scripts/site-build/frame.ts,
// and every fact a page shows (the crew, the packs' names, the marks, the colours, the fonts) is read
// from the code as it builds (scripts/site-build/facts.ts). The built files are never edited by hand.
//
//   npm run site:build              write docs/next/tour.html and docs/next/promo.html
//   npm run site:build -- --check   say whether those two are in step with their source, and change nothing
//
// It writes nothing when the words are wrong (a crew member, a pack or a /command the code doesn't
// have, a link that goes nowhere) or a page is over its budget; tests/integration/site-build.test.ts
// holds the committed pages to the same.
//
// docs/next/ is where they are built while the pages are being rewritten: the live Tour (docs/index.html)
// and Promo page (docs/landing.html) are still the hand-edited ones. When the new pages take those
// paths, OUT and PAGES below are what changes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle, transform } from "esbuild";
import { CREW_LINES, PICKER_NOTE } from "../docs/site/crew.ts";
import { INSTALL } from "../docs/site/install.ts";
import { PROMO } from "../docs/site/promo.ts";
import { TOUR } from "../docs/site/tour.ts";
import { SPLASH_CSP } from "../src/services/outposts/ui-files.service.ts";
import { facts, ROOT, type Facts } from "./site-build/facts.ts";
import { promoPage, textOf, tourPage, type Built, type Content, type Measure } from "./site-build/frame.ts";

export const OUT = "docs/next";
export const PAGES = { tour: "tour.html", promo: "promo.html" } as const;
export type PageId = keyof typeof PAGES;

// The budgets. The plan the pages were rebuilt to (12/29/2026) gave each page a job and a size: the
// Tour is a ten-minute walk, the Promo page a one-minute read. These numbers are what keeps them
// that: the build writes nothing over them and the test fails.
//   words        what a reader reads in the page's <main>: not the top bar, the rail or the foot, not
//                a drawing, a "screenshot to take" note or an "in outline" tag.
//   bytes        the built file, everything in it: the fonts (63,816 bytes), in the Tour every
//                pack's marks, names and words (about 23,000), and each screenshot twice, light
//                and dark. Set at about a tenth over what the pages were with their fonts when
//                they were set (the Tour 125,600, the Promo page 92,000). The Tour is 64,000 under
//                that until it carries its fonts (mayCarryFonts, below).
//   chapterWords, chapterStops, stopWords, bullets
//                a chapter, and a stop in it: 60 to 90 words a stop, three bullets at most.
// Over one: first take something out. A stop goes in when one comes out; a chapter that needs more
// words gets them from another. Raise a number only when the page's job has grown, here, in the pull
// request that needs it, and say there what the words or the bytes bought. A picture's bytes are the
// usual reason: say which picture.
export const BUDGET = {
  tour: { words: 2_500, bytes: 138_000, parts: 9, stops: 24, chapterWords: 320, chapterStops: 4, stopWords: 90, bullets: 3 },
  promo: { words: 550, bytes: 101_000, parts: 5, stops: 0, chapterWords: 320, chapterStops: 0, stopWords: 90, bullets: 3 },
} as const satisfies Record<PageId, Budget>;
export type Budget = { words: number; bytes: number; parts: number; stops: number; chapterWords: number; chapterStops: number; stopWords: number; bullets: number };

// What's over, in words a writer can act on. Nothing over: an empty list.
export function over(page: PageId, measure: Measure, bytes: number, budget: Budget = BUDGET[page]): string[] {
  const name = page === "tour" ? "The Tour" : "The Promo page", part = page === "tour" ? "chapter" : "section";
  const out: string[] = [];
  const say = (what: string, is: number, may: number, unit: string) => { if (is > may) out.push(`${what} ${is.toLocaleString("en-US")} ${unit}, over its budget of ${may.toLocaleString("en-US")}.`); };
  say(`${name} is`, measure.words, budget.words, "words");
  say(`${name} is`, bytes, budget.bytes, "bytes");
  if (measure.parts.length !== budget.parts) out.push(`${name} has ${measure.parts.length} ${part}s, and its budget is ${budget.parts}.`);
  say(`${name} has`, measure.parts.reduce((n, p) => n + p.stops.length, 0), budget.stops, "stops");
  for (const p of measure.parts) {
    say(`The ${part} "${p.id}" is`, p.words, budget.chapterWords, "words");
    say(`The ${part} "${p.id}" has`, p.stops.length, budget.chapterStops, "stops");
    for (const s of p.stops) {
      say(`The stop "${s.title}" (${p.id}) is`, s.words, budget.stopWords, "words");
      say(`The stop "${s.title}" (${p.id}) has`, s.bullets, budget.bullets, "bullets");
    }
  }
  return out;
}

export const CONTENT: Content = { tour: TOUR, promo: PROMO, crew: CREW_LINES, pickerNote: PICKER_NOTE, install: INSTALL };

// What a built page says that the code has to agree with, whoever wrote it and however it got there:
// every /command is one the app has, the picker offers each pack the app comes with and no other,
// and the crew is the app's crew, all of them, wherever it's drawn.
export function disagrees(page: PageId, html: string, f: Facts): string[] {
  const out: string[] = [], name = page === "tour" ? "The Tour" : "The Promo page";
  const main = /<main>[^]*<\/main>/.exec(html)?.[0] ?? "";
  for (const [, command] of textOf(main).matchAll(/(?<![\w/.:@-])\/([a-z][a-z0-9-]*)/g)) if (!f.commands.has(command)) out.push(`${name} names /${command}, which isn't a command (src/shared/commands.ts).`);
  const offered = [...main.matchAll(/ data-pack="([^"]*)"/g)].map((m) => m[1]), packs = f.packs.map((p) => p.id);
  if (offered.length && offered.join() !== packs.join()) out.push(`${name}'s pack picker offers ${offered.join(", ")}; the app comes with ${packs.join(", ")}.`);
  const drawn = [...main.matchAll(/<span class="mark" data-who="([^"]*)"/g)].map((m) => m[1]);
  if (drawn.length % f.crew.length || drawn.some((id, i) => id !== f.crew[i % f.crew.length])) out.push(`${name} draws the crew as ${drawn.join(", ")}; the crew is ${f.crew.join(", ")}.`);
  for (const [, id] of main.matchAll(/ data-n="([^"]*)"/g)) if (!(f.crew as readonly string[]).includes(id)) out.push(`${name} names the crew member "${id}", which the code doesn't have.`);
  return out;
}

export type Site = Record<PageId, Built & { bytes: number }>;

let known: Promise<Facts> | undefined, script: Promise<string> | undefined;
// The pages' one script, as it goes into each of them.
const pageScript = () => script ??= bundle({
  entryPoints: [join(ROOT, "docs/site/site.ts")], bundle: true, write: false, minify: true, format: "iife", target: "es2022", legalComments: "none", logLevel: "silent",
}).then((out) => out.outputFiles[0].text.trim());

// The Tour may carry only what the policy an outpost serves it under lets it use (SPLASH_CSP), and
// fonts written in as data are the one thing here that policy decides: as it stands (12/29/2026) its
// font-src names Google's fonts for the old Tour and not data:, so a font in the page would be
// refused. The Tour is built with its fonts from the day the policy says `font-src data:`, and until
// then is set in the reader's own. The Promo page is only ever served by the site, and has them.
export const mayCarryFonts = (policy: string) => /(?:^|;)\s*font-src\s[^;]*\bdata:/.test(policy);

// Both pages, built from what docs/site/ says (or from `content`, for a test) and never written.
// Each comes with what it measures and everything wrong with it: `problems` empty means it may be written.
export async function build(content: Content = CONTENT, policy = SPLASH_CSP): Promise<Site> {
  const f = await (known ??= facts());
  const sheet = readFileSync(join(ROOT, "docs/site/site.css"), "utf8").trim(), js = await pageScript();
  const css = async (withFonts: boolean) => (await transform(f.css(sheet, withFonts), { loader: "css", minify: true })).code.trim();
  const made = { tour: tourPage(f, content, { css: await css(mayCarryFonts(policy)), js }), promo: promoPage(f, content, { css: await css(true), js }, PAGES.tour) };
  const site = {} as Site;
  for (const id of Object.keys(PAGES) as PageId[]) {
    const { html, measure, problems } = made[id], bytes = Buffer.byteLength(html);
    site[id] = { html, measure, bytes, problems: [...problems, ...disagrees(id, html, f), ...over(id, measure, bytes)] };
  }
  return site;
}

// Whether the files on disk are the ones this source builds: the names of those that aren't.
export function outOfStep(site: Site, dir = join(ROOT, OUT)): string[] {
  return (Object.keys(PAGES) as PageId[]).filter((id) => {
    const at = join(dir, PAGES[id]);
    return !existsSync(at) || readFileSync(at, "utf8") !== site[id].html;
  }).map((id) => `${OUT}/${PAGES[id]}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const site = await build(), ids = Object.keys(PAGES) as PageId[];
  const problems = ids.flatMap((id) => site[id].problems);
  for (const id of ids) {
    const { measure, bytes } = site[id], b = BUDGET[id];
    console.log(`${`${OUT}/${PAGES[id]}`.padEnd(22)} ${String(measure.words).padStart(5)} of ${b.words.toLocaleString("en-US")} words   ${bytes.toLocaleString("en-US").padStart(9)} of ${b.bytes.toLocaleString("en-US")} bytes`);
    for (const p of measure.parts) console.log(`  ${p.id.padEnd(18)} ${String(p.words).padStart(5)} words${p.stops.length ? `   stops: ${p.stops.map((s) => s.words).join(", ")}` : ""}${p.stub ? "   (in outline)" : ""}`);
  }
  if (problems.length) {
    console.error(`\nNothing written:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  const stale = outOfStep(site);
  if (process.argv.includes("--check")) {
    if (stale.length) { console.error(`\n${stale.join(" and ")} ${stale.length > 1 ? "are" : "is"} out of step with docs/site/. Run \`npm run site:build\`.`); process.exit(1); }
    console.log("\nBoth pages are as docs/site/ builds them.");
  } else if (!stale.length) {
    console.log("\nBoth pages were already as docs/site/ builds them.");
  } else {
    mkdirSync(join(ROOT, OUT), { recursive: true });
    for (const id of ids) writeFileSync(join(ROOT, OUT, PAGES[id]), site[id].html);
    console.log(`\nWrote ${stale.join(" and ")}.`);
  }
}
