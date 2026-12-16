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
// The frame (phase 2) needs three things the catalog's parts don't have yet. Drop each patch once the
// catalog has it (notes/parts-catalog-plan.md, "Missing from the catalog").
// TopBar: the app's own logo (a link home, the machine tag) in place of the mark and name, and room
// for the chips the bar shows by themselves (a pause, a lost connection, a new version).
if (!tsx.includes("brand?: React.ReactNode")) {
  tsx = swap(tsx, "  /** Quiet icon buttons on the right. */\n  tools?: React.ReactNode;\n}",
    "  /** Quiet icon buttons on the right. */\n  tools?: React.ReactNode;\n  /** The app's own logo in place of the mark, \"Outpost\" and the place: a link home, a machine tag. */\n  brand?: React.ReactNode;\n  /** Chips after the decisions button: a pause, a lost connection, a new version. */\n  children?: React.ReactNode;\n}", "TopBar's props");
  tsx = swap(tsx, "export function TopBar({ place, logoSrc, decisions, onDecisions, status, tools }: TopBarProps) {",
    "export function TopBar({ place, logoSrc, decisions, onDecisions, status, tools, brand, children }: TopBarProps) {", "TopBar's signature");
  tsx = swap(tsx, '<div className="pc-top__brand">{logoSrc && <img src={logoSrc} alt="" />}<b>Outpost</b><span className="pc-label">{place}</span></div>',
    '<div className="pc-top__brand">{brand ?? <>{logoSrc && <img src={logoSrc} alt="" />}<b>Outpost</b><span className="pc-label">{place}</span></>}</div>', "TopBar's brand");
  tsx = swap(tsx, "        </Button>\n      )}\n      {status}", "        </Button>\n      )}\n      {children}\n      {status}", "TopBar's chips");
}
// MenuItem: a row that's a switch, on or off (Focus mode, Notifications), is a menuitemcheckbox, not a pick-one.
if (!tsx.includes("check?: boolean;")) {
  tsx = swap(tsx, "  /** Makes the row a pick-one choice with a tick. */\n  checked?: boolean;\n",
    "  /** Makes the row a pick-one choice with a tick. */\n  checked?: boolean;\n  /** With checked: a switch that's on or off (menuitemcheckbox) rather than a pick-one. */\n  check?: boolean;\n", "MenuItem's props");
  tsx = swap(tsx, "export function MenuItem({ icon, kbd, meta, danger, checked, className, children, ...rest }: MenuItemProps) {",
    "export function MenuItem({ icon, kbd, meta, danger, checked, check, className, children, ...rest }: MenuItemProps) {", "MenuItem's signature");
  tsx = swap(tsx, 'role={radio ? "menuitemradio" : "menuitem"}', 'role={radio ? (check ? "menuitemcheckbox" : "menuitemradio") : "menuitem"}', "MenuItem's role");
}
// NavItem: a conversation row carries its ⋯ menu inside its li, and the li is what's dragged.
if (!tsx.includes("after?: React.ReactNode;\n  /** Props for the li")) {
  tsx = swap(tsx, '  thread?: "live" | "idle";\n  children: React.ReactNode;\n}',
    '  thread?: "live" | "idle";\n  /** After the row\'s own button, inside its li: a quiet ⋯ or +, and a group\'s own NavList, which wraps under it. */\n  after?: React.ReactNode;\n  /** Props for the li itself: a class, draggable and its drag handlers. */\n  row?: React.LiHTMLAttributes<HTMLLIElement>;\n  children: React.ReactNode;\n}', "NavItem's props");
  tsx = swap(tsx, "export function NavItem({ icon, current, count, needs, aside, running, thread, className, children, ...rest }: NavItemProps) {\n  return (\n    <li>",
    "export function NavItem({ icon, current, count, needs, aside, running, thread, after, row, className, children, ...rest }: NavItemProps) {\n  return (\n    <li {...row} className={cx(after !== undefined && \"pc-nav__row\", row?.className)}>", "NavItem's li");
  tsx = swap(tsx, '{aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}\n      </button>\n    </li>',
    '{aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}\n      </button>\n      {after}\n    </li>', "NavItem's after");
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
// NavItem's row with buttons after it, and a group's own list under it (see the NavItem patch above).
if (!css.includes(".pc-nav__row")) css = swap(css, ".pc-nav__name {", ".pc-nav__row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }\n.pc-nav__row > .pc-nav__item { flex: 1; min-width: 0; }\n.pc-nav__row > .pc-nav { flex-basis: 100%; padding-left: var(--space-4); }\n.pc-nav__name {", "NavItem's row");
if (/^(body|html|:root|\*)\b/m.test(css)) throw new Error("The catalog's stylesheet styles the page itself now: take that rule out by hand.");
writeFileSync(cssAt, css);
console.log(`parts.tsx: ${tsx.split("\n").length} lines; parts.css: ${css.split("\n").length} lines.`);
