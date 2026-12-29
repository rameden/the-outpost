// Writes the Tour and the Promo page, each as one file, from docs/site/: what the pages say (tour.ts,
// promo.ts, a file per chapter in chapters/, crew.ts, install.ts), one stylesheet (site.css) and one
// script (site.ts). The frame round the words is scripts/site-build/frame.ts, and every fact a page
// shows (the crew, the packs' names, the marks, the colours, the fonts) is read from the code as it
// builds (scripts/site-build/facts.ts). The built files are never edited by hand.
//
// A page has its words, styles, marks and script in it. Its fonts and its screenshots it links, as
// files beside it (FONTS_AT, SHOTS_AT below): ui/src/styles/fonts and docs/shots, which an outpost
// serves at /fonts/ and /shots/ and the public site keeps beside its pages.
//
//   npm run site:build              write docs/next/tour.html and docs/next/promo.html
//   npm run site:build -- --check   say whether those two are in step with their source, and change nothing
//
// It writes nothing when the words are wrong (a crew member, a pack or a /command the code doesn't
// have, a link that goes nowhere, a picture that isn't in docs/shots) or a page is over its budget;
// tests/integration/site-build.test.ts holds the committed pages to the same.
//
// docs/next/ is where they are built while the pages are being rewritten: the live Tour (docs/index.html)
// and Promo page (docs/landing.html) are still the hand-edited ones. When the new pages take those
// paths, OUT and PAGES below are what changes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle, transform } from "esbuild";
import { CREW_LINES, PICKER_NOTE } from "../docs/site/crew.ts";
import { INSTALL } from "../docs/site/install.ts";
import { PROMO } from "../docs/site/promo.ts";
import { TOUR } from "../docs/site/tour.ts";
import { facts, ROOT, type Facts } from "./site-build/facts.ts";
import { promoPage, textOf, tourPage, type Assets, type Built, type Content, type Measure } from "./site-build/frame.ts";

export const OUT = "docs/next";
export const PAGES = { tour: "tour.html", promo: "promo.html" } as const;
export type PageId = keyof typeof PAGES;

// Where a page's fonts and screenshots are, as the page writes it: the folders fonts/ and shots/
// beside the pages in docs/, so "../fonts/" from docs/next/ and "fonts/" once the pages are built
// into docs/ itself. Either way it lands in the same place in each of the three places a page is read:
//   served by an outpost   the Tour is /splash, so both are /fonts/… and /shots/…, which the outpost
//                          answers (src/services/outposts/site-files.service.ts);
//   on the public site     the pages are / and /about, so /fonts/… and /shots/… again, where
//                          scripts/site.sh puts them;
//   opened from disk       docs/shots/ is there, so the pictures show. There is no docs/fonts/ (the
//                          fonts are the app's, in ui/src/styles/fonts, and a second copy of them
//                          isn't kept), so a page opened from disk is set in the reader's own fonts.
const beside = (folder: string) => `${[relative(OUT, "docs"), folder].filter(Boolean).join("/")}/`;
export const FONTS_AT = beside("fonts"), SHOTS_AT = beside("shots");

// The budgets. The plan the pages were rebuilt to (12/29/2026) gave each page a job and a size: the
// Tour is a ten-minute walk, the Promo page a one-minute read. These numbers are what keeps them
// that: the build writes nothing over them and the test fails.
//   words        what a reader reads in the page's <main>: not the top bar, the rail or the foot, not
//                a drawing, a "screenshot to take" note or an "in outline" tag.
//   bytes        the built file alone: its words, styles and script, and in the Tour every pack's
//                marks, names and words (about 23,000). Not its fonts or its pictures, which are
//                files beside it. Set at about a tenth over what the pages were when the fonts came
//                out of them (the Tour 62,000, the Promo page 28,900).
//   pictures     how many places the page shows a screenshot: one a stop in the Tour, and in the
//                Promo page one over the four beats and one for each of the three reasons.
//   pictureBytes one screenshot's file. A page loads each as the reader comes to it, so this is
//                what a reader on a slow line waits for at one stop. The largest in docs/shots
//                was 145,014 bytes when this was set.
//   chapterWords, chapterStops, stopWords, bullets
//                a chapter, and a stop in it: 60 to 90 words a stop, three bullets at most.
// Over one: first take something out. A stop goes in when one comes out; a chapter that needs more
// words gets them from another. Raise a number only when the page's job has grown, here, in the pull
// request that needs it, and say there what the words or the bytes bought. A picture over its
// limit is saved again smaller (a lower quality, or cropped to what the stop is about) before the
// limit moves; one more picture than the budget takes another's place.
const PICTURE_BYTES = 150_000;
export const BUDGET = {
  tour: { words: 2_500, bytes: 68_000, parts: 9, stops: 24, chapterWords: 320, chapterStops: 4, stopWords: 90, bullets: 3, pictures: 24, pictureBytes: PICTURE_BYTES },
  promo: { words: 550, bytes: 32_000, parts: 5, stops: 0, chapterWords: 320, chapterStops: 0, stopWords: 90, bullets: 3, pictures: 4, pictureBytes: PICTURE_BYTES },
} as const satisfies Record<PageId, Budget>;
export type Budget = { words: number; bytes: number; parts: number; stops: number; chapterWords: number; chapterStops: number; stopWords: number; bullets: number; pictures: number; pictureBytes: number };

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
  say(`${name} has`, measure.pictures.length, budget.pictures, "pictures");
  for (const [file, size] of new Map(measure.pictures.flatMap((p) => p.files).map((f) => [f.name, f.bytes]))) say(`The picture docs/shots/${file} is`, size, budget.pictureBytes, "bytes");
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

// Both pages, built from what docs/site/ says (or from `content`, for a test) and never written.
// Each comes with what it measures and everything wrong with it: `problems` empty means it may be written.
export async function build(content: Content = CONTENT): Promise<Site> {
  const f = await (known ??= facts());
  const sheet = readFileSync(join(ROOT, "docs/site/site.css"), "utf8").trim();
  const assets: Assets = { css: (await transform(f.css(sheet, FONTS_AT), { loader: "css", minify: true })).code.trim(), js: await pageScript(), shotsAt: SHOTS_AT };
  const made = { tour: tourPage(f, content, assets), promo: promoPage(f, content, assets, PAGES.tour) };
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
    const files = [...new Map(measure.pictures.flatMap((p) => p.files).map((x) => [x.name, x.bytes]))];
    console.log(`  ${`${measure.pictures.length} of ${b.pictures} pictures`.padEnd(24)}${files.length ? `   ${files.map(([name, size]) => `${name} ${size.toLocaleString("en-US")}`).join(", ")} bytes (each may be ${b.pictureBytes.toLocaleString("en-US")})` : ""}`);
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
