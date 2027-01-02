// What a browser fetches before each built page can draw: the scripts and stylesheets its html names,
// and what those scripts import outright. A view loaded on opening (lazyView, ui/src/services/build.service.ts)
// isn't in it. CI runs this after `npm run ui:build` and fails when a page passes its budget, or when
// something meant to load later (LATER) is in the first load, however small it is.
//   npm run ui:budget     print each page's files and sizes, and check them (needs ui/dist)

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// The budget, in bytes as they're sent (gzip), for each page: about 3% over what it was when it was
// set (12/22/2026). Over it: first see what came in (the list this prints, against main's), and load it
// on opening if the first screen doesn't show it. If the first screen does, raise the number here, in
// the pull request that needs it, and say there what the bytes bought.
// (12/24/2026: index.html's scripts went from 332,000 to 334,000 for crew badges, which the first screen
// shows on the crew bar: the ten drawings and the two badge parts in the catalog's parts, and the
// badges' names for a card's count and hover. A crew member's shelf and how each badge is earned
// load with their page.)
// (12/29/2026: 334,000 to 336,000 for a Slack thread in a message, which the message box on the first
// screen does itself: reading a pasted Slack link, its chip, and reading the thread as the message is
// sent. The Slack panel of the + menu, and the reading of Slack's markup, load when it's opened.)
// (12/29/2026: 336,000 to 337,000 for the Walkthrough, of which the first screen shows the Walk through
// button beside an offered Push or Open a PR, and has /walkthrough in the / menu and the palette: the
// button, the command, and which runs of a conversation have a card under them. The card, its map, and
// asking for and reading a walkthrough load with the first card or the first press.)
// (12/31/2026: 337,000 to 337,500 for the shooting stars over Today's crew, of which the first screen has
// only the asking: Today fetches them when the brief has a merged pull request, and hands them to the
// crew's constellation. The stars, what's been seen and their stylesheet load then. It was at 337,000 exactly.)
export const BUDGET: Record<string, Sizes> = {
  "index.html": { js: 337_500, css: 67_000 },
  "hub.html": { js: 147_500, css: 70_000 },
};

// What loads later: each view, decoration scene and helper the page fetches when it's wanted, by its file
// in ui/. The build says which files are in which script and which are asked for later (ui/dist/chunks.json,
// written by ui/vite.config.ts), and the two have to agree: one of these in a page's first load fails,
// and so does a name here that nothing asks for later any more (it was renamed, or it's imported outright
// again), or one asked for later that isn't here. Add a new view as you add its lazyView; take a name out
// only when the first screen has come to show it.
export const LATER: readonly string[] = [
  ...["ActivityPage", "AgentDrawer", "BranchPicker", "CrewDialog", "Decor", "DraftTicketsDialog", "FileViewer", "FilesView", "JiraPage", "LayoutEditor",
    "MemoryHome", "ModelPicker", "NoteEditor", "OutpostTicketDialog", "ProjectDialog", "ProjectPage", "ProjectsOverview", "RatePage",
    "ShootingStars", "ShortcutSheet", "SlackLinks", "SlackPicker", "SlackPost", "Terminal", "TicketWizard", "TicketsPage", "TradingCard", "WeekCalendar"].map((name) => `src/components/${name}.tsx`),
  "src/browser/BrowserPanel.tsx", "src/browser/BrowserWindow.tsx",
  "src/constellation/Constellation.tsx", "src/egg/Barnstorm.tsx", "src/feed/Checks.tsx", "src/feed/PrDialog.tsx", "src/feed/ThreadStatus.tsx", "src/orbit/Orbit.tsx",
  "src/panels/Jobs.tsx", "src/panels/PullRequests.tsx", "src/panels/Usage.tsx",
  "src/slack/SlackView.tsx", "src/settings/DrivePage.tsx", "src/settings/PilotWindow.tsx", "src/settings/Settings.tsx", "src/settings/StatsPage.tsx",
  "src/standup/Standup.tsx", "src/styles/standup-view.css", "src/trail/Trail.tsx", "src/walkthrough/Card.tsx", "src/walkthrough/Walkthrough.tsx", "src/walkthrough/walks.ts", "src/whiteout/Whiteout.tsx",
  "src/scenes/arcade/Stack.tsx", ...["autumn", "halloween", "newyear", "spring", "winter"].map((id) => `src/scenes/${id}/pack.ts`),
  "src/utils/highlighter.ts",
];

// chunks.json: each built script's own source files, and the source files something asks for later.
export interface Chunks { chunks: Record<string, string[]>; later: string[] }

export interface Sizes { js: number; css: number }
export interface Fetched { file: string; kind: keyof Sizes; raw: number; gzip: number }

