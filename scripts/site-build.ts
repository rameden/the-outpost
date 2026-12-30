// Writes the Tour, the Promo page and the Films page, each as one file, from docs/site/: what the
// pages say (tour.ts, promo.ts, films.ts, a file per chapter in chapters/, crew.ts, install.ts), one
// stylesheet (site.css) and one script (site.ts), and what a page has besides (ONLY below: tour.css
// with stepper.ts, reel.ts and dressing.ts; promo.css with film.ts, the Promo page's opening film;
// films.css with reel.ts; and reel.css, the rules for a film played where it stands, on both pages
// that play one). The frame round the words is
// scripts/site-build/frame.ts, and every fact a page shows (the crew, the packs' names, the marks,
// the colours, the fonts) is read from the code as it builds (scripts/site-build/facts.ts). The
// built files are never edited by hand.
//
// A page has its words, styles, marks and script in it. Its fonts and its screenshots it links, as
// files beside it (FONTS_AT, SHOTS_AT below): ui/src/styles/fonts and docs/shots, which an outpost
// serves at /fonts/ and /shots/ and the public site keeps beside its pages. A film is framed from
// docs/films (FILMS_AT), which an outpost serves at /films/ and the public site keeps there: the
// Promo page opens on one, and the Tour and the Films page frame one when its Play is pressed.
//
//   npm run site:build              write docs/index.html (the Tour), docs/landing.html (the Promo page) and docs/films.html
//   npm run site:build -- --check   say whether those three are in step with their source, and change nothing
//
// It writes nothing when the words are wrong (a crew member, a pack or a /command the code doesn't
// have, a link that goes nowhere, a picture that isn't in docs/shots or is still to be taken, a
// chapter still in outline) or a page is over its budget; tests/integration/site-build.test.ts
// holds the committed pages to the same.
//
// These are the live pages: an outpost serves the Tour at /splash and the Films page at /films
// (src/routes/page.routes.ts), and scripts/site.sh puts all three up on the public site, at /about,
// / and /films. A page links another by its file's name here (index.html, films.html), which works
// from docs/ as it stands; the outpost and site.sh each point those links at their own addresses.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundle, transform } from "esbuild";
import { CREW_LINES, PICKER_NOTE } from "../docs/site/crew.ts";
import { INSTALL } from "../docs/site/install.ts";
import { FILMS } from "../docs/site/films.ts";
import { PROMO } from "../docs/site/promo.ts";
import { TOUR } from "../docs/site/tour.ts";
import { facts, ROOT, type Facts } from "./site-build/facts.ts";
import { filmsPage, promoPage, textOf, tourPage, type Assets, type Built, type Content, type Measure } from "./site-build/frame.ts";

export const OUT = "docs";
export const PAGES = { tour: "index.html", promo: "landing.html", films: "films.html" } as const;
export type PageId = keyof typeof PAGES;

// Where a page's fonts, screenshots and films are, as the page writes it: the folders fonts/, shots/
// and films/ beside the pages in docs/ (worked out from OUT, so a page built into a folder under
// docs/ would write "../fonts/"). That lands in the same place in each of the three places a page is read:
//   served by an outpost   the Tour is /splash and the Films page /films, so they are /fonts/…,
//                          /shots/… and /films/…, which the outpost answers
//                          (src/services/outposts/site-files.service.ts);
//   on the public site     the pages are /, /about and /films, so /fonts/…, /shots/… and /films/…
//                          again, where scripts/site.sh puts them;
//   opened from disk       docs/shots/ is there, so the pictures show. There is no docs/fonts/ (the
//                          fonts are the app's, in ui/src/styles/fonts, and a second copy of them
//                          isn't kept), so a page opened from disk is set in the reader's own fonts.
const beside = (folder: string) => `${[relative(OUT, "docs"), folder].filter(Boolean).join("/")}/`;
export const FONTS_AT = beside("fonts"), SHOTS_AT = beside("shots"), FILMS_AT = beside("films");

// What a page has besides what every page has, added after it: its own rules after site.css, and
// its own scripts after site.ts, each bundled by itself. No page carries another's.
// (The Tour's: the run stepped through, a film played where it stands, then the outpost's name and
// pack, the pack picker and the rail. The Films page's: a film played where it stands, eight times.
// reel.css and reel.ts are that, on the two pages that have it.)
const ONLY: Record<PageId, { css: string[]; js: string[] }> = {
  tour: { css: ["docs/site/tour.css", "docs/site/reel.css"], js: ["docs/site/stepper.ts", "docs/site/reel.ts", "docs/site/dressing.ts"] },
  promo: { css: ["docs/site/promo.css"], js: ["docs/site/film.ts"] },
  films: { css: ["docs/site/films.css", "docs/site/reel.css"], js: ["docs/site/reel.ts"] },
};

