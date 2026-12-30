// The facts the Tour and the Promo page show, read from the code as the pages are built, so neither
// page types one out: who the crew are and what each theme pack calls them (src/shared/packs.ts), how
// each is drawn (ui/src/config/marks.tsx), the colours for light, dark and the five palettes
// (ui/src/styles/tokens.css, palettes.css), the fonts (ui/src/styles/fonts), the screenshots
// (docs/shots), the /commands (src/shared/commands.ts) and the mark (docs/brand).
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { build } from "esbuild";
import { BUILT_IN } from "../../src/config/builtin.ts";
import { COMMAND_REGISTRY } from "../../src/shared/commands.ts";
import { PACKS, PACK_CREW, PACK_PALETTES, type PackCrewId, type PackWords } from "../../src/shared/packs.ts";
import { SITE_FILMS, SITE_FONTS, SITE_SHOT } from "../../src/services/outposts/site-files.service.ts";

export const ROOT = join(import.meta.dirname, "..", "..");
const read = (...at: string[]) => readFileSync(join(ROOT, ...at), "utf8");
const dataUri = (file: string, type: string) => `data:${type};base64,${readFileSync(join(ROOT, file)).toString("base64")}`;

// The cuts of the Outpost faces a page is set in: four of the app's eleven, 47,860 bytes of woff2.
// A page links them as files beside it and carries none (an outpost serves them at /fonts/, by the
// list in src/services/outposts/site-files.service.ts, which has to name each cut here). site.css
// uses only these; a weight it asks for beyond them is drawn from the nearest one here.
export const FACES: readonly { family: string; weight: number }[] = [
  { family: "Outpost Sans", weight: 400 },
  { family: "Outpost Sans", weight: 600 },
  { family: "Outpost Display", weight: 700 },
  { family: "Outpost Mono", weight: 400 },
];

export type PackFacts = {
  id: string; name: string; about: string;
  crew: Record<PackCrewId, { name: string; bare?: boolean; was?: string[] }>;
  words: PackWords;
  marks: Record<PackCrewId, string>;   // each mark as the inside of an <svg viewBox="0 0 24 24">
};
// A screenshot as a page needs it: the file's name in docs/shots, how big it is and how much it weighs.
export type Shot = { file: string; bytes: number; width: number; height: number };
export type Facts = {
  crew: readonly PackCrewId[];         // the seven, in the app's order
  packs: PackFacts[];                  // the packs the app comes with, the Guild first
  palettes: { id: string; name: string }[];
  commands: Set<string>;               // every /command's name, without the slash
  brand: string;                       // the mark, as an <svg> that takes the page's colours
  icon: string;                        // the favicon, as a data: address
  // A stylesheet with the parts that come from the app written in: the colours it uses, the crew's
  // colours and the fonts, as links to their files in the folder at `fontsAt` ("fonts/", "../fonts/").
  css: (sheet: string, fontsAt: string) => string;
  fonts: string[];                     // those files' names, in FACES' order
  shot: (name: string, side: "light" | "dark") => Shot | null;      // a screenshot in docs/shots, if it's there
  film: (file: string) => boolean;                                  // whether docs/films has that film, and an outpost would serve it (SITE_FILMS)
  films: readonly string[];                                         // every film an outpost serves (SITE_FILMS): the Films page has a place for each
  card: boolean;                                                    // whether docs/og.png, the picture a shared link shows, is there
  ground: { light: string; dark: string };                          // the page's own colour (--bg) on each side
  heading: (doc: string, anchor: string) => boolean;                // whether docs/<doc> has that heading
};

// ---------- The crew's marks ----------
// The app keeps them as React nodes; here each becomes the markup inside its <svg>. esbuild reads the
// app's file as it is and react-dom writes it out, so a mark redrawn in the app is redrawn here.
async function marks(): Promise<Record<string, Record<string, string>>> {
  const out = await build({
    stdin: {
      contents: `import { renderToStaticMarkup } from "react-dom/server";
import { PACK_MARKS } from "./ui/src/config/marks.tsx";
export const marks = Object.fromEntries(Object.entries(PACK_MARKS).map(([pack, by]) => [pack, Object.fromEntries(Object.entries(by).map(([who, node]) => [who, renderToStaticMarkup(node)]))]));`,
      resolveDir: ROOT, loader: "tsx",
    },
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", packages: "external", logLevel: "silent",
  });
  const made = { exports: {} as { marks: Record<string, Record<string, string>> } };
  new Function("module", "exports", "require", out.outputFiles[0].text)(made, made.exports, createRequire(import.meta.url));
  return made.exports.marks;
}

