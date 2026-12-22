// What a browser fetches before each built page can draw: the scripts and stylesheets its html names,
// and what those scripts import outright. A view loaded on opening (lazyView, ui/src/services/build.service.ts)
// isn't in it. CI runs this after `npm run ui:build` and fails when a page passes its budget, so a
// view that slips back into the first load is noticed the day it does.
//   npm run ui:budget     print each page's files and sizes, and check them (needs ui/dist)

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// The budget, in bytes as they're sent (gzip), for each page: about 3% over what it was when it was
// set (12/22/2026). Over it: first see what came in (the list this prints, against main's), and load it
// on opening if the first screen doesn't show it. If the first screen does, raise the number here, in
// the pull request that needs it, and say there what the bytes bought.
export const BUDGET: Record<string, Sizes> = {
  "index.html": { js: 332_000, css: 67_000 },
  "hub.html": { js: 147_500, css: 70_000 },
};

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

const num = (n: number) => n.toLocaleString("en-US");

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "ui", "dist");
  const wrong: string[] = [];
  for (const [page, budget] of Object.entries(BUDGET)) {
    if (!existsSync(join(dist, page))) { console.error(`There's no ui/dist/${page}: run npm run ui:build first.`); process.exit(1); }
    const files = firstLoad(dist, page);
    console.log(`\n${page}${" ".repeat(Math.max(1, 44 - page.length))}${"raw".padStart(10)}${"gzip".padStart(10)}`);
    for (const f of files) console.log(`  ${f.file.padEnd(42)}${num(f.raw).padStart(10)}${num(f.gzip).padStart(10)}`);
    for (const kind of ["js", "css"] as const) {
      const t = total(files, kind);
      console.log(`  ${`${kind}, ${t.files} file${t.files === 1 ? "" : "s"}`.padEnd(42)}${num(t.raw).padStart(10)}${num(t.gzip).padStart(10)}  budget ${num(budget[kind])}`);
    }
    wrong.push(...over(page, files, budget));
  }
  if (wrong.length) {
    console.error(`\n${wrong.join("\n")}\nLoad on opening what the first screen doesn't show, or raise the budget in scripts/first-load.ts and say why.`);
    process.exit(1);
  }
}