// The built files an html page names: its scripts, the scripts it preloads and its stylesheets.
export function named(html: string): string[] {
  const tags = html.match(/<(?:script|link)\b[^>]*>/g) ?? [];
  return tags.filter((tag) => tag.startsWith("<script") || /\brel="(?:modulepreload|stylesheet)"/.test(tag))
    .flatMap((tag) => /\b(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/.exec(tag)?.[1] ?? []);
}

// The scripts beside it that a built script imports outright (`import{a}from"./b.js"`, `import"./b.js"`), not those it asks for later (`import("./b.js")`).
export function imported(script: string): string[] {
  return [...script.matchAll(/\b(?:from|import)\s*["'`]\.\/([\w.-]+\.js)["'`]/g)].map(([, file]) => `assets/${file}`);
}

export function firstLoad(dist: string, page: string): Fetched[] {
  const queue = named(readFileSync(join(dist, page), "utf8"));
  if (!queue.some((file) => file.endsWith(".js")) || !queue.some((file) => file.endsWith(".css"))) {
    throw new Error(`${page} names no script or no stylesheet, so there's nothing to measure: has the build's html changed shape?`);
  }
  const seen = new Map<string, Fetched>();
  for (const file of queue) { // (grows as it goes)
    if (seen.has(file)) continue;
    const body = readFileSync(join(dist, file));
    const kind = file.endsWith(".css") ? "css" : "js";
    seen.set(file, { file, kind, raw: body.length, gzip: gzipSync(body, { level: 9 }).length });
    if (kind === "js") queue.push(...imported(body.toString("utf8")).filter((next) => existsSync(join(dist, next))));
  }
  return [...seen.values()];
}

export function total(files: Fetched[], kind: keyof Sizes) {
  const of = files.filter((f) => f.kind === kind);
  return { files: of.length, raw: of.reduce((n, f) => n + f.raw, 0), gzip: of.reduce((n, f) => n + f.gzip, 0) };
}

// What's over, a line for each; none when the page is within its budget.
export function over(page: string, files: Fetched[], budget: Sizes): string[] {
  return (["js", "css"] as const).flatMap((kind) => {
    const { gzip } = total(files, kind);
    return gzip <= budget[kind] ? [] : [`${page}: the first load's ${kind === "js" ? "scripts are" : "styles are"} ${num(gzip)} bytes gzipped, ${num(gzip - budget[kind])} over the budget of ${num(budget[kind])}.`];
  });
}

// Where the list of what loads later and the build disagree, a line for each.
export function listed(built: Chunks, later: readonly string[] = LATER): string[] {
  return [
    ...later.filter((src) => !built.later.includes(src)).map((src) => `ui/${src} is meant to load later, and nothing asks for it later (import("…")): it's imported outright, or it isn't there.`),
    ...built.later.filter((src) => !later.includes(src)).map((src) => `ui/${src} is asked for later (import("…")) and isn't in the list of what is.`),
  ];
}

// What's meant to load later and is in a page's first load, a line for each.
export function early(page: string, files: Fetched[], built: Chunks, later: readonly string[] = LATER): string[] {
  return files.flatMap(({ file, kind }) => {
    if (kind === "css") return [];
    const own = built.chunks[file];
    if (!own) throw new Error(`ui/dist/chunks.json doesn't know ${file}, which ${page} loads: was the page built with another version of ui/vite.config.ts?`);
    return own.filter((src) => later.includes(src)).map((src) => `${page}: ui/${src} is in the first load (${file}), and is meant to load later: something in the first load imports it outright.`);
  });
}

const num = (n: number) => n.toLocaleString("en-US");

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "ui", "dist");
  if (!existsSync(join(dist, "chunks.json"))) { console.error("There's no ui/dist/chunks.json: run npm run ui:build first."); process.exit(1); }
  const built = JSON.parse(readFileSync(join(dist, "chunks.json"), "utf8")) as Chunks;
  const wrong: string[] = listed(built);
  for (const [page, budget] of Object.entries(BUDGET)) {
    if (!existsSync(join(dist, page))) { console.error(`There's no ui/dist/${page}: run npm run ui:build first.`); process.exit(1); }
    const files = firstLoad(dist, page);
    console.log(`\n${page}${" ".repeat(Math.max(1, 44 - page.length))}${"raw".padStart(10)}${"gzip".padStart(10)}`);
    for (const f of files) console.log(`  ${f.file.padEnd(42)}${num(f.raw).padStart(10)}${num(f.gzip).padStart(10)}`);
    for (const kind of ["js", "css"] as const) {
      const t = total(files, kind);
      console.log(`  ${`${kind}, ${t.files} file${t.files === 1 ? "" : "s"}`.padEnd(42)}${num(t.raw).padStart(10)}${num(t.gzip).padStart(10)}  budget ${num(budget[kind])}`);
    }
    wrong.push(...early(page, files, built), ...over(page, files, budget));
  }
  if (wrong.length) {
    console.error(`\n${wrong.join("\n")}\nLoad on opening what the first screen doesn't show, or change the list or the budget in scripts/first-load.ts and say why.`);
    process.exit(1);
  }
}