// The budgets. The plan the pages were rebuilt to (12/29/2026) gave each page a job and a size: the
// Tour is a ten-minute walk, the Promo page a one-minute read, and the Films page is eight films
// with a line each. These numbers are what keeps them that: the build writes nothing over them and
// the test fails.
//   words        what a reader reads in the page's <main>: not the top bar, the rail or the foot, not
//                a drawing, a "screenshot to take" note or an "in outline" tag. A picture's caption
//                is read, so it counts; its alt text and a film's description are said in place of
//                the picture, and don't.
//                The Tour's was 2,500, set when five of its chapters were outlines. Raised to 2,750
//                on 12/30/2026, when chapters 5 to 9 and the FAQ were written (2,694). Trimmed
//                first: every new stop was cut toward 60 words (the 22 stops average 66), no
//                lede repeats its stops, and chapters 1, 3 and 4 gave back 83. What the 250
//                bought is the two things the page has that aren't stops: the FAQ's five answers
//                (203) and chapter 8's four promises, which take more words than four stops'
//                worth of pictures would have (278 for the chapter).
//   bytes        the built file alone: its words, styles and script, and in the Tour every pack's
//                marks, names and words (about 23,000). Not its fonts, its pictures or the Promo
//                page's film, which are files beside it. The Tour's was set at about a tenth over
//                what it was when the fonts came out of it (62,000). Raised to 82,000 on
//                12/29/2026, when chapters 1 to 4 were written whole (80,400, from 61,200). The
//                19,200 bought the run's five steps and the film's still and Play button in
//                chapter 1, as markup (5,800); chapters 3 and 4 written, six stops where two
//                outlines were (6,900), and chapter 2's two pictures (1,100): of all that, 8,400
//                is the fourteen pictures' own markup, two files and their words each; the rules
//                for the steps and the film (2,850); and stepper.ts and reel.ts (2,600). What
//                came out first: a film's description is said once on its still, not on each
//                side of it (640).
//                Raised to 105,000 on 12/30/2026, when chapters 5 to 9 and the FAQ were written
//                (102,500, from 80,400). The 22,100 bought chapters 5 to 9 as markup where five
//                outlines were (19,300: of that, 10,200 is fourteen more pictures' own markup, two
//                files and their words each, and the rest is fourteen stops, four promises and
//                the constellation's still and Play button); the FAQ (1,900); the rules for the
//                promises, the FAQ and its row in the rail (1,300); and the line of reel.ts that
//                presses the film's Play for you (50). What came out first: chapters 1, 3 and 4
//                trimmed (500).
//                The Promo page's was 32,000 for a page of five headings (28,900). Raised to 35,000
//                on 12/29/2026, when the page was written whole (33,700). First what only the Tour
//                uses came out of it, its rules and the script that dresses it (7,200 bytes: each
//                page now carries only its own, ONLY above), which left 21,700. The 12,000 since
//                bought the film act, the four beats, the three reasons and the way in, as markup
//                (3,800), their rules (4,400 more than the outline's), docs/site/film.ts, which
//                plays the film with the scroll and sets its captions (3,200), and the tags a
//                shared link unfolds from (700).
//                The Films page's is 30,000 for a page of 28,100: site.css and the top bar every
//                page has (about 17,000), the film's frame and its script (reel.css and reel.ts,
//                5,000), and eight films as markup, each with what it shows in words for a reader
//                who can't see it (6,000).
//   pictures     how many places the page shows a screenshot. In the Tour: one a stop (24), one for
//                each step of the run in chapter 1 (5), and a still for each of its two films, the
//                whole sky in chapter 1 and the constellation in chapter 5 (2). It was 24, a picture
//                a stop, until chapter 1 was written (12/29/2026): the run's steps and a film's
//                still are pictures too, and no stop gave one up for them. A reader loads each as
//                they come to it, and of the run's five only the step that's showing.
//                In the Promo page: one over the four beats and one for each of the three reasons.
//                In the Films page: a still for each film.
//   promises, promiseWords, promiseLines
//                chapter 8's promises, which stand where four stops would: four of them, each a
//                title, a sentence or two and at most three short lines, with no picture. They
//                count beside the stops, not among them: 22 stops and 4 promises today.
//   faq, faqWords
//                the questions after chapter 9: exactly five, each answer two or three sentences.
//                A sixth question takes another's place.
//   steps, stepWords
//                the run stepped through in chapter 1: five steps at most in a chapter, each a
//                heading and a line or two. Their words count toward the chapter's and the page's.
//   stops        in the Promo page, the reasons you'd want an outpost: three, each inside stopWords,
//                with no more short lines than `bullets`.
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
  tour: { words: 2_750, bytes: 105_000, parts: 9, stops: 24, chapterWords: 320, chapterStops: 4, stopWords: 90, bullets: 3, steps: 5, stepWords: 40, promises: 4, promiseWords: 70, promiseLines: 3, faq: 5, faqWords: 50, pictures: 31, pictureBytes: PICTURE_BYTES },
  promo: { words: 550, bytes: 35_000, parts: 5, stops: 3, chapterWords: 320, chapterStops: 3, stopWords: 70, bullets: 4, steps: 0, stepWords: 0, promises: 0, promiseWords: 0, promiseLines: 0, faq: 0, faqWords: 0, pictures: 4, pictureBytes: PICTURE_BYTES },
  films: { words: 400, bytes: 30_000, parts: 2, stops: 0, chapterWords: 320, chapterStops: 0, stopWords: 0, bullets: 0, steps: 0, stepWords: 0, promises: 0, promiseWords: 0, promiseLines: 0, faq: 0, faqWords: 0, pictures: 8, pictureBytes: PICTURE_BYTES },
} as const satisfies Record<PageId, Budget>;
export type Budget = { words: number; bytes: number; parts: number; stops: number; chapterWords: number; chapterStops: number; stopWords: number; bullets: number; steps: number; stepWords: number; promises: number; promiseWords: number; promiseLines: number; faq: number; faqWords: number; pictures: number; pictureBytes: number };