// ---------- The colours ----------
// A stylesheet's top-level rules, as [selector, its custom properties]. What's inside an @media is
// left out: the pages always say which side they're on (data-theme), so they need only the plain rules.
function rules(css: string): [string, Map<string, string>][] {
  const out: [string, Map<string, string>][] = [];
  const text = css.replace(/\/\*[^]*?\*\//g, "");
  for (let i = 0; i < text.length;) {
    const open = text.indexOf("{", i);
    if (open < 0) break;
    let depth = 1, close = open + 1;
    for (; close < text.length && depth; close++) depth += text[close] === "{" ? 1 : text[close] === "}" ? -1 : 0;
    const selector = text.slice(i, open).trim(), body = text.slice(open + 1, close - 1);
    if (!selector.startsWith("@")) out.push([selector, new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))]);
    i = close;
  }
  return out;
}

function colours(sheet: string, crew: readonly string[], palettes: readonly string[]): string {
  const tokens = rules(read("ui/src/styles/tokens.css")), others = rules(read("ui/src/styles/palettes.css"));
  const rule = (from: [string, Map<string, string>][], selector: string, file: string) => {
    const found = from.find(([s]) => s === selector)?.[1];
    if (!found) throw new Error(`${file} has no rule "${selector}": has the app's stylesheet changed shape?`);
    return found;
  };
  const light = rule(tokens, ":root", "tokens.css"), dark = rule(tokens, ':root[data-theme="dark"]', "tokens.css");
  // What the stylesheet uses, each crew member's colour, and whatever those are themselves made from.
  // (A property the stylesheet sets for itself, such as where the film's stage sits, isn't the app's.)
  const own = new Set([...sheet.replace(/\/\*[^]*?\*\//g, "").matchAll(/[{;\s](--[\w-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...sheet.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]).filter((name) => !own.has(name)).concat(crew.map((id) => `--c-${id}`)));
  for (const name of used) {
    const value = light.get(name);
    if (value === undefined) throw new Error(`The page's stylesheet (docs/site/*.css) uses ${name}, which ui/src/styles/tokens.css doesn't set.`);
    for (const m of value.matchAll(/var\((--[\w-]+)/g)) used.add(m[1]); // (a Set takes what's added as it's walked)
  }
  const block = (selector: string, from: Map<string, string>, scheme?: string) => {
    const lines = [...used].filter((n) => from.has(n)).map((n) => `${n}:${from.get(n)};`) // no space: a minifier keeps a custom property's value as written;
    return `${selector} { ${lines.join(" ")}${scheme ? ` color-scheme: ${scheme};` : ""} }`;
  };
  const out = [block(":root", light, "light"), block(':root[data-theme="dark"]', dark, "dark")];
  const swatch = (id: string, on: Map<string, string>, darkSide: boolean) =>
    `${darkSide ? '[data-theme="dark"] ' : ""}[data-palette-pick="${id}"] i { background: ${on.get("--accent") ?? (darkSide ? dark : light).get("--accent")}; }`;
  const swatches = [swatch("camp", light, false), swatch("camp", dark, true)];
  for (const id of palettes) {
    if (id === "camp") continue; // the camp's own colours are the ones above
    const day = rule(others, `:root[data-palette="${id}"]`, "palettes.css"), night = rule(others, `:root[data-palette="${id}"][data-theme="dark"]`, "palettes.css");
    out.push(block(`:root[data-palette="${id}"]`, day), block(`:root[data-palette="${id}"][data-theme="dark"]`, night));
    swatches.push(swatch(id, day, false), swatch(id, night, true));
  }
  return [...out, ...swatches, ...crew.map((id) => `[data-who="${id}"] { color: var(--c-${id}); }`)].join("\n");
}

// The page's own colour on each side, as the app sets it.
function ground(): { light: string; dark: string } {
  const tokens = rules(read("ui/src/styles/tokens.css"));
  const of = (selector: string) => {
    const value = tokens.find(([s]) => s === selector)?.[1].get("--bg");
    if (!value || !/^#[0-9a-f]{3,8}$/i.test(value)) throw new Error(`ui/src/styles/tokens.css sets no plain colour for --bg under "${selector}".`);
    return value;
  };
  return { light: of(":root"), dark: of(':root[data-theme="dark"]') };
}

// ---------- The fonts ----------
// Each face in FACES, found in the app's own @font-face list: its file's name.
function fonts(): { family: string; weight: number; file: string }[] {
  const listed = [...read("ui/src/styles/fonts.css").matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => ({
    family: /font-family:\s*"([^"]+)"/.exec(m[1])?.[1], style: /font-style:\s*(\w+)/.exec(m[1])?.[1], weight: Number(/font-weight:\s*(\d+)/.exec(m[1])?.[1]),
    file: /url\("\.\/fonts\/([\w-]+\.woff2)"\)/.exec(m[1])?.[1],
  }));
  return FACES.map((face) => {
    const at = listed.find((l) => l.family === face.family && l.weight === face.weight && l.style === "normal");
    if (!at?.file) throw new Error(`ui/src/styles/fonts.css has no ${face.family} at ${face.weight}: change FACES in scripts/site-build/facts.ts to a cut the app has.`);
    if (!SITE_FONTS.includes(at.file)) throw new Error(`${at.file} (${face.family} at ${face.weight}) isn't a font an outpost serves beside the Tour: add it to SITE_FONTS in src/services/outposts/site-files.service.ts.`);
    return { ...face, file: at.file };
  });
}

// ---------- The screenshots ----------
// How big a .webp is, read from the file's own first bytes (the repo has no image library): the
// three ways a WebP says it.
export function webpSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WEBP") return null;
  const kind = b.toString("latin1", 12, 16);
  if (kind === "VP8X") return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (kind === "VP8L") { const n = b.readUInt32LE(21); return { width: (n & 0x3fff) + 1, height: ((n >>> 14) & 0x3fff) + 1 }; }
  return null;
}

// A screenshot by name and side, when docs/shots has it under a name an outpost would serve
// (SITE_SHOT) and it reads as a WebP.
function shot(name: string, side: "light" | "dark"): Shot | null {
  const file = `${name}-${side}.webp`, at = join(ROOT, "docs/shots", file);
  if (!SITE_SHOT.test(file) || !existsSync(at)) return null;
  const body = readFileSync(at), size = webpSize(body);
  return size ? { file, bytes: body.length, ...size } : null;
}

// A heading's address as GitHub makes it: "## The crew" → the-crew.
const anchorOf = (heading: string) => heading.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-");

export async function facts(): Promise<Facts> {
  if (BUILT_IN.join() !== PACK_CREW.join()) throw new Error("src/config/builtin.ts and src/shared/packs.ts no longer list the same crew.");
  const crew = PACK_CREW, drawn = await marks();
  const packs = PACKS.filter((p) => !p.custom).map((p): PackFacts => {
    const missing = crew.filter((id) => !drawn[p.id]?.[id] || !p.crew[id]?.name);
    if (missing.length) throw new Error(`The ${p.name} pack has no name or no mark for ${missing.join(", ")} (src/shared/packs.ts, ui/src/config/marks.tsx).`);
    const each = <T>(of: (id: PackCrewId) => T) => Object.fromEntries(crew.map((id) => [id, of(id)])) as Record<PackCrewId, T>;
    return {
      id: p.id, name: p.name, about: p.about, words: { ...p.words },
      crew: each((id) => ({ name: p.crew[id].name, ...(p.crew[id].bare ? { bare: true } : {}), ...(p.crew[id].was ? { was: p.crew[id].was } : {}) })),
      marks: each((id) => drawn[p.id][id]),
    };
  });
  if (packs[0]?.id !== "guild") throw new Error("The Guild is no longer the first pack in src/shared/packs.ts: the pages are built in its words.");
  const palettes = PACK_PALETTES.map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));

  const mark = read("docs/brand/outpost-mark-small-on-light.svg");
  if (!mark.includes("#14233F") || !mark.includes("#B97A12")) throw new Error("docs/brand/outpost-mark-small-on-light.svg has new colours: say which is the ink and which the dot in scripts/site-build/facts.ts.");
  const brand = mark.replace(/<svg[^>]*>/, '<svg viewBox="0 0 200 200" aria-hidden="true">').replaceAll("#14233F", "currentColor").replaceAll("#B97A12", "var(--accent)").trim();

  const faces = fonts();
  const fontCss = (at: string) => faces.map((face) => `@font-face { font-family: "${face.family}"; font-style: normal; font-weight: ${face.weight}; font-display: swap; src: url("${at}${face.file}") format("woff2"); }`).join("\n");
  const headings = new Map<string, Set<string>>();
  return {
    crew, packs, palettes, brand,
    commands: new Set(COMMAND_REGISTRY.flatMap((c) => [c.name, ...("aliases" in c ? c.aliases : [])])),
    icon: dataUri("docs/brand/favicon.svg", "image/svg+xml"),
    css: (sheet, fontsAt) => `${fontCss(fontsAt)}\n${colours(sheet, crew, palettes.map((p) => p.id))}\n${sheet}`,
    fonts: faces.map((face) => face.file),
    shot,
    film: (file) => SITE_FILMS.includes(file) && existsSync(join(ROOT, "docs/films", file)),
    films: SITE_FILMS,
    card: existsSync(join(ROOT, "docs/og.png")),
    ground: ground(),
    heading: (doc, anchor) => {
      if (!/^[\w-]+\.md$/.test(doc) || !existsSync(join(ROOT, "docs", doc))) return false;
      if (!headings.has(doc)) headings.set(doc, new Set([...read("docs", doc).matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => anchorOf(m[1]))));
      return !anchor || headings.get(doc)!.has(anchor);
    },
  };
}
