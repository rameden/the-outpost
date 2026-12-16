// Brings the Parts Catalog's parts into the app after the catalog changes.
//
//   npx tsx scripts/parts-sync.ts <the catalog's project folder>
//
// The folder is the design system's `project/` as saved from its artifact ("The Parts Catalog"):
// it needs components/src/index.tsx and components/bundle.css. They become ui/src/parts/parts.tsx and
// ui/src/styles/parts.css, with the same changes every time:
//   - the theme-pack section (PC-49) goes: the app's packs and palettes are stores/themes.store.ts and
//     styles/palettes.css, and the catalog's copy would set a palette from its own storage key;
//   - the catalog's body rule and its copy of the palettes go from the stylesheet;
//   - cx comes from utils/format.ts; the icons keep the app's comments on what each is for;
//   - two React 19 typings the catalog writes for React 18 (Tooltip's timer and cloneElement).
// Tokens are not synced here: tokens.css and palettes.css carry the catalog's values by hand, since the
// app's are keyed on :root and the system's light/dark. Compare them when the catalog's tokens.json changes.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const from = process.argv[2];
if (!from) throw new Error("Usage: npx tsx scripts/parts-sync.ts <the catalog's project folder>");
const root = join(import.meta.dirname, "..");
const partsAt = join(root, "ui/src/parts/parts.tsx"), cssAt = join(root, "ui/src/styles/parts.css");

function cut(text: string, start: string, end: string, what: string): string {
  const s = text.indexOf(start), e = text.indexOf(end, s);
  if (s < 0 || e < 0) throw new Error(`Can't find ${what} in the catalog: has it moved?`);
  return text.slice(0, s) + text.slice(e);
}
function swap(text: string, old: string, next: string, what: string): string {
  if (!text.includes(old)) throw new Error(`Can't find ${what} in the catalog: has it changed? (Check by hand and update this script.)`);
  return text.replace(old, next);
}
const rule = "// ---------------------------------------------------------------------------\n";

// The parts.
let tsx = readFileSync(join(from, "components/src/index.tsx"), "utf8");
tsx = tsx.slice(tsx.indexOf('import * as React from "react";'));
tsx = `// The Parts Catalog: every piece of the page is drawn from these parts.
// Written by scripts/parts-sync.ts from the design system "The Parts Catalog" (its components/src/index.tsx):
// change a part in the catalog, then run the script, so the two stay one design. Each part draws with the
// pc-* classes in styles/parts.css and the tokens in styles/tokens.css and palettes.css, so it follows
// data-theme and data-palette with no props. What the catalog doesn't have yet: notes/parts-catalog-plan.md.

` + tsx;
tsx = cut(tsx, `${rule}// PC-49 Theme packs`, `${rule}// PC-50`, "the theme-pack section (PC-49)");
tsx = swap(tsx, 'import * as React from "react";', 'import * as React from "react";\nimport { cx } from "../utils/format.ts";', "the React import");
tsx = tsx.replace(/\/\*\* Joins class names[^\n]*\n(export )?function cx\([^]*?\n}\n/, "");
if (/function cx\(/.test(tsx)) throw new Error("The catalog's cx has changed shape: take it out by hand.");

// The icons: the catalog's set, with the app's comments where the names and paths are the same.
const iconsOf = (text: string) => {
  const s = text.indexOf("const ICONS = {"), e = text.indexOf("\n} as const;", s);
  if (s < 0 || e < 0) throw new Error("Can't find the icons.");
  return { s, e: e + "\n} as const;".length, body: text.slice(s, e + "\n} as const;".length) };
};
const paths = (body: string) => [...body.matchAll(/^\s+"?([A-Za-z0-9]+)"?:\s*"([^"]*)"/gm)].map((m) => `${m[1]}=${m[2]}`).join("\n");
const theirs = iconsOf(tsx), ours = iconsOf(readFileSync(partsAt, "utf8"));
if (paths(theirs.body) === paths(ours.body)) tsx = tsx.slice(0, theirs.s) + ours.body + tsx.slice(theirs.e);
else console.warn("The icons changed in the catalog: taken as they are there, without the app's comments.");
tsx = tsx.replace("const ICONS = {", "export const ICONS = {").replace("export export", "export");

// React 19's typings.
const timer = "React.useRef<ReturnType<typeof setTimeout>>()";
if (tsx.includes(timer)) tsx = tsx.replaceAll(timer, "React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)");
const clone = 'React.cloneElement(children, { "aria-describedby": id })';
if (tsx.includes(clone)) tsx = tsx.replace(clone, 'React.cloneElement(children as React.ReactElement<{ "aria-describedby"?: string }>, { "aria-describedby": id })');
// Pack words: a part never says "quest" outright (tests/integration/pack-words.test.ts). RunCard takes
// the pack's word from its caller, w("quest") and w("quests"); the Guild's is the default. Drop this
// once the catalog's RunCard takes the word itself.
const runCardHead = '`${quests} quest${quests === 1 ? "" : "s"} out`';
if (tsx.includes(runCardHead)) {
  tsx = swap(tsx, "  /** Quests the crew has out right now, counted in the head. */\n  quests?: number;\n",
    "  /** Quests the crew has out right now, counted in the head. */\n  quests?: number;\n  /** The pack's word for one quest and for several: [w(\"quest\"), w(\"quests\")]. */\n  questWords?: [string, string];\n", "RunCard's quests prop");
  tsx = swap(tsx, "export function RunCard({ steps, quests = 0, queued = [],", "export function RunCard({ steps, quests = 0, questWords = [\"quest\", \"quests\"], queued = [],", "RunCard's signature");
  tsx = tsx.replace(runCardHead, "`${quests} ${questWords[quests === 1 ? 0 : 1]} out`");
}
writeFileSync(partsAt, tsx);

// The stylesheet.
let css = readFileSync(join(from, "components/bundle.css"), "utf8");
css = css.replace(/^body \{[^\n]*\}\n/m, "");
css = cut(css, "/* PC-49 Theme packs: palettes", "/* end PC-49 palettes */", "the palettes (PC-49)").replace("/* end PC-49 palettes */\n", "");
css = swap(css, "/* The Parts Catalog parts. Every value comes from a token in tokens.css, so palettes and theme packs carry through. */",
  `/* The Parts Catalog's parts (parts/parts.tsx), written by scripts/parts-sync.ts from the catalog's
   components/bundle.css, less its body rule and its copy of the palettes (palettes.css has them). Every value
   comes from a token in tokens.css, so palettes and theme packs carry through. Only pc-* classes live here. */`, "the stylesheet's opening comment");
if (/^(body|html|:root|\*)\b/m.test(css)) throw new Error("The catalog's stylesheet styles the page itself now: take that rule out by hand.");
writeFileSync(cssAt, css);
console.log(`parts.tsx: ${tsx.split("\n").length} lines; parts.css: ${css.split("\n").length} lines.`);