const NAMES: Record<PageId, string> = { tour: "The Tour", promo: "The Promo page", films: "The Films page" };

// What's over, in words a writer can act on. Nothing over: an empty list.
export function over(page: PageId, measure: Measure, bytes: number, budget: Budget = BUDGET[page]): string[] {
  const name = NAMES[page], part = page === "tour" ? "chapter" : page === "promo" ? "section" : "group", stop = page === "promo" ? "reason" : "stop", lines = page === "promo" ? "lines" : "bullets";
  const out: string[] = [];
  const say = (what: string, is: number, may: number, unit: string) => { if (is > may) out.push(`${what} ${is.toLocaleString("en-US")} ${unit}, over its budget of ${may.toLocaleString("en-US")}.`); };
  say(`${name} is`, measure.words, budget.words, "words");
  say(`${name} is`, bytes, budget.bytes, "bytes");
  if (measure.parts.length !== budget.parts) out.push(`${name} has ${measure.parts.length} ${part}s, and its budget is ${budget.parts}.`);
  say(`${name} has`, measure.parts.reduce((n, p) => n + p.stops.length, 0), budget.stops, `${stop}s`);
  for (const p of measure.parts) {
    say(`The ${part} "${p.id}" is`, p.words, budget.chapterWords, "words");
    say(`The ${part} "${p.id}" has`, p.stops.length, budget.chapterStops, `${stop}s`);
    for (const s of p.stops) {
      say(`The ${stop} "${s.title}" (${p.id}) is`, s.words, budget.stopWords, "words");
      say(`The ${stop} "${s.title}" (${p.id}) has`, s.bullets, budget.bullets, lines);
    }
    say(`The ${part} "${p.id}" has`, p.steps?.length ?? 0, budget.steps, "steps");
    for (const s of p.steps ?? []) say(`The step "${s.title}" (${p.id}) is`, s.words, budget.stepWords, "words");
    for (const s of p.promises ?? []) {
      say(`The promise "${s.title}" (${p.id}) is`, s.words, budget.promiseWords, "words");
      say(`The promise "${s.title}" (${p.id}) has`, s.lines, budget.promiseLines, "lines");
    }
  }
  say(`${name} has`, measure.parts.reduce((n, p) => n + (p.promises?.length ?? 0), 0), budget.promises, "promises");
  if (budget.faq && (measure.faq?.length ?? 0) !== budget.faq) out.push(`${name} has ${measure.faq?.length ?? 0} questions, and its budget is ${budget.faq}.`);
  for (const q of measure.faq ?? []) say(`The answer to "${q.q}" is`, q.words, budget.faqWords, "words");
  say(`${name} has`, measure.pictures.length, budget.pictures, "pictures");
  for (const [file, size] of new Map(measure.pictures.flatMap((p) => p.files).map((f) => [f.name, f.bytes]))) say(`The picture docs/shots/${file} is`, size, budget.pictureBytes, "bytes");
  return out;
}

export const CONTENT: Content = { tour: TOUR, promo: PROMO, films: FILMS, crew: CREW_LINES, pickerNote: PICKER_NOTE, install: INSTALL };

// What a built page says that the code has to agree with, whoever wrote it and however it got there:
// every /command is one the app has, the picker offers each pack the app comes with and no other,
// and the crew is the app's crew, all of them, wherever it's drawn.
export function disagrees(page: PageId, html: string, f: Facts): string[] {
  const out: string[] = [], name = NAMES[page];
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

let known: Promise<Facts> | undefined;
const scripts = new Map<string, Promise<string>>();
// A script as it goes into a page: the pages' one, and after it the page's own where it has one.
const bundled = (file: string) => scripts.get(file) ?? scripts.set(file, bundle({
  entryPoints: [join(ROOT, file)], bundle: true, write: false, minify: true, format: "iife", target: "es2022", legalComments: "none", logLevel: "silent",
}).then((out) => out.outputFiles[0].text.trim())).get(file)!;
const pageScript = async (id: PageId) => (await Promise.all(["docs/site/site.ts", ...ONLY[id].js].map(bundled))).join("\n");
// A page's stylesheet: what both have, then its own, with the app's colours and fonts written in.
export const sheetOf = (id: PageId) => ["docs/site/site.css", ...ONLY[id].css].map((file) => readFileSync(join(ROOT, file), "utf8").trim()).join("\n\n");
const pageSheet = async (id: PageId, f: Facts) => (await transform(f.css(sheetOf(id), FONTS_AT), { loader: "css", minify: true })).code.trim();

// Both pages, built from what docs/site/ says (or from `content`, for a test) and never written.
// Each comes with what it measures and everything wrong with it: `problems` empty means it may be written.
export async function build(content: Content = CONTENT): Promise<Site> {
  const f = await (known ??= facts());
  const assets = async (id: PageId): Promise<Assets> => ({ css: await pageSheet(id, f), js: await pageScript(id), shotsAt: SHOTS_AT, filmsAt: FILMS_AT, tourAt: PAGES.tour, filmsPageAt: PAGES.films });
  const made = { tour: tourPage(f, content, await assets("tour")), promo: promoPage(f, content, await assets("promo")), films: filmsPage(f, content, await assets("films")) };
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
    for (const p of measure.parts) console.log(`  ${p.id.padEnd(18)} ${String(p.words).padStart(5)} words${p.stops.length ? `   ${id === "promo" ? "reasons" : "stops"}: ${p.stops.map((s) => s.words).join(", ")}` : ""}${p.promises?.length ? `   promises: ${p.promises.map((s) => s.words).join(", ")}` : ""}${p.stub ? "   (in outline)" : ""}`);
    if (measure.faq?.length) console.log(`  ${"faq".padEnd(18)} ${String(measure.faq.reduce((n, q) => n + q.words, 0)).padStart(5)} words   answers: ${measure.faq.map((q) => q.words).join(", ")}`);
    for (const t of measure.todo ?? []) console.log(`  still to take: ${t}`);
  }
  if (problems.length) {
    console.error(`\nNothing written:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exit(1);
  }
  const stale = outOfStep(site);
  if (process.argv.includes("--check")) {
    if (stale.length) { console.error(`\n${stale.join(" and ")} ${stale.length > 1 ? "are" : "is"} out of step with docs/site/. Run \`npm run site:build\`.`); process.exit(1); }
    console.log("\nThe pages are as docs/site/ builds them.");
  } else if (!stale.length) {
    console.log("\nThe pages were already as docs/site/ builds them.");
  } else {
    mkdirSync(join(ROOT, OUT), { recursive: true });
    for (const id of ids) if (stale.includes(`${OUT}/${PAGES[id]}`)) writeFileSync(join(ROOT, OUT, PAGES[id]), site[id].html);
    console.log(`\nWrote ${stale.join(" and ")}.`);
  }
}
