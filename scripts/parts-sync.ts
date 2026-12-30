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
//   - two React 19 typings the catalog writes for React 18 (Tooltip's timer and cloneElement);
//   - the app patches at the end: one modal stack, and what Confirm, ShortcutSheet and Palette lack.
// The catalog's own site (docs/parts.html) is written from the same folder: npm run parts:site -- <the folder>.
// Tokens are not synced here: tokens.css and palettes.css carry the catalog's values by hand, since the
// app's are keyed on :root and the system's light/dark. Compare them when the catalog's tokens.json changes.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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
  if (text.indexOf(old) !== text.lastIndexOf(old)) throw new Error(`${what} is in the catalog more than once now: give the patch more of its text.`);
  return text.replace(old, next);
}
const rule = "// ---------------------------------------------------------------------------\n";

// The parts.
// The catalog's version, from the VERSION.txt saved beside its project folder ("Catalog version 1797483743-d1f8, …").
const versionAt = join(from, "../VERSION.txt");
const version = existsSync(versionAt) ? readFileSync(versionAt, "utf8").match(/Catalog version ([\w-]+)/)?.[1] : undefined;
let tsx = readFileSync(join(from, "components/src/index.tsx"), "utf8");
tsx = tsx.slice(tsx.indexOf('import * as React from "react";'));
tsx = `// The Parts Catalog: every piece of the page is drawn from these parts.
// Written by scripts/parts-sync.ts from the design system "The Parts Catalog" (its components/src/index.tsx):
// change a part in the catalog, then run the script, so the two stay one design. Each part draws with the
// pc-* classes in styles/parts.css and the tokens in styles/tokens.css and palettes.css, so it follows
// data-theme and data-palette with no props. What the catalog doesn't have yet: notes/parts-catalog-plan.md.
${version ? `// Catalog version ${version}.\n` : ""}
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
// App patch (parts-sync.ts): icons the app needs that the catalog's set doesn't have yet, each added at the
// end of the set and marked there. Put one into the catalog, then drop it here; this script stops when the
// catalog has an icon of the same name.
const APP_ICONS: [name: string, path: string, what: string][] = [
  ["mic", "M12 3.500a3 3 0 00-3 3v5a3 3 0 006 0v-5a3 3 0 00-3-3zM6 11.500a6 6 0 0012 0M12 17.500V21M9 21h6", "a microphone: dictation in the message box (TalkButton)"],
];
const appIcon = ([name, path, what]: (typeof APP_ICONS)[number]) => `  ${name}: "${path}", // App patch (parts-sync.ts): ${what}\n`;
const theirs = iconsOf(tsx), ours = iconsOf(readFileSync(partsAt, "utf8"));
for (const [name] of APP_ICONS) if (new RegExp(`^\\s+"?${name}"?:`, "m").test(theirs.body)) throw new Error(`The catalog has a ${name} icon now: drop it from APP_ICONS (and check the path is the one the app wants).`);
const oursBody = APP_ICONS.reduce((body, icon) => body.replace(appIcon(icon), ""), ours.body); // the app's copy, less the icons this script adds
if (paths(theirs.body) === paths(oursBody)) tsx = tsx.slice(0, theirs.s) + oursBody + tsx.slice(theirs.e);
else console.warn("The icons changed in the catalog: taken as they are there, without the app's comments.");
tsx = tsx.replace("const ICONS = {", "export const ICONS = {").replace("export export", "export");
{
  const end = iconsOf(tsx).e - "} as const;".length;
  tsx = tsx.slice(0, end) + APP_ICONS.map(appIcon).join("") + tsx.slice(end);
}

// React 19's typings.
const timer = "React.useRef<ReturnType<typeof setTimeout>>()";
if (tsx.includes(timer)) tsx = tsx.replaceAll(timer, "React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)");
const clone = 'React.cloneElement(children, { "aria-describedby": [children.props["aria-describedby"], id].filter(Boolean).join(" ") })';
if (tsx.includes(clone)) tsx = tsx.replace(clone, '((el: React.ReactElement<{ "aria-describedby"?: string }>) => React.cloneElement(el, { "aria-describedby": [el.props["aria-describedby"], id].filter(Boolean).join(" ") }))(children as React.ReactElement<{ "aria-describedby"?: string }>)');
else if (/cloneElement\(children, \{ "aria-describedby"/.test(tsx)) throw new Error("Tooltip's cloneElement has changed: check the React 19 typing for it.");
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

// App patches: what the app needs from a part that the catalog doesn't have yet. Each is marked in
// parts.tsx with "App patch (parts-sync.ts)". Put each into the catalog, then drop it here; this script
// stops when the catalog's text a patch looks for has moved.

// 1. One modal stack for the page: the app's hooks/useModal.ts. The catalog's useModal keeps a stack of
// its own, which the app's full-screen views (Settings, Orbit, Trail…) aren't on, so a part's Dialog
// over one of them took Escape alongside it, and closed both. The app's also orders an overlay drawn
// inside another under it and leaves a menu or a question on top to answer Escape first.
const stackStart = "const modalStack: number[] = [];", stackEnd = `${rule}// PC-52 Overlay`;
const signature = "export function useModal(box: React.RefObject<HTMLElement | null>, onClose: () => void, active = true) {";
if (!tsx.includes(signature)) throw new Error("The catalog's useModal takes something else now: check the app patch for the modal stack.");
// modalZ stays, since every modal part calls it, but places nothing: the page gives each modal a layer of its
// own (styles/dialog.css: Settings 50, a part's modal 55, a question 60), so one opened from Settings draws
// above it however deep the stack is.
if (!/\nexport function modalZ\(depth: number, layer: 0 \| 1 = 1\): number \| undefined \{/.test(tsx)) throw new Error("Can't find the catalog's modalZ: check the app patch for the modal stack.");
const modalZ = `/** App patch (parts-sync.ts): the page layers its modals itself (styles/dialog.css), so a part's modal isn't placed by its depth. */
export function modalZ(_depth: number, _layer: 0 | 1 = 1): number | undefined {
  return undefined;
}
`;
tsx = cut(tsx, stackStart, stackEnd, "the catalog's modal stack").replace(stackEnd, `${modalZ}
// App patch (parts-sync.ts): the page has one stack, hooks/useModal.ts, which the app's own overlays
// (Settings, Orbit, Trail, Constellation, Standup) are on too, so only the top one takes Escape.
/** Puts a modal on the page's one stack: only the top one takes Escape and keeps Tab inside itself. Focus goes back where it was when it closes. Returns its depth (0 for the first). */
${signature}
  return usePageModal(box, { onClose, active });
}

${stackEnd}`);
tsx = swap(tsx, 'import { cx } from "../utils/format.ts";', 'import { cx } from "../utils/format.ts";\nimport { useModal as usePageModal } from "../hooks/useModal.ts"; // App patch (parts-sync.ts): one modal stack', "the cx import");

// App patch (parts-sync.ts): a seventh crew member, Velocity's own (the Outrider, id "outrider"), who is with
// the crew only while Velocity is on. The catalog's Crew names the six and "other"; the app adds "outrider",
// so Avatar, CrewMark, CrewStrip, CrewBar and every part that colours by crew can show them in a colour of
// their own (--c-outrider and --c-outrider-ink in tokens.css; the rules are added to the stylesheet below).
if (!tsx.includes('"outrider"')) tsx = swap(tsx, 'export type Crew = "quartermaster" | "scout" | "scribe" | "artificer" | "warden" | "wizard" | "other";',
  'export type Crew = "quartermaster" | "scout" | "scribe" | "artificer" | "warden" | "wizard" | "outrider" /* App patch (parts-sync.ts): Velocity\'s crew member */ | "other";', "the Crew type");
// Their line drawing under the Guild, as the six have theirs in CREW_MARKS: a horse's head, the same paths
// as PACK_MARKS.guild.outrider in ui/src/config/marks.tsx (a test holds the two together). And CrewMark
// takes a mark, as Avatar does, so the ring on its own (Velocity's bar, a crew strip) can show the pack's.
{
  const at = tsx.indexOf("export const CREW_MARKS"), end = tsx.indexOf("\n};", at);
  if (at < 0 || end < 0) throw new Error("Can't find CREW_MARKS in the catalog: has it moved?");
  if (!tsx.slice(at, end).includes("outrider:")) {
    tsx = tsx.slice(0, end) + '\n  outrider: <><path d="M7.6 20.8 C8.4 18 9.4 16 9 14.2 L5.4 14.4 C3.8 14.4 3 13 3.6 11.6 L5.2 9.2 C6.4 7.2 8 5.6 9.8 4.8 L11 2.6 L12.6 4.6 C16.6 5 19.2 8.6 19.2 13.6 C19.2 16.4 18.6 18.8 18 20.8 Z" /><path d="M10.2 8.6 V8.8" /></>, // App patch (parts-sync.ts): Velocity\'s crew member' + tsx.slice(end);
  }
}
// App patch (parts-sync.ts): the Surveyor (id "surveyor"), the seventh of the camp's own, whom the catalog
// doesn't draw yet. Added to Crew beside the Outrider, with their Guild drawing (a set square, the same paths
// as PACK_MARKS.guild.surveyor in ui/src/config/marks.tsx; a test holds the two together) and a colour of
// their own (--c-surveyor and --c-surveyor-ink in tokens.css; the rules are added to the stylesheet below).
// Dropped once the catalog has them.
if (!tsx.includes('"surveyor"')) tsx = swap(tsx, '"wizard" | "outrider"', '"wizard" | "surveyor" /* App patch (parts-sync.ts): the senior engineer */ | "outrider"', "the Crew type, for the Surveyor");
{
  const at = tsx.indexOf("export const CREW_MARKS"), end = tsx.indexOf("\n};", at);
  if (at < 0 || end < 0) throw new Error("Can't find CREW_MARKS in the catalog: has it moved?");
  if (!tsx.slice(at, end).includes("surveyor:")) {
    tsx = tsx.slice(0, end) + '\n  surveyor: <><path d="M2.8 2.4 V21.4 H21.8 Z" /><path d="M7 12 V17.2 H12.2 Z" /></>, // App patch (parts-sync.ts): the senior engineer' + tsx.slice(end);
  }
}
tsx = swap(tsx, "  /** A letter in the ring for a member with no drawing (anyone outside the six). */\n  initial?: string;\n",
  "  /** A letter in the ring for a member with no drawing (anyone outside the six). */\n  initial?: string;\n  /** App patch (parts-sync.ts). Paths in a 24-unit box to draw in place of the default mark, as on Avatar: the pack's picture of them. */\n  mark?: React.ReactNode;\n", "CrewMark's initial prop");
tsx = swap(tsx, "export function CrewMark({ crew, label, size = 16, initial, state }: CrewMarkProps) {\n  return (\n    <Avatar crew={crew} label=",
  "export function CrewMark({ crew, label, size = 16, initial, state, mark }: CrewMarkProps) {\n  return (\n    <Avatar crew={crew} mark={mark} label=", "CrewMark");

// 2. Confirm: a body of more than one paragraph (or a list, a fieldset) isn't put inside a <p>; and
// `ready` (false: the act can't go ahead yet, as while Move waits for an outpost to be picked) disables
// the act without busy's spinner, and leaves Cancel alone.
tsx = swap(tsx, "  /** The act is under way: the button waits and says so. */\n  busy?: boolean;\n",
  "  /** The act is under way: the button waits and says so. */\n  busy?: boolean;\n  /** App patch (parts-sync.ts). False: the act can't go ahead yet (nothing picked). Its button is disabled, without busy's spinner; Cancel stays. */\n  ready?: boolean;\n", "Confirm's busy prop");
tsx = swap(tsx, "export function Confirm({ title, children, action, danger, busy, cancelLabel", "export function Confirm({ title, children, action, danger, busy, ready = true, cancelLabel", "Confirm's signature");
tsx = swap(tsx, `if (ev.key === "Enter" && !(ev.target instanceof HTMLButtonElement) && !busy) {`, `if (ev.key === "Enter" && !(ev.target instanceof HTMLButtonElement) && !busy && ready) {`, "Confirm's Enter");
tsx = swap(tsx, `<Button variant={danger ? "danger" : "primary"} className="pc-confirm__go" onClick={onConfirm}
            disabled={busy}`, `<Button variant={danger ? "danger" : "primary"} className="pc-confirm__go" onClick={onConfirm}
            disabled={busy || !ready}`, "Confirm's act button");
tsx = swap(tsx, `{children && <div className="pc-dialog__body" id={bodyId}><p>{children}</p></div>}`,
  `{children && <div className="pc-dialog__body" id={bodyId}>{/* App patch (parts-sync.ts): paragraphs of its own aren't put in a <p> */}{React.Children.toArray(children).every(c => typeof c === "string" || typeof c === "number") ? <p>{children}</p> : children}</div>}`, "Confirm's body");

// `also`: another way on, drawn between Cancel and the act (the locked terminal's "Unlock and run here").
tsx = swap(tsx, "  cancelLabel?: string;\n  onConfirm: () => void;", "  cancelLabel?: string;\n  /** App patch (parts-sync.ts). Another way on, an outline Button between Cancel and the act. */\n  also?: React.ReactNode;\n  onConfirm: () => void;", "Confirm's also prop");
tsx = swap(tsx, "busy, ready = true, cancelLabel = \"Cancel\", onConfirm, onCancel }: ConfirmProps", "busy, ready = true, cancelLabel = \"Cancel\", also, onConfirm, onCancel }: ConfirmProps", "Confirm's signature with also");
tsx = swap(tsx, `onClick={onCancel} disabled={busy}>{cancelLabel}</Button>\n`, `onClick={onCancel} disabled={busy}>{cancelLabel}</Button>\n          {also /* App patch (parts-sync.ts) */}\n`, "Confirm's also button");

// 3. Shortcut sheet: each group is a region named for where its keys work.
tsx = swap(tsx, `{groups.map(g => (
          <section key={g.title}>`, `{groups.map(g => (
          <section key={g.title} aria-label={g.title /* App patch (parts-sync.ts): a named region */}>`, "the shortcut sheet's groups");

// Banner: one that sits inside something that speaks for it (a page's dialog, which the browser says
// through its own live region; a line under a live region that was there before it) isn't a live region itself.
tsx = swap(tsx, "  actions?: React.ReactNode;\n  onClose?: () => void;\n}\n\nconst BANNER_GLYPH",
  "  actions?: React.ReactNode;\n  onClose?: () => void;\n  /** App patch (parts-sync.ts). False: not a status or alert of its own, for a banner inside something that is said another way. */\n  live?: boolean;\n}\n\nconst BANNER_GLYPH", "Banner's live prop");
tsx = swap(tsx, `export function Banner({ tone = "info", blocking, title, children, actions, onClose }: BannerProps) {
  return (
    <div className={cx("pc-banner", blocking && "pc-banner--blocking")} data-tone={tone} role={tone === "bad" ? "alert" : "status"}>`,
  `export function Banner({ tone = "info", blocking, title, children, actions, onClose, live = true }: BannerProps) {
  return (
    <div className={cx("pc-banner", blocking && "pc-banner--blocking")} data-tone={tone} role={!live ? undefined : tone === "bad" ? "alert" : "status"}>`, "Banner's role");

// 4. Palette: the app's palette ranks what's typed itself, loosely, and adds files and tickets as they're
// found, so it keeps the query (query, onQuery) and the items are shown as given. It's named (label),
// says why nothing matches (empty) and moves eight at a time on PageUp and PageDown.
tsx = swap(tsx, `  onClose: () => void;
  placeholder?: string;
}

/** ⌘K:`, `  onClose: () => void;
  placeholder?: string;
  /** App patch (parts-sync.ts). What's typed, kept by the caller, who narrows and ranks the items: they're shown as given. */
  query?: string;
  onQuery?: (query: string) => void;
  /** App patch (parts-sync.ts). The palette's name. Default "Command palette". */
  label?: string;
  /** App patch (parts-sync.ts). Said when nothing matches. Default "Nothing matches." */
  empty?: React.ReactNode;
}

/** ⌘K:`, "the palette's props");
tsx = swap(tsx, `export function Palette({ items, onPick, onClose, placeholder = "Type a command or search" }: PaletteProps) {
  const [q, setQ] = React.useState("");`, `export function Palette({ items, onPick, onClose, placeholder = "Type a command or search", query, onQuery, label = "Command palette", empty = "Nothing matches." }: PaletteProps) {
  const [own, setOwn] = React.useState("");
  const q = query ?? own, setQ = onQuery ?? setOwn;`, "the palette's signature");
tsx = swap(tsx, "  const shown = items.filter(it => it.label.toLowerCase().includes(q.trim().toLowerCase()));",
  "  const shown = query !== undefined ? items : items.filter(it => it.label.toLowerCase().includes(q.trim().toLowerCase()));", "the palette's filter");
tsx = swap(tsx, "const go = { ArrowDown: (at + 1) % n, ArrowUp: (at - 1 + n) % n, Home: 0, End: n - 1 } as Record<string, number>;",
  "const go = { ArrowDown: (at + 1) % n, ArrowUp: (at - 1 + n) % n, Home: 0, End: n - 1, PageDown: Math.min(n - 1, at + 8), PageUp: Math.max(0, at - 8) } as Record<string, number>;", "the palette's moves");
tsx = swap(tsx, `role="dialog" aria-modal="true" aria-label="Command palette">`, `role="dialog" aria-modal="true" aria-label={label}>`, "the palette's name");
tsx = swap(tsx, `aria-activedescendant={active ? optId(active) : undefined} placeholder={placeholder} value={q}`,
  `aria-activedescendant={active ? optId(active) : undefined} aria-label={label} placeholder={placeholder} value={q}`, "the palette's box");
tsx = swap(tsx, `<div className="pc-palette__list" id={listId} role="listbox" aria-label="Results">
          {ordered.length === 0 && <p className="pc-palette__none">Nothing matches.</p>}`, `<div className="pc-palette__list" id={listId} role="listbox" aria-label="Results">
          {ordered.length === 0 && <p className="pc-palette__none">{empty}</p>}`, "the palette's list");

// The frame (phase 2) needs three things the catalog's parts don't have yet. Drop each patch once the
// catalog has it (notes/parts-catalog-plan.md, "Missing from the catalog").
// TopBar: the app's own logo (a link home, the machine tag) in place of the mark and name, and room
// for the chips the bar shows by themselves (a pause, a lost connection, a new version).
if (!tsx.includes("brand?: React.ReactNode")) {
  tsx = swap(tsx, "  /** Quiet icon buttons on the right. */\n  tools?: React.ReactNode;\n}",
    "  /** Quiet icon buttons on the right. */\n  tools?: React.ReactNode;\n  /** The app's own logo in place of the mark, \"Outpost\" and the place: a link home, a machine tag. */\n  brand?: React.ReactNode;\n  /** Chips after the decisions button: a pause, a lost connection, a new version. */\n  children?: React.ReactNode;\n}", "TopBar's props");
  tsx = swap(tsx, "export function TopBar({ place, logoSrc, decisions, onDecisions, decisionsInView, status, tools }: TopBarProps) {",
    "export function TopBar({ place, logoSrc, decisions, onDecisions, decisionsInView, status, tools, brand, children }: TopBarProps) {", "TopBar's signature");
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
// Combobox: an option can carry a picture before its name (a crew member's, in the message box's + menu), in the tick's place.
if (!tsx.includes("A picture before the label")) {
  tsx = swap(tsx, "  /** Quiet sans words at the right: a path, a count. */\n  meta?: React.ReactNode;\n  /** A heading the option sits under.",
    "  /** Quiet sans words at the right: a path, a count. */\n  meta?: React.ReactNode;\n  /** App patch (parts-sync.ts). A picture before the label (a crew member's), in the tick's place. */\n  mark?: React.ReactNode;\n  /** A heading the option sits under.", "ComboOption's mark");
  tsx = swap(tsx, '              <Icon name="check" className="pc-tick" />\n              <span className="pc-combo__label">',
    '              {o.mark ?? <Icon name="check" className="pc-tick" />}\n              <span className="pc-combo__label">', "Combobox's option mark");
}
// MenuItem: a switch that has an icon keeps it (the header's Views and ··· menus: Orbit, Focus mode), and its
// tick goes to the row's end. Without this the tick took the icon's place, so a row that's off had no mark at all.
if (!tsx.includes("pc-tick--end")) {
  tsx = swap(tsx, '      {radio ? <Icon name="check" className="pc-tick" /> : icon && <Icon name={icon} />}\n',
    '      {radio && !(check && icon) ? <Icon name="check" className="pc-tick" /> : icon && <Icon name={icon} />}\n', "MenuItem's leading mark");
  tsx = swap(tsx, '      {meta && <span className="pc-meta">{meta}</span>}\n    </button>\n  );\n}\n\n/** A group\'s heading in sans capitals. */',
    '      {meta && <span className="pc-meta">{meta}</span>}\n      {/* App patch (parts-sync.ts): a switch with an icon keeps the icon, and is ticked at its end. */}\n      {radio && check && icon && <Icon name="check" className="pc-tick pc-tick--end" />}\n    </button>\n  );\n}\n\n/** A group\'s heading in sans capitals. */', "MenuItem's trailing tick");
}
// NavItem: a conversation row carries its ⋯ menu inside its li, and the li is what's dragged.
if (!tsx.includes("after?: React.ReactNode;\n  /** Props for the li")) {
  tsx = swap(tsx, '  thread?: "live" | "idle";\n  children: React.ReactNode;\n}',
    '  thread?: "live" | "idle";\n  /** After the row\'s own button, inside its li: a quiet ⋯ or +, and a group\'s own NavList, which wraps under it. */\n  after?: React.ReactNode;\n  /** Props for the li itself: a class, draggable and its drag handlers. */\n  row?: React.LiHTMLAttributes<HTMLLIElement>;\n  /** What the count counts, on hover over it: 2 waiting for your decision. */\n  countTitle?: string;\n  children: React.ReactNode;\n}', "NavItem's props");
  tsx = swap(tsx, "export function NavItem({ icon, current, count, needs, aside, running, thread, className, children, ...rest }: NavItemProps) {\n  return (\n    <li>",
    "export function NavItem({ icon, current, count, needs, aside, running, thread, after, row, countTitle, className, children, ...rest }: NavItemProps) {\n  return (\n    <li {...row} className={cx(after !== undefined && \"pc-nav__row\", row?.className)}>", "NavItem's li");
  tsx = swap(tsx, "{count !== undefined && <Count needs={needs}>{count}</Count>}\n        {aside && <span className={cx(\"pc-nav__aside\"", "{count !== undefined && <Count needs={needs} title={countTitle}>{count}</Count>}\n        {aside && <span className={cx(\"pc-nav__aside\"", "NavItem's count");
  tsx = swap(tsx, "  /** It waits on the person: filled in accent with accent-ink figures. */\n  needs?: boolean;\n}", "  /** It waits on the person: filled in accent with accent-ink figures. */\n  needs?: boolean;\n  /** App patch (parts-sync.ts). What it counts, on hover. */\n  title?: string;\n}", "Count's props");
  tsx = swap(tsx, "export function Count({ children, needs }: CountProps) {\n  return <span className={cx(\"pc-count\", needs && \"pc-count--needs\")}>{children}</span>;", "export function Count({ children, needs, title }: CountProps) {\n  return <span className={cx(\"pc-count\", needs && \"pc-count--needs\")} title={title}>{children}</span>;", "Count");
  // NavSection: a project's head is dragged, and has more than a + after its name (its fold, its ⋯ menu).
  tsx = swap(tsx, "export interface NavSectionProps {\n  label: React.ReactNode;", "export interface NavSectionProps extends Omit<React.HTMLAttributes<HTMLDivElement>, \"children\"> {\n  label: React.ReactNode;\n  /** App patch (parts-sync.ts). Quiet buttons after the label, before the +: a fold, a ⋯ menu. The div takes the rest (a class, draggable and its handlers). */\n  actions?: React.ReactNode;", "NavSection's props");
  tsx = swap(tsx, "export function NavSection({ label, onAdd, addLabel = \"Add\" }: NavSectionProps) {\n  return (\n    <div className=\"pc-nav__sec\">\n      <span className=\"pc-label\">{label}</span>", "export function NavSection({ label, onAdd, addLabel = \"Add\", actions, className, ...rest }: NavSectionProps) {\n  return (\n    <div {...rest} className={cx(\"pc-nav__sec\", className)}>\n      <span className=\"pc-label\">{label}</span>\n      {actions}", "NavSection");
  tsx = swap(tsx, '{aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}\n      </button>\n    </li>',
    '{aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}\n      </button>\n      {after}\n    </li>', "NavItem's after");
}
// CrewBar: what the page's crew bar has and the part doesn't yet. A member's own class (the colour of one you
// added, on the row and its ring), a count after the name (several quests out), the row's own title (their
// role), something over the ring (a costume) and, on a card, a button at the end of the name's line (Edit).
if (!tsx.includes("over?: React.ReactNode;\n}\n\n/** A crew member's picture")) {
  tsx = swap(tsx, "  /** Shown when there is no drawing and no emoji. Defaults to the label's first letter. */\n  initial?: string;\n}",
    "  /** Shown when there is no drawing and no emoji. Defaults to the label's first letter. */\n  initial?: string;\n  /** App patch (parts-sync.ts). Drawn over the ring, inside it: a costume. */\n  over?: React.ReactNode;\n}", "Avatar's props");
  tsx = swap(tsx, "export function Avatar({ crew, label, size = 44, mark, picture, emoji, initial, className, ...rest }: AvatarProps) {",
    "export function Avatar({ crew, label, size = 44, mark, picture, emoji, initial, over, className, ...rest }: AvatarProps) {", "Avatar's signature");
  tsx = swap(tsx, "        : <span className=\"pc-avatar__initial\">{letter}</span>}\n    </span>", "        : <span className=\"pc-avatar__initial\">{letter}</span>}\n      {over}\n    </span>", "Avatar's ring");
  tsx = swap(tsx, "  /** Anything else for the ring, such as an img, as on Avatar. */\n  picture?: React.ReactNode;\n  emoji?: string;\n}\n\nexport interface CrewBarProps {",
    "  /** Anything else for the ring, such as an img, as on Avatar. */\n  picture?: React.ReactNode;\n  emoji?: string;\n  /** App patch (parts-sync.ts). A class for the row and its ring: the colour of a member you added. */\n  className?: string;\n  /** App patch (parts-sync.ts). After the name: how many they have out, when it's more than one. */\n  count?: React.ReactNode;\n  /** App patch (parts-sync.ts). The title of the row's button, in place of the part's own. */\n  title?: string;\n  /** App patch (parts-sync.ts). Drawn over the ring: a costume. */\n  over?: React.ReactNode;\n  /** App patch (parts-sync.ts). After the level on a card: Edit, for a member you added. */\n  tools?: React.ReactNode;\n}\n\nexport interface CrewBarProps {", "CrewBarMember");
  tsx = swap(tsx, "<div key={m.id} className=\"pc-crewbar__member\" data-crew={m.crew} data-status={m.status} data-fresh={m.fresh || undefined}>\n                  <Avatar crew={m.crew} size={22} mark={m.mark} picture={m.picture} emoji={m.emoji} initial={m.name} />",
    "<div key={m.id} className={cx(\"pc-crewbar__member\", m.className)} data-crew={m.crew} data-status={m.status} data-fresh={m.fresh || undefined}>\n                  <Avatar crew={m.crew} size={22} mark={m.mark} picture={m.picture} emoji={m.emoji} initial={m.name} className={m.className} over={m.over} />", "CrewBar's member");
  tsx = swap(tsx, "                      <span>{m.name}</span>\n                      <span className=\"pc-crewbar__level\">{lv}</span>",
    "                      <span>{m.name}</span>{m.count}\n                      <span className=\"pc-crewbar__level\">{lv}</span>", "CrewBar's name line");
  // (Edit comes last on the line, after the badges.)
  tsx = swap(tsx, "{m.badges.count}\n                        </span>\n                      )}\n                    </div>",
    "{m.badges.count}\n                        </span>\n                      )}{opened && m.tools}\n                    </div>", "CrewBar's name line's end");
  tsx = swap(tsx, "title={opened ? `${m.name}: ${says}\\nClick to open ${m.name}'s page.`", "title={m.title ?? (opened ? `${m.name}: ${says}\\nClick to open ${m.name}'s page.`", "CrewBar's title");
  tsx = swap(tsx, "· ${lv}\\nClick to open ${m.name}'s page.`}\n                    onClick={() => onOpen?.(m.id)} />", "· ${lv}\\nClick to open ${m.name}'s page.`)}\n                    onClick={() => onOpen?.(m.id)} />", "CrewBar's title's end");
}
// Drawer: a crew member's page (components/AgentDrawer.tsx). It takes the pack's words (an idle member is
// "At the ship" under the Starship pack, never "At camp"), and a class of its own: the colour of a member
// you added, which the ring takes too. It is a modal on the page's one
// stack, as the app's drawer always was: Tab stays inside it, and Escape goes to a menu or a question
// open over it before it closes the drawer (the part's own Escape closed the drawer under them).
tsx = swap(tsx, "  emoji?: string;\n  children?: React.ReactNode;\n}\n\n/** A crew member's page, in from the right",
  "  emoji?: string;\n  /** App patch (parts-sync.ts). The pack's words, for where an idle member is: { camp: \"ship\" }. */\n  words?: PackWords;\n  /** App patch (parts-sync.ts). A class for the drawer and its ring: the colour of a member you added. */\n  className?: string;\n  children?: React.ReactNode;\n}\n\n/** A crew member's page, in from the right", "Drawer's props");
tsx = swap(tsx, "onClose, tabs, foot, mark, picture, emoji, children }: DrawerProps) {\n  const said = statusLine ?? (status === \"active\" ? \"Working…\" : status === \"waiting\" ? \"Waiting for your OK\" : \"At camp\");",
  "onClose, tabs, foot, mark, picture, emoji, words, className, children }: DrawerProps) {\n  const pw = packWords(words);\n  const said = statusLine ?? (status === \"active\" ? \"Working…\" : status === \"waiting\" ? \"Waiting for your OK\" : pw.camp === \"camp\" ? `At ${pw.camp}` : `At the ${pw.camp}`);", "Drawer's status line");
tsx = swap(tsx, "  useRestoreFocus();\n  return (\n    <aside className=\"pc-drawer\" data-crew={crew} onKeyDown={e => { if (e.key === \"Escape\" && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}>",
  "  const box = React.useRef<HTMLElement>(null);\n  const id = React.useId();\n  useModal(box, onClose); // App patch (parts-sync.ts): on the page's modal stack\n  return (\n    <aside ref={box} className={cx(\"pc-drawer\", className)} data-crew={crew} role=\"dialog\" aria-modal=\"true\" aria-labelledby={id} tabIndex={-1}>", "Drawer's box");
tsx = swap(tsx, "<Avatar crew={crew} size={56} mark={mark} picture={picture} emoji={emoji} initial={typeof name === \"string\" ? name : undefined} />\n        <div>\n          <h2 className=\"pc-drawer__name\">{name}</h2>",
  "<Avatar crew={crew} size={56} mark={mark} picture={picture} emoji={emoji} initial={typeof name === \"string\" ? name : undefined} className={className} />\n        <div>\n          <h2 className=\"pc-drawer__name\" id={id}>{name}</h2>", "Drawer's head");
// Drawer and SettingsFrame: something in the head, before the close button. The page puts Velocity's button
// there while one of them is on top (velocity/spot.tsx), so the bar hangs from it as it does from the top bar.
tsx = swap(tsx, "  /** App patch (parts-sync.ts). A class for the drawer and its ring: the colour of a member you added. */\n  className?: string;\n",
  "  /** App patch (parts-sync.ts). A class for the drawer and its ring: the colour of a member you added. */\n  className?: string;\n  /** App patch (parts-sync.ts). In the head, before the close button. */\n  tools?: React.ReactNode;\n", "Drawer's tools prop");
tsx = swap(tsx, "words, className, children }: DrawerProps) {", "words, className, tools, children }: DrawerProps) {", "Drawer's signature, for its tools");
tsx = swap(tsx, "        <Button variant=\"quiet\" icon=\"x\" aria-label=\"Close\" onClick={onClose} />\n      </header>\n      {tabs}\n      <div className=\"pc-drawer__body\">",
  "        {tools ? <div className=\"pc-drawer__tools\">{tools}<Button variant=\"quiet\" icon=\"x\" aria-label=\"Close\" onClick={onClose} /></div> /* App patch (parts-sync.ts) */\n          : <Button variant=\"quiet\" icon=\"x\" aria-label=\"Close\" onClick={onClose} />}\n      </header>\n      {tabs}\n      <div className=\"pc-drawer__body\">", "Drawer's close button, for its tools");
// Tabs: the browser's developer tools name each tab and its panel by id (aria-controls, aria-labelledby).
tsx = swap(tsx, "  onChange: (id: string) => void;\n  label?: string;\n}\n\n/** Words on the page's colour",
  "  onChange: (id: string) => void;\n  label?: string;\n  /** App patch (parts-sync.ts). Gives each tab the id `${ids}-${tab}`, controlling the panel `${ids}-${tab}-pane`. */\n  ids?: string;\n}\n\n/** Words on the page's colour", "Tabs' props");
tsx = swap(tsx, "export function Tabs({ tabs, value, onChange, label }: TabsProps) {", "export function Tabs({ tabs, value, onChange, label, ids }: TabsProps) {", "Tabs' signature");
tsx = swap(tsx, "<button key={t.id} type=\"button\" className=\"pc-tab\" role=\"tab\" data-tab={t.id}\n",
  "<button key={t.id} type=\"button\" className=\"pc-tab\" role=\"tab\" data-tab={t.id} id={ids && `${ids}-${t.id}`} aria-controls={ids && `${ids}-${t.id}-pane`}\n", "Tabs' tab");
// ModelPicker: a crew member's picker (components/ModelPicker.tsx) says whose it is, and says under the rows
// what the pick costs or why a save was refused. The part has neither a name of its own nor a line for that.
tsx = swap(tsx, "  /** Closes without keeping the picks. */\n  onCancel?: () => void;\n}",
  "  /** Closes without keeping the picks. */\n  onCancel?: () => void;\n  /** App patch (parts-sync.ts): what it's called, over the list and to a screen reader: Scout's model. */\n  label?: string;\n  /** App patch (parts-sync.ts): a line over the buttons: what the pick costs, or why it wasn't saved. */\n  note?: React.ReactNode;\n}", "ModelPicker's props");
tsx = swap(tsx, "onSave, onReset, onCancel }: ModelPickerProps) {", "onSave, onReset, onCancel, label, note }: ModelPickerProps) {", "ModelPicker's signature");
tsx = swap(tsx, '<div className="pc-menu pc-picker" role="dialog" aria-label="Model and effort">\n      <MenuLabel>Model</MenuLabel>',
  '<div className="pc-menu pc-picker" role="dialog" aria-label={label ?? "Model and effort"}>\n      <MenuLabel>{label ?? "Model"}</MenuLabel>', "ModelPicker's name");
tsx = swap(tsx, "      {(onSave || onReset || onCancel) && (\n        <div className=\"pc-picker__actions\">", "      {note}\n      {(onSave || onReset || onCancel) && (\n        <div className=\"pc-picker__actions\">", "ModelPicker's note");
// SettingsFrame: the page's modal hook puts the keyboard on the [data-autofocus] control when a modal opens
// (else on its first field, which here would be a box on the open section): Close, as Settings always has.
tsx = swap(tsx, '<button type="button" className="pc-settings__close" aria-label="Close settings" onClick={onClose}>',
  '<button type="button" className="pc-settings__close" data-autofocus /* App patch (parts-sync.ts) */ aria-label="Close settings" onClick={onClose}>', "SettingsFrame's close button");
tsx = swap(tsx, "  /** The section's rows. */\n  children?: React.ReactNode;\n}\n\n/** The Settings modal",
  "  /** The section's rows. */\n  children?: React.ReactNode;\n  /** App patch (parts-sync.ts). In the head, before the close button. */\n  tools?: React.ReactNode;\n}\n\n/** The Settings modal", "SettingsFrame's tools prop");
tsx = swap(tsx, "defaultOpen = \"current\", children }: SettingsFrameProps) {", "defaultOpen = \"current\", children, tools }: SettingsFrameProps) {", "SettingsFrame's signature, for its tools");
tsx = swap(tsx, "            <div className=\"pc-settings__crumbs\">Settings <span>›</span> <b>{crumb}</b></div>\n",
  "            <div className=\"pc-settings__crumbs\">Settings <span>›</span> <b>{crumb}</b></div>\n            {tools && <div className=\"pc-settings__tools\">{tools}</div> /* App patch (parts-sync.ts) */}\n", "SettingsFrame's head, for its tools");
// Composer: the page's message box (components/Composer.tsx) keeps its own box, MessageInput, which styles
// markdown as you type and owns Enter, the @ and / lists and ↑ for an earlier message; so the part takes it in
// place of its textarea (`input`), with the text kept by the caller. After the + button come the quiet
// buttons for where and how a message goes (`tools`: the project, the folders, the model, Start after); the
// + button takes its name and state from the menu it opens (`attachProps`, `attachRef`); attachments alone
// are something to send (`canSend`); Send waits while a message is on its way (`sending`); and files held
// over the box give it FileDrop's dashed accent edge (`dropping`).
tsx = swap(tsx, "  /** With a RichInput: focus it at the end of its words on mount. */\n  autoFocus?: boolean;\n}",
  `  /** With a RichInput: focus it at the end of its words on mount. */
  autoFocus?: boolean;
  /** App patch (parts-sync.ts): the app's own box in place of the textarea. The caller keeps the text (give value too) and the box's keys. */
  input?: React.ReactNode;
  /** App patch (parts-sync.ts): quiet buttons after +, for where and how the message goes: the project, the folders, the model. */
  tools?: React.ReactNode;
  /** App patch (parts-sync.ts): more for the + button: its name, and aria-expanded while what it opens is open. */
  attachProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  attachRef?: React.Ref<HTMLButtonElement>;
  /** App patch (parts-sync.ts): whether there's something to send, when the caller knows better than the text (attachments alone are a message). */
  canSend?: boolean;
  /** App patch (parts-sync.ts): a message is on its way: Send waits and says so. */
  sending?: boolean;
  /** App patch (parts-sync.ts): files are held over the box: FileDrop's dashed accent edge on the accent tint. */
  dropping?: boolean;
}`, "Composer's props");
tsx = swap(tsx, "label = \"Message\", maxHeight = 240, mentions, commands, onSendRich, defaultText, autoFocus }: ComposerProps) {",
  "label = \"Message\", maxHeight = 240, mentions, commands, onSendRich, defaultText, autoFocus, input, tools, attachProps, attachRef, canSend, sending, dropping }: ComposerProps) {", "Composer's signature");
tsx = swap(tsx, "  const empty = !text.trim();\n  const how: SendHow", "  const empty = canSend === undefined ? !text.trim() : !canSend;\n  const how: SendHow", "Composer's empty");
tsx = swap(tsx, '    <div className="pc-composer">\n      {attachments && <div className="pc-composer__chips">{attachments}</div>}\n      {isRich\n',
  '    <div className={cx("pc-composer", dropping && "pc-composer--drop")}>\n      {attachments && <div className="pc-composer__chips">{attachments}</div>}\n      {input ?? (isRich\n', "Composer's box");
tsx = swap(tsx, "{ e.preventDefault(); send(); } }} />}\n      <div className=\"pc-composer__foot\">", "{ e.preventDefault(); send(); } }} />)}\n      <div className=\"pc-composer__foot\">", "Composer's textarea");
tsx = swap(tsx, '{onAttach && <Button variant="quiet" small icon="plus" aria-label="Attach" onClick={onAttach} />}',
  '{onAttach && <Button variant="quiet" small icon="plus" aria-label="Attach" {...attachProps} ref={attachRef} onClick={onAttach} />}\n        {tools && <span className="pc-composer__tools">{tools}</span>}', "Composer's + button");
tsx = swap(tsx, "{running && <Button small onClick={send} disabled={empty} title=", "{running && <Button small onClick={send} disabled={empty || sending} title=", "Composer's Queue or Steer");
tsx = swap(tsx, ': <Button variant="primary" small onClick={send} disabled={empty}>{sendLabel}</Button>}',
  ': <Button variant="primary" small onClick={send} disabled={empty || sending} aria-busy={sending || undefined}>{sendLabel}</Button>}', "Composer's Send");
// SuggestList: RichInput's list of crew or commands at the caret, on its own, for the page's message box, which
// keeps its own box (above) and finds project files after @ as well. RichInput draws its list with it, so the
// two stay one list: the catalog's markup, taken out of RichInput as it is.
{
  const start = '        <ul className="pc-suggest" role="listbox"', end = "        </ul>\n";
  const s = tsx.indexOf(start), e = tsx.indexOf(end, s);
  if (s < 0 || e < 0) throw new Error("Can't find RichInput's suggestion list in the catalog: check the SuggestList patch.");
  let list = tsx.slice(s, e + end.length);
  for (const [old, next] of [
    ['aria-label={q?.kind === "command" ? "Commands" : "Crew"}', 'aria-label={label ?? (kind === "command" ? "Commands" : "Crew")}'],
    ["{list.map((s, i) => (", "{items.map((s, i) => ("], ["pick(s);", "onPick(s);"], ["onMouseEnter={() => setActive(i)}", "onMouseEnter={() => onActive?.(i)}"],
    ['{q?.kind === "command" ? "/" : "@"}', '{kind === "command" ? "/" : "@"}'],
  ]) list = swap(list, old, next, "RichInput's suggestion list");
  tsx = tsx.slice(0, s) + '        <SuggestList id={id} kind={q?.kind ?? "mention"} items={list} active={active} onPick={pick} onActive={setActive} />\n' + tsx.slice(e + end.length);
  tsx = swap(tsx, "/** The message box the app actually has:", `/** App patch (parts-sync.ts): RichInput's list of crew or commands, by itself, for a message box of the page's own. Each row's id is \`\${id}-\${i}\`. */
export function SuggestList({ id, kind, items, active, onPick, onActive, label }: {
  id: string; kind: "mention" | "command"; items: Suggestion[]; active: number;
  onPick: (s: Suggestion) => void; onActive?: (i: number) => void; label?: string;
}) {
  return (
${list.replace(/^ {4}/gm, "").trimEnd()}
  );
}

/** The message box the app actually has:`, "RichInput");
}
// SelectionBar: SelectionToolbar's floating row by itself. The page's Pick to note (components/PickToNote.tsx)
// finds its selection itself (in the thread, once it's made, gone on a scroll), so it takes the bar alone.
tsx = swap(tsx, `      <Popover open={!!sel} anchor={sel?.at} placement="top" initialFocus={false} closeOnPick={false} role="toolbar" label={label}
        className="pc-seltool" onClose={why => { if (why === "escape") clear(); }}>
        <div onMouseDown={e => e.preventDefault()} className="pc-seltool__row">{sel && actions(sel.text, clear)}</div>
      </Popover>`, `      <SelectionBar at={sel?.at} label={label} onEscape={clear}>{sel && actions(sel.text, clear)}</SelectionBar>`, "SelectionToolbar's bar");
tsx = swap(tsx, "/** A short row of buttons that floats over words you've selected:", `/** App patch (parts-sync.ts): SelectionToolbar's row of buttons by itself, over a selection the page finds itself (at: its rect). A press on it keeps the selection. */
export function SelectionBar({ at, label = "Selection", onEscape, children }: { at?: { x: number; y: number; width: number; height: number } | null; label?: string; onEscape?: () => void; children?: React.ReactNode }) {
  return (
    <Popover open={!!at} anchor={at} placement="top" initialFocus={false} closeOnPick={false} role="toolbar" label={label}
      className="pc-seltool" onClose={why => { if (why === "escape") onEscape?.(); }}>
      <div onMouseDown={e => e.preventDefault()} className="pc-seltool__row">{children}</div>
    </Popover>
  );
}

/** A short row of buttons that floats over words you've selected:`, "SelectionToolbar");
// WaitingRow: the default-project suggestion over the message box (components/DefaultProjectHint.tsx) is a row
// of the same kind, with a folder where a waiting request has its clock.
if (!/export function WaitingRow\(\{[^}]*\bicon\b/.test(tsx)) {
  tsx = swap(tsx, "  /** Small Buttons: Start now (primary) and Take it off, or Open the inbox. */\n  actions?: React.ReactNode;\n}",
    "  /** Small Buttons: Start now (primary) and Take it off, or Open the inbox. */\n  actions?: React.ReactNode;\n  /** App patch (parts-sync.ts): the line icon in place of the clock, for a row that isn't waiting: a suggestion. */\n  icon?: IconName;\n}", "WaitingRow's props");
  tsx = swap(tsx, "export function WaitingRow({ title, note, held, onOpen, actions }: WaitingRowProps) {", "export function WaitingRow({ title, note, held, onOpen, actions, icon = \"clock\" }: WaitingRowProps) {", "WaitingRow's signature");
  tsx = swap(tsx, '    <div className={cx("pc-waiting", held && "pc-waiting--held")}>\n      <Icon name="clock" />', '    <div className={cx("pc-waiting", held && "pc-waiting--held")}>\n      <Icon name={icon} />', "WaitingRow's icon");
}
// AttachmentChip: the page's chips show an image as its thumbnail (bigger on a run's list of what it was sent
// with), a link's name opens it, and a file's tip is its path.
tsx = swap(tsx, "  status?: \"uploading\" | \"ready\" | \"error\";\n  onRemove?: () => void;\n}",
  `  status?: "uploading" | "ready" | "error";
  onRemove?: () => void;
  /** App patch (parts-sync.ts): a picture of it (an image's thumbnail) in place of the kind's icon. */
  thumb?: string;
  /** App patch (parts-sync.ts): with thumb, the bigger picture, as on a run's list of what it was sent with. */
  big?: boolean;
  /** App patch (parts-sync.ts): the name opens this in a new tab: a link. */
  href?: string;
  /** App patch (parts-sync.ts): the name's tip, when there's more to say than the name: a path. */
  title?: string;
  /** App patch (parts-sync.ts): small words after the name: a folder's "3 files · linked". */
  meta?: React.ReactNode;
}`, "AttachmentChip's props");
tsx = swap(tsx, 'export function AttachmentChip({ name, kind = "file", status = "ready", onRemove }: AttachmentChipProps) {',
  'export function AttachmentChip({ name, kind = "file", status = "ready", onRemove, thumb, big, href, title, meta }: AttachmentChipProps) {', "AttachmentChip's signature");
tsx = swap(tsx, '        : <Icon name={CHIP_ICON[kind]} />}\n      <span className="pc-chip__name" title={name}>{name}</span>',
  `        : thumb ? <img className={cx("pc-chip__thumb", big && "pc-chip__thumb--big")} src={thumb} alt="" /> : <Icon name={CHIP_ICON[kind]} />}
      {href ? <a className="pc-chip__name" href={href} target="_blank" rel="noopener noreferrer" title={title ?? name}>{name}</a> : <span className="pc-chip__name" title={title ?? name}>{name}</span>}
      {meta && <span className="pc-meta">{meta}</span>}`, "AttachmentChip's picture and name");
// Popover: a menu of picks opens on the one that's ticked, as the page's menus always have (Send's Queue or
// Steer, a conversation's project, Start after), rather than on its first row.
tsx = swap(tsx, "    if (initialFocus) box.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();",
  "    if (initialFocus) (box.current?.querySelector<HTMLElement>('[role=\"menuitemradio\"][aria-checked=\"true\"]') /* App patch (parts-sync.ts): open on the ticked pick */ ?? box.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus();", "Popover's first focus");

// The conversation (the feed, its cards and what waits over the message box): what each part lacked.
// -- what waits over the message box, the approval card, the log's rows --
// The pack's words. StatusStack, FindingsDock, CutOff and AskCard said the Guild's ("quests out", "the crew",
// "the camp was restarted") and take `words` now, as Composer and SendButton do. PackWords gains the word for
// more than one quest, which StatusStack counts.
const capOf = (word: string) => `\${${word}[0].toUpperCase()}\${${word}.slice(1)}`;
tsx = swap(tsx, "export interface PackWords { crew?: string; expedition?: string; quest?: string; camp?: string; }",
  "export interface PackWords { crew?: string; expedition?: string; quest?: string; /** App patch (parts-sync.ts): more than one quest. */ quests?: string; camp?: string; }", "PackWords");
tsx = swap(tsx, 'const packWords = (w?: PackWords) => ({ crew: "crew", expedition: "expedition", quest: "quest", camp: "camp", ...w });',
  'const packWords = (w?: PackWords) => ({ crew: "crew", expedition: "expedition", quest: "quest", quests: `${w?.quest ?? "quest"}s`, camp: "camp", ...w });', "packWords");

// StatusStack: the pack's words; a queued row that's busy (a request is out for it) and says why the last
// press failed; a save that can be refused, which leaves the editor open; its own key, so an open editor stays
// with its message as the queue moves.
tsx = swap(tsx, "  /** A queued request with no text of its own (a ticket, a job) can't be edited or steered. */\n  fixed?: boolean;\n}",
  "  /** A queued request with no text of its own (a ticket, a job) can't be edited or steered. */\n  fixed?: boolean;\n  /** App patch (parts-sync.ts). Its own id: the row (and an open editor) stays with its message as the queue moves. */\n  id?: string;\n  /** App patch (parts-sync.ts). Something is being done with it now: its buttons wait. */\n  busy?: boolean;\n  /** App patch (parts-sync.ts). Why the last press didn't work, under the row. */\n  error?: React.ReactNode;\n}", "StackQueued");
tsx = swap(tsx, "  live?: boolean;\n  onEdit?: (index: number, text: string) => void;\n",
  "  live?: boolean;\n  /** App patch (parts-sync.ts): answering false (or a promise of it) says the change wasn't kept, and the editor stays open. */\n  onEdit?: (index: number, text: string) => void | boolean | Promise<void | boolean>;\n  /** App patch (parts-sync.ts). The editor was left without saving. */\n  onCancel?: (index: number) => void;\n  /** App patch (parts-sync.ts). The pack's words: { crew: \"staff\", expedition: \"assignment\", quest: \"story\", quests: \"stories\" }. */\n  words?: PackWords;\n", "StatusStack's props");
tsx = swap(tsx, `function StackQueuedRow({ q, n, live, onEdit, onSteer, onRemove, onRelease }: {
  q: StackQueued; n: number; live?: boolean; onEdit?: (t: string) => void; onSteer?: () => void; onRemove?: () => void; onRelease?: () => void;
}) {
  const [editing, setEditing] = React.useState<string | null>(null);
  const save = () => { if (editing === null || !editing.trim()) return; onEdit?.(editing); setEditing(null); };
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); setEditing(null); }`, `function StackQueuedRow({ q, n, live, onEdit, onSteer, onRemove, onRelease, onCancel, pw }: {
  q: StackQueued; n: number; live?: boolean; onEdit?: (t: string) => void | boolean | Promise<void | boolean>; onSteer?: () => void; onRemove?: () => void; onRelease?: () => void;
  onCancel?: () => void; pw: ReturnType<typeof packWords>;
}) {
  const [editing, setEditing] = React.useState<string | null>(null);
  // App patch (parts-sync.ts): a save that answers false wasn't kept, so the editor stays open; a busy row waits.
  const save = async () => { if (editing === null || !editing.trim() || q.busy) return; if ((await onEdit?.(editing)) !== false) setEditing(null); };
  const cancel = () => { setEditing(null); onCancel?.(); };
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); }`, "StatusStack's queued row");
tsx = swap(tsx, `{ ev.preventDefault(); save(); }
  };
  return (
    <li className={cx("pc-status-stack__queued"`, `{ ev.preventDefault(); void save(); }
  };
  return (
    <li className={cx("pc-status-stack__queued"`, "StatusStack's ⌘Enter");
tsx = swap(tsx, `<Button small variant="primary" disabled={!editing.trim()} onClick={save} title="Keep the change (⌘Enter)">Save</Button>
            <Button small onClick={() => setEditing(null)} title="Leave it as it was (Esc)">Cancel</Button>`,
  `<Button small variant="primary" disabled={q.busy || !editing.trim()} onClick={() => void save()} title="Keep the change (⌘Enter)">Save</Button>
            <Button small disabled={q.busy} onClick={cancel} title="Leave it as it was (Esc)">Cancel</Button>`, "StatusStack's editor buttons");
tsx = swap(tsx, `{q.held != null && onRelease && <Button small onClick={onRelease} title="Send it without waiting any longer">Send it anyway</Button>}
            {!q.fixed && onEdit && <Button small onClick={() => setEditing(q.text)} title="Change what it says before it goes">Edit</Button>}
            {live && !q.fixed && onSteer && <Button small onClick={onSteer} title="Say it to the crew now: they read it on their next step, without waiting for the expedition to finish">Steer now</Button>}
            {onRemove && <Button small onClick={onRemove} title="Take it off the queue: it won't be sent" aria-label={\`Take off queued message \${n}\`}>Remove</Button>}
          </span>
        </>
      )}
    </li>`, `{q.held != null && onRelease && <Button small disabled={q.busy} onClick={onRelease} title="Send it without waiting any longer">Send it anyway</Button>}
            {!q.fixed && onEdit && <Button small disabled={q.busy} onClick={() => setEditing(q.text)} title="Change what it says before it goes">Edit</Button>}
            {live && !q.fixed && onSteer && <Button small disabled={q.busy} onClick={onSteer} title={\`Say it to the \${pw.crew} now: they read it on their next step, without waiting for the \${pw.expedition} to finish\`}>Steer now</Button>}
            {onRemove && <Button small disabled={q.busy} onClick={onRemove} title="Take it off the queue: it won't be sent" aria-label={\`Take off queued message \${n}\`}>Remove</Button>}
          </span>
        </>
      )}
      {q.error != null && q.error !== "" && <div className="pc-form-error" role="alert">{q.error}</div>}
    </li>`, "StatusStack's row buttons");
tsx = swap(tsx, "export function StatusStack({ steps = [], quests = [], queued = [], live, onEdit, onSteer, onRemove, onRelease, defaultFolded = false, onFold }: StatusStackProps) {\n  const [folded, setFolded] = React.useState(defaultFolded);",
  "export function StatusStack({ steps = [], quests = [], queued = [], live, onEdit, onSteer, onRemove, onRelease, onCancel, defaultFolded = false, onFold, words }: StatusStackProps) {\n  const pw = packWords(words);\n  const [folded, setFolded] = React.useState(defaultFolded);", "StatusStack's signature");
tsx = swap(tsx, 'quests.length ? `${quests.length} ${quests.length === 1 ? "quest" : "quests"} out` : "",\n    queued.length ? `${queued.length} queued` : "",\n  ].filter(Boolean).join(" · ");\n  const fold =',
  'quests.length ? `${quests.length} ${quests.length === 1 ? pw.quest : pw.quests} out` : "",\n    queued.length ? `${queued.length} queued` : "",\n  ].filter(Boolean).join(" · ");\n  const fold =', "StatusStack's summary");
tsx = swap(tsx, '<ul className="pc-status-stack__quests" aria-label="Quests out">', `<ul className="pc-status-stack__quests" aria-label={\`${capOf("pw.quests")} out\`}>`, "StatusStack's quests list");
tsx = swap(tsx, `<StackQueuedRow key={i} q={q} n={i + 1} live={live}
                  onEdit={onEdit && (t => onEdit(i, t))} onSteer={onSteer && (() => onSteer(i))}`, `<StackQueuedRow key={q.id ?? i} q={q} n={i + 1} live={live} pw={pw} onCancel={onCancel && (() => onCancel(i))}
                  onEdit={onEdit && (t => onEdit(i, t))} onSteer={onSteer && (() => onSteer(i))}`, "StatusStack's queue");

// FindingsDock: the pack's word in "the crew"; the fold told to its caller (kept per conversation); Send
// waiting while a request goes; a tick told to its caller (which drops the line it had said); each review
// named for who wrote it, and each box for its finding.
tsx = swap(tsx, "  /** A line after the buttons, say what the last press came to. */\n  hint?: React.ReactNode;\n  defaultFolded?: boolean;\n}",
  "  /** A line after the buttons, say what the last press came to. */\n  hint?: React.ReactNode;\n  defaultFolded?: boolean;\n  /** App patch (parts-sync.ts). */\n  onFold?: (folded: boolean) => void;\n  /** App patch (parts-sync.ts). The ticked findings are on their way: Send waits. */\n  sending?: boolean;\n  /** App patch (parts-sync.ts). A box was ticked or unticked. */\n  onTick?: (id: string, ticked: boolean) => void;\n  /** App patch (parts-sync.ts). The pack's words, for who a request goes to when `to` is left out: { crew: \"staff\" }. */\n  words?: PackWords;\n}", "FindingsDock's props");
tsx = swap(tsx, 'export function FindingsDock({ groups, to = "the crew", onSend, onDismiss, onPost, onClear, hint, defaultFolded = false }: FindingsDockProps) {',
  "export function FindingsDock({ groups, to: toWhom, onSend, onDismiss, onPost, onClear, hint, defaultFolded = false, onFold, sending, onTick, words }: FindingsDockProps) {\n  const to = toWhom ?? `the ${packWords(words).crew}`;", "FindingsDock's signature");
tsx = swap(tsx, 'aria-controls={id} onClick={() => setFolded(!folded)} title={folded ? "Show the findings" : "Fold them to this line"}>',
  'aria-controls={id} onClick={() => { setFolded(!folded); onFold?.(!folded); }} title={folded ? "Show the findings" : "Fold them to this line"}>', "FindingsDock's fold");
tsx = swap(tsx, `role="group" aria-label="A review's findings">`, "role=\"group\" aria-label={typeof g.who === \"string\" ? `${g.who}'s review` : \"A review's findings\"}>", "FindingsDock's group");
tsx = swap(tsx, `disabled={f.taken != null}
                        onChange={ev => { setSaid(null); setTicks(t => ({ ...t, [f.id]: ev.target.checked })); }} />`, `disabled={f.taken != null}
                        aria-label={typeof f.title === "string" ? \`\${f.fixed ? "Fixed" : "Include"}: \${f.title}\` : undefined}
                        onChange={ev => { setSaid(null); setTicks(t => ({ ...t, [f.id]: ev.target.checked })); onTick?.(f.id, ev.target.checked); }} />`, "FindingsDock's box");
tsx = swap(tsx, '<Button small variant="primary" onClick={send} title="Send the ticked findings to be fixed: to whoever is working now, else as a reply">',
  '<Button small variant="primary" onClick={send} disabled={sending} title="Send the ticked findings to be fixed: to whoever is working now, else as a reply">', "FindingsDock's Send");

// CutOff: the pack's words.
tsx = swap(tsx, "  /** A line under the rows when the last press failed. */\n  error?: React.ReactNode;\n}",
  "  /** A line under the rows when the last press failed. */\n  error?: React.ReactNode;\n  /** App patch (parts-sync.ts). The pack's words: { expedition: \"assignment\", camp: \"newsroom\" }. */\n  words?: PackWords;\n}", "CutOff's props");
tsx = swap(tsx, "export function CutOff({ items, onPickUp, onLeave, busy, error }: CutOffProps) {", "export function CutOff({ items, onPickUp, onLeave, busy, error, words }: CutOffProps) {\n  const pw = packWords(words);", "CutOff's signature");
tsx = swap(tsx, 'title={c.task ?? "Expedition cut off"}', `title={c.task ?? \`${capOf("pw.expedition")} cut off\`}`, "CutOff's title");
tsx = swap(tsx, `? "Cut off again within minutes of being picked up, so it's left for you. Pick it up when whatever keeps restarting the camp is sorted out."
            : "The camp was restarted while this was running. It can carry on from what it had done."}`, `? \`Cut off again within minutes of being picked up, so it's left for you. Pick it up when whatever keeps restarting the \${pw.camp} is sorted out.\`
            : \`The \${pw.camp} was restarted while this was running. It can carry on from what it had done.\`}`, "CutOff's notes");

// Dock: the box can be put away with what's in it still mounted (a page that isn't a conversation has no
// message box, but what was being written in it is kept for when you come back).
tsx = swap(tsx, "  composer?: React.ReactNode;\n  className?: string;\n}\n\n/** The pieces at the foot of a conversation",
  "  composer?: React.ReactNode;\n  /** App patch (parts-sync.ts). The box is put away, and what's in it stays mounted. */\n  boxHidden?: boolean;\n  className?: string;\n}\n\n/** The pieces at the foot of a conversation", "Dock's props");
tsx = swap(tsx, "export function Dock({ children, composer, className }: DockProps) {", "export function Dock({ children, composer, boxHidden, className }: DockProps) {", "Dock's signature");
tsx = swap(tsx, '{composer && <div className="pc-dock__box">{composer}</div>}', '{composer && <div className="pc-dock__box" hidden={boxHidden}>{composer}</div>}', "Dock's box");

// AskCard: the pack's words; an id (a notification scrolls to its card); a question asked in place of the
// buttons before the answer goes (does this plan replace the one already waiting?); a plan drawn elsewhere
// folded behind "The plan as it was written"; an answered command folded to one line; and the two answers
// that replace a waiting plan can't be typed as a request for changes either. A long command or call shows its
// first 300px, with a button for the rest.
tsx = swap(tsx, '  tool: "This connector tool makes changes outside the camp.",\n', '  tool: "", // App patch (parts-sync.ts): AskCard says it, with the pack\'s word for the camp\n', "AskCard's connector note");
tsx = swap(tsx, "const ASK_RESERVED = /^(y|n|yes|no|later|always|like:.*)$/i;", "const ASK_RESERVED = /^(y|n|yes|no|later|always|like:.*|(y|later)\\+replace)$/i; // App patch (parts-sync.ts): and the two that replace a waiting plan", "AskCard's reserved words");
tsx = swap(tsx, "  onTickets?: () => void;\n  sending?: boolean;\n}",
  `  onTickets?: () => void;
  sending?: boolean;
  /** App patch (parts-sync.ts). The pack's words: { camp: "ship" }. */
  words?: PackWords;
  /** App patch (parts-sync.ts). The card's id, so a notification or a link can scroll to it. */
  id?: string;
  /** App patch (parts-sync.ts). Asked in place of the buttons before the answer goes: a sentence, and its own Buttons. */
  question?: { text: React.ReactNode; actions: React.ReactNode };
  /** App patch (parts-sync.ts). The plan is drawn elsewhere (the log under the card): its wording folds behind "The plan as it was written". */
  written?: boolean;
  /** App patch (parts-sync.ts). An answered command as a record: one line (how it ended, and the command's first line) that opens to the whole card. */
  folded?: boolean;
}`, "AskCard's props");
tsx = swap(tsx, "export function AskCard({ kind, title, body, plain, note, approveLabel, like, outcome, held, onAnswer, onDecide, onStart, onTickets, sending }: AskCardProps) {",
  "export function AskCard({ kind, title, body, plain, note, approveLabel, like, outcome, held, onAnswer, onDecide, onStart, onTickets, sending, words, id, question, written, folded }: AskCardProps) {\n  const pw = packWords(words);", "AskCard's signature");
tsx = swap(tsx, `  return (
    <div className={cx("pc-ask", resolved && "pc-ask--resolved", resolved && held && "pc-ask--held")} data-kind={kind}>`, `  // App patch (parts-sync.ts): an answered command is a record, and a run can have dozens.
  if (resolved && folded) {
    return (
      <div className="pc-ask pc-ask--resolved pc-ask--folded" id={id} data-kind={kind}>
        <Disclosure summary={<><span className="pc-ask__outcome">{outcome}</span><code>{body.split("\\n").find(l => l.trim()) ?? ""}</code></>}>
          <div className="pc-ask__title">{title}</div>
          {plain && (
            <div className="pc-ask__plain" role="note" aria-label="In plain words">
              <div className="pc-ask__plain-head">In plain words</div>
              <dl>{plain.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            </div>
          )}
          {cmd ? <AskCommand body={body} noun={kind === "tool" ? "call" : "command"} /> : <div className="pc-ask__body">{body}</div>}
        </Disclosure>
      </div>
    );
  }
  return (
    <div className={cx("pc-ask", resolved && "pc-ask--resolved", resolved && held && "pc-ask--held")} id={id} data-kind={kind}>`, "AskCard's card");
tsx = swap(tsx, `{kind === "plan" ? <AskPlanRows body={body} /> : <div className={cx("pc-ask__body", cmd && "pc-ask__body--cmd")}>{body}</div>}`,
  `{written ? <Disclosure summary="The plan as it was written"><div className="pc-ask__body">{body}</div></Disclosure>
        : kind === "plan" ? <AskPlanRows body={body} />
        : cmd ? <AskCommand body={body} noun={kind === "tool" ? "call" : "command"} /> : <div className="pc-ask__body">{body}</div>}`, "AskCard's body");
const askCardDoc = "/** An approval card: a plan, a shell command,";
tsx = swap(tsx, askCardDoc, `/** App patch (parts-sync.ts). The command or call an approval is for. A long one shows its first 300px (--ask-clip), with a button under it that says how long it is and shows the rest, or puts it away again. */
function AskCommand({ body, noun }: { body: string; noun: string }) {
  const [all, setAll] = React.useState(false);
  const [long, setLong] = React.useState(false);
  const wrap = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  // Measured, not counted: one line can wrap to twenty. Again when its width changes, or a fold it's in opens. Shown whole, it stays long, so it can be put away.
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || all) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    watch?.observe(el);
    return () => watch?.disconnect();
  }, [body, all]);
  // Put away from its far end, its start would be left above the window: it comes back into view.
  const flip = () => { setAll(!all); if (all) requestAnimationFrame(() => wrap.current?.scrollIntoView?.({ block: "nearest" })); };
  const lines = body.trimEnd().split("\\n").length;
  return (
    <div className="pc-ask__cmd" ref={wrap} data-clipped={(long && !all) || undefined}>
      <div className={cx("pc-ask__body pc-ask__body--cmd", !all && "pc-ask__body--clip")} id={id} ref={box}>{body}</div>
      {long && (
        <button type="button" className="pc-more__btn" aria-expanded={all} aria-controls={id} onClick={flip}>
          {all ? "Show less" : \`Show the whole \${noun}\${lines > 1 ? \` (\${lines} lines)\` : ""}\`}<Icon name={all ? "chevronUp" : "chevron"} />
        </button>
      )}
    </div>
  );
}

${askCardDoc}`, "AskCard's own words");
tsx = swap(tsx, '<span className="pc-ask__note">It carries on this conversation. Nobody has left camp yet.</span>', '<span className="pc-ask__note">It carries on this conversation. Nobody has left {pw.camp} yet.</span>', "AskCard's start note");
tsx = swap(tsx, '<div className="pc-ask__note">{note ?? ASK_NOTE[kind]}</div>', '<div className="pc-ask__note">{note ?? (kind === "tool" ? `This connector tool makes changes outside the ${pw.camp}.` : ASK_NOTE[kind])}</div>', "AskCard's note");
tsx = swap(tsx, `<div className="pc-ask__row">
            {kind === "plan" ? (`, `<div className="pc-ask__row">
            {question ? (
              <><span className="pc-ask__question">{question.text}</span>{question.actions}</>
            ) : kind === "plan" ? (`, "AskCard's question");

// QuestRow: the app's log keeps whether a row is open itself (it differs under Condensed and Detailed, and a
// row waiting on you is open whatever was picked), a failed step has its retry beside the row, a link from the
// trail scrolls to a row by its id, and what a closed row's step is doing now is the app's own folding line
// (feed/log/NowLines.tsx: the call it's on, how long, and a count that opens what it has said), richer than
// `doing`. The run's total is a row at the foot. Someone added to the crew has a colour of their own, which
// the app sets as --c with a class: QuestRow and Message take that class.
tsx = swap(tsx, "  children?: React.ReactNode;\n  defaultOpen?: boolean;\n}\n\n/** One quest as a row of the log:",
  "  children?: React.ReactNode;\n  defaultOpen?: boolean;\n  /** App patch (parts-sync.ts). Whether it's open, when the caller keeps that itself: with onToggle the row is a button that calls it. */\n  open?: boolean;\n  onToggle?: () => void;\n  /** App patch (parts-sync.ts). The row's own tooltip, in place of \"Show what this step did\". */\n  title?: string;\n  /** App patch (parts-sync.ts). The row's id, so a link elsewhere can scroll to it. */\n  id?: string;\n  /** App patch (parts-sync.ts). A control of the row's own beside it, outside the button: a failed step's retry. */\n  aside?: React.ReactNode;\n  /** App patch (parts-sync.ts). The caller's own lines under the row, open or not: what it's doing now, the page it's on. */\n  under?: React.ReactNode;\n  /** App patch (parts-sync.ts). The run's total, at the foot of the log: quieter, with no line under it. */\n  total?: boolean;\n  /** App patch (parts-sync.ts). The app's colour class for someone added to the crew (c-x-teal): it sets --c, and the name is drawn in it. */\n  crewClass?: string;\n}\n\n/** One quest as a row of the log:", "QuestRow's props");
tsx = swap(tsx, "export function QuestRow({ state, time, who, crew, what, tags, says, seconds, doing, brief, procs, children, defaultOpen = false }: QuestRowProps) {\n  const [mine, setMine] = React.useState(defaultOpen);\n  const opens = children != null;\n  const open = opens && (state === \"waiting\" || mine);",
  "export function QuestRow({ state, time, who, crew, what, tags, says, seconds, doing, brief, procs, children, defaultOpen = false, open: held, onToggle, title, id, aside, under, total, crewClass }: QuestRowProps) {\n  const [mine, setMine] = React.useState(defaultOpen);\n  // App patch (parts-sync.ts): the caller may keep whether it's open.\n  const opens = onToggle != null || children != null;\n  const open = onToggle ? !!held : opens && (state === \"waiting\" || mine);", "QuestRow's signature");
tsx = swap(tsx, "      <span className=\"pc-qrow__who\" data-crew={crew}>{who}</span>\n      <span className=\"pc-qrow__what\">",
  "      <span className={cx(\"pc-qrow__who\", crewClass)} data-crew={crew}>{who}</span>\n      <span className=\"pc-qrow__what\">", "QuestRow's who cell");
tsx = swap(tsx, "    <div className={cx(\"pc-qrow\", open && \"pc-qrow--open\")}>\n      {opens\n        ? <button type=\"button\" className=\"pc-qrow__row\" data-state={state} aria-expanded={open} title={open ? \"Hide what this step did\" : \"Show what this step did\"} onClick={() => setMine(!open)}>{cells}</button>\n        : <div className=\"pc-qrow__row\" data-state={state}>{cells}</div>}",
  "    <div className={cx(\"pc-qrow\", open && \"pc-qrow--open\", total && \"pc-qrow--total\")} id={id}>\n      {(() => {\n        const row = opens\n          ? <button type=\"button\" className=\"pc-qrow__row\" data-state={state} aria-expanded={open} title={title ?? (open ? \"Hide what this step did\" : \"Show what this step did\")} onClick={onToggle ?? (() => setMine(!open))}>{cells}</button>\n          : <div className=\"pc-qrow__row\" data-state={state} title={title}>{cells}</div>;\n        return aside ? <div className=\"pc-qrow__line\">{row}{aside}</div> : row;\n      })()}", "QuestRow's row");
tsx = swap(tsx, "      })()}\n    </div>\n  );\n}\n\n/** A small chip on a quest's row",
  "      })()}\n      {under}\n    </div>\n  );\n}\n\n/** A small chip on a quest's row", "QuestRow's lines under");
// QuestTag: a count that went against you (2 declined) is said in red.
tsx = swap(tsx, "export function QuestTag({ children, going, title }: { children: React.ReactNode; going?: boolean; title?: string }) {\n  return <span className={cx(\"pc-qrow__tag\", going && \"pc-qrow__tag--going\")} title={title}>{children}</span>;",
  "export function QuestTag({ children, going, bad, title }: { children: React.ReactNode; going?: boolean; /** App patch (parts-sync.ts). */ bad?: boolean; title?: string }) {\n  return <span className={cx(\"pc-qrow__tag\", going && \"pc-qrow__tag--going\", bad && \"pc-qrow__tag--bad\")} title={title}>{children}</span>;", "QuestTag");
// PlanList: the app's log is this list with or without a plan. With none, the head is the log's name alone
// (no "0 of 0 done"), and only the first stretch of rows in a run has a head at all. The list is a named
// group, its who column is as wide as the longest name in it, the rows still follow the plan drawn as a
// trail, and the trail's card ends with the quests sent on no step.
tsx = swap(tsx, "  /** Where each step stands, in the plan's order: counted in the head and drawn as its bar. */\n  states: StepState[];",
  "  /** Where each step stands, in the plan's order: counted in the head and drawn as its bar. App patch (parts-sync.ts): left out for a log with no plan, whose head is its name alone. */\n  states?: StepState[];", "PlanList's states");
tsx = swap(tsx, "  /** The plan's rows: QuestRows for the quests sent, plain QuestRows for the steps nobody is on yet. */\n  children?: React.ReactNode;\n}",
  "  /** The plan's rows: QuestRows for the quests sent, plain QuestRows for the steps nobody is on yet. */\n  children?: React.ReactNode;\n  /** App patch (parts-sync.ts). The list's name, as a group: \"Log\". */\n  label?: string;\n  /** App patch (parts-sync.ts). How wide the rows' who column is: \"9ch\". */\n  whoWidth?: string;\n  /** App patch (parts-sync.ts). false: rows with no head over them (a later stretch of a run's rows). */\n  head?: boolean;\n  /** App patch (parts-sync.ts). Under the trail, in its card: the quests sent on no step. */\n  under?: React.ReactNode;\n}", "PlanList's props");
tsx = swap(tsx, "export function PlanList({ states, view = \"list\", onView, onFull, trail, cap = \"Log\", children }: PlanListProps) {\n  const count = (st: StepState) => states.filter(x => x === st).length;",
  "export function PlanList({ states: given, view = \"list\", onView, onFull, trail, cap = \"Log\", children, label, whoWidth, head = true, under }: PlanListProps) {\n  // App patch (parts-sync.ts): a log with no plan, and the list's own name and who column.\n  const states = given ?? [];\n  const frame = { role: label ? \"group\" : undefined, \"aria-label\": label, style: whoWidth ? { \"--lg-who\": whoWidth } as React.CSSProperties : undefined };\n  const count = (st: StepState) => states.filter(x => x === st).length;", "PlanList's signature");
tsx = swap(tsx, "  if (view === \"trail\") {\n    return (\n      <div className=\"pc-plan-card\" role=\"group\" aria-label=\"The plan, step by step\">\n        <div className=\"pc-plan-card__head\"><b>Plan</b><span>{stands}</span>{views}</div>\n        <div className=\"pc-plan-card__trail\" role=\"group\" aria-label=\"The plan as a trail\" tabIndex={0}>{trail}</div>\n      </div>\n    );\n  }",
  "  if (view === \"trail\" && given) {\n    const card = (\n      <div className=\"pc-plan-card\" role=\"group\" aria-label=\"The plan, step by step\">\n        <div className=\"pc-plan-card__head\"><b>Plan</b><span>{stands}</span>{views}</div>\n        <div className=\"pc-plan-card__trail\" role=\"group\" aria-label=\"The plan as a trail\" tabIndex={0}>{trail}</div>\n        {under}\n      </div>\n    );\n    // App patch (parts-sync.ts): the plan's rows still follow its card.\n    return children == null && !label ? card : <div className=\"pc-plan pc-plan--trail\" {...frame}>{card}{children}</div>;\n  }", "PlanList's trail");
tsx = swap(tsx, "    <div className=\"pc-plan\">\n      <div className=\"pc-plan__head\" role=\"group\" aria-label=\"The plan, step by step\">\n        <span className=\"pc-plan__cap\">{cap}</span>\n        <span className=\"pc-plan__meta\">{stands}</span>",
  "    <div className=\"pc-plan\" {...frame}>\n      {head && <div className=\"pc-plan__head\" role={given ? \"group\" : undefined} aria-label={given ? \"The plan, step by step\" : undefined}>\n        <span className=\"pc-plan__cap\">{cap}</span>\n        {given && <span className=\"pc-plan__meta\">{stands}</span>}", "PlanList's head");
tsx = swap(tsx, "        {views}\n      </div>\n      {children}\n    </div>\n  );\n}",
  "        {given && views}\n      </div>}\n      {children}\n    </div>\n  );\n}", "PlanList's head's end");
// Message: the colour class of someone added to the crew. Notice: Auto's pick says why on hover.
tsx = swap(tsx, "export function Message({ crew = \"other\", who, mark, avatar, aside, streaming, children }: MessageProps) {",
  "export function Message({ crew = \"other\", who, mark, avatar, aside, streaming, children, crewClass }: MessageProps) {", "Message's signature");
tsx = swap(tsx, "  /** What they said: Prose, or plain text. */\n  children: React.ReactNode;\n}",
  "  /** What they said: Prose, or plain text. */\n  children: React.ReactNode;\n  /** App patch (parts-sync.ts). The app's colour class for someone added to the crew (c-x-teal): it sets --c. */\n  crewClass?: string;\n}", "Message's props");
tsx = swap(tsx, "    <div className=\"pc-msg\" data-crew={crew}>",
  "    <div className={cx(\"pc-msg\", crewClass)} data-crew={crew}>", "Message's frame");
tsx = swap(tsx, "  icon?: IconName | \"none\";\n  children: React.ReactNode;\n}\n\n/** A quiet line in a run",
  "  icon?: IconName | \"none\";\n  /** App patch (parts-sync.ts). More about it, on hover: why Auto picked the model. */\n  title?: string;\n  children: React.ReactNode;\n}\n\n/** A quiet line in a run", "Notice's props");
tsx = swap(tsx, "export function Notice({ kind = \"notice\", icon, children }: NoticeProps) {",
  "export function Notice({ kind = \"notice\", icon, title, children }: NoticeProps) {", "Notice's signature");
tsx = swap(tsx, "    <div className={cx(\"pc-notice\", kind === \"route\" && \"pc-notice--route\", kind === \"sys\" && \"pc-notice--sys\")}>",
  "    <div className={cx(\"pc-notice\", kind === \"route\" && \"pc-notice--route\", kind === \"sys\" && \"pc-notice--sys\")} title={title}>", "Notice's frame");
// -- the run's footer and the small pieces under it --
// Pill: what the word means, on hover (the badge beside an answer that's ADHD'ed says how it came to be).
if (!tsx.includes("export function Pill({ tone = \"plain\", title, children }")) {
  tsx = swap(tsx, "  tone?: \"plain\" | \"live\" | \"done\" | \"bad\";\n  children: React.ReactNode;\n}",
    "  tone?: \"plain\" | \"live\" | \"done\" | \"bad\";\n  /** App patch (parts-sync.ts). What the word means, on hover. */\n  title?: string;\n  children: React.ReactNode;\n}", "Pill's props");
  tsx = swap(tsx, "export function Pill({ tone = \"plain\", children }: PillProps) {\n  return <span className={cx(\"pc-pill\", tone !== \"plain\" && \"pc-pill--\" + tone)}>",
    "export function Pill({ tone = \"plain\", title, children }: PillProps) {\n  return <span className={cx(\"pc-pill\", tone !== \"plain\" && \"pc-pill--\" + tone)} title={title}>", "Pill");
}
// ImageGrid: a run's pictures (feed/PictureGrid.tsx) say where each is on hover, one that can't be
// fetched (deleted since, or moved) is told to the caller, who drops it, and past the first few the
// grid's last cell is the caller's button for the rest.
tsx = swap(tsx, "  /** Quiet sans facts: size, when. */\n  meta?: React.ReactNode;\n}",
  "  /** Quiet sans facts: size, when. */\n  meta?: React.ReactNode;\n  /** App patch (parts-sync.ts). On hover over its tile in a grid: where the picture is. */\n  title?: string;\n}", "MediaItem");
tsx = swap(tsx, "  /** Smallest tile width, px. Default 132. */\n  min?: number;\n}",
  "  /** Smallest tile width, px. Default 132. */\n  min?: number;\n  /** App patch (parts-sync.ts). A picture couldn't be fetched: the caller takes it out of the items. */\n  onGone?: (index: number) => void;\n  /** App patch (parts-sync.ts). The grid's last cell: a Button that shows the rest. */\n  more?: React.ReactNode;\n}", "ImageGrid's props");
tsx = swap(tsx, "export function ImageGrid({ items, onOpen, label, min = 132 }: ImageGridProps) {", "export function ImageGrid({ items, onOpen, label, min = 132, onGone, more }: ImageGridProps) {", "ImageGrid's signature");
tsx = swap(tsx, "<button type=\"button\" className=\"pc-imagegrid__tile\" onClick={() => onOpen?.(i)} aria-label={\"Open \" + it.alt}>\n            <img src={it.poster ?? it.src} alt=\"\" loading=\"lazy\" />",
  "<button type=\"button\" className=\"pc-imagegrid__tile\" onClick={() => onOpen?.(i)} aria-label={\"Open \" + it.alt} title={it.title}>\n            <img src={it.poster ?? it.src} alt=\"\" loading=\"lazy\" onError={onGone && (() => onGone(i))} />", "ImageGrid's tile");
tsx = swap(tsx, "          {it.caption && <span className=\"pc-imagegrid__cap\">{it.caption}</span>}\n        </li>\n      ))}\n    </ul>",
  "          {it.caption && <span className=\"pc-imagegrid__cap\">{it.caption}</span>}\n        </li>\n      ))}\n      {more && <li>{more}</li>}\n    </ul>", "ImageGrid's last cell");
// -- the dialogs, the branch strip and the standalone cards --
// Dialog: a pull request's description needs more than 520px to be read over, and less than the wide kind's
// fixed 680px height (feed/PrDialog.tsx). The catalog's own onSubmit makes a dialog a form. And a dialog that
// stands where something broke is an alert dialog (components/ErrorBoundary.tsx): the part's role was always dialog.
tsx = swap(tsx, "  /** Makes the dialog a form: Enter in a field, or a submit button in the foot, calls this. */\n  onSubmit?: () => void;\n}",
  "  /** Makes the dialog a form: Enter in a field, or a submit button in the foot, calls this. */\n  onSubmit?: () => void;\n  /** App patch (parts-sync.ts). Its width in px where 520 is too narrow: a long text to read over. Never wider than the window. */\n  width?: number;\n  /** App patch (parts-sync.ts). It says something went wrong and waits for an answer: an alert dialog, to a screen reader. */\n  alert?: boolean;\n}", "Dialog's props");
tsx = swap(tsx, "export function Dialog({ no, title, onClose, foot, children, closeOnScrim = true, sub, wide, top, onSubmit }: DialogProps) {",
  "export function Dialog({ no, title, onClose, foot, children, closeOnScrim = true, sub, wide, top, onSubmit, width, alert }: DialogProps) {", "Dialog's signature");
tsx = swap(tsx, '<Box ref={box as any} className={cx("pc-dialog", wide && "pc-dialog--wide")} data-depth={depth || undefined} style={{ zIndex: modalZ(depth) }} role="dialog"',
  '<Box ref={box as any} className={cx("pc-dialog", wide && "pc-dialog--wide")} data-depth={depth || undefined} style={{ zIndex: modalZ(depth), width: width ? `min(${width}px, 100%)` : undefined /* App patch (parts-sync.ts) */ }} role={alert ? "alertdialog" : "dialog"}', "Dialog's box");
// NextStep: with work in several repositories the strip is named for the one it's about; a conversation
// with no branch of its own (a failed run in your checkout) has no stages to show; and the branch says
// which folder it's checked out in, on hover.
tsx = swap(tsx, "  /** One repository's row in Files: no stages and no branch. */\n  compact?: boolean;\n  busy?: boolean;\n}",
  "  /** One repository's row in Files: no stages and no branch. */\n  compact?: boolean;\n  busy?: boolean;\n  /** App patch (parts-sync.ts). The strip's name. Default \"Where this work stands\". */\n  label?: string;\n  /** App patch (parts-sync.ts). False: no stages, for work with no branch of its own. Default true. */\n  stages?: boolean;\n  /** App patch (parts-sync.ts). The folder the branch is checked out in, on hover over it. */\n  path?: string;\n}", "NextStep's props");
tsx = swap(tsx, "export function NextStep({ stage, says, repo, branch, prUrl, next, more = [], others, compact, busy }: NextStepProps) {",
  "export function NextStep({ stage, says, repo, branch, prUrl, next, more = [], others, compact, busy, label, stages = true, path }: NextStepProps) {", "NextStep's signature");
tsx = swap(tsx, "data-stage={stage} role=\"group\" aria-label=\"Where this work stands\">\n      {!compact && (\n        <ol className=\"pc-next__steps\"",
  "data-stage={stage} role=\"group\" aria-label={label ?? \"Where this work stands\"}>\n      {!compact && stages && (\n        <ol className=\"pc-next__steps\"", "NextStep's name and stages");
tsx = swap(tsx, "{branch && !compact && <code><Icon name=\"branch\" /> {branch}</code>}", "{branch && !compact && <code title={path}><Icon name=\"branch\" /> {branch}</code>}", "NextStep's branch");
// Prose and CodeBlock: the app's Markdown renderer (components/Markdown.tsx) is what Prose frames. A caller
// sets its own size on it (a job's report), and a code block is drawn coloured by the app's highlighter:
// the same characters, so Copy still copies the plain text.
tsx = swap(tsx, "  children: React.ReactNode;\n  className?: string;\n}\n\n/** A message as rich text",
  "  children: React.ReactNode;\n  className?: string;\n  /** App patch (parts-sync.ts). The caller's own size for it: a report read in a narrow panel. */\n  style?: React.CSSProperties;\n}\n\n/** A message as rich text", "Prose's props");
tsx = swap(tsx, "export function Prose({ children, className }: ProseProps) {\n  return <div className={cx(\"pc-prose\", className)}>{children}</div>;",
  "export function Prose({ children, className, style }: ProseProps) {\n  return <div className={cx(\"pc-prose\", className)} style={style}>{children}</div>;", "Prose");
tsx = swap(tsx, "  /** The code as plain text, so Copy copies exactly what is shown. */\n  children: string;\n}",
  "  /** The code as plain text, so Copy copies exactly what is shown. */\n  children: string;\n  /** App patch (parts-sync.ts). The same code, coloured: drawn in place of the plain text. Copy still copies `children`. */\n  code?: React.ReactNode;\n  /** App patch (parts-sync.ts). Copy's name to a screen reader, where another Copy stands near it (the one under an answer): Copy the code. */\n  copyLabel?: string;\n}", "CodeBlock's props");
tsx = swap(tsx, "export function CodeBlock({ lang, children }: CodeBlockProps) {", "export function CodeBlock({ lang, children, code, copyLabel }: CodeBlockProps) {", "CodeBlock's signature");
tsx = swap(tsx, "<Button variant=\"quiet\" small icon={copied ? \"check\" : \"copy\"} onClick={copy}>{copied ? \"Copied\" : \"Copy\"}</Button>\n      </figcaption>",
  "<Button variant=\"quiet\" small icon={copied ? \"check\" : \"copy\"} aria-label={copyLabel && (copied ? \"Copied\" : copyLabel)} onClick={copy}>{copied ? \"Copied\" : \"Copy\"}</Button>\n      </figcaption>", "CodeBlock's Copy");
tsx = swap(tsx, "      <pre><code>{children}</code></pre>\n    </figure>", "      <pre>{code ?? <code>{children}</code>}</pre>\n    </figure>", "CodeBlock's code");
// SpecTable: a column that names its row (what a project's checking was for, in components/Payoff.tsx) is
// that row's header.
tsx = swap(tsx, "  /** Right-aligned, tabular figures. */\n  num?: boolean;\n  /** The column head becomes a button that sorts by it. */",
  "  /** Right-aligned, tabular figures. */\n  num?: boolean;\n  /** App patch (parts-sync.ts). The column names its row: its cells are row headers. */\n  rowHead?: boolean;\n  /** The column head becomes a button that sorts by it. */", "SpecTable's column");
tsx = swap(tsx, "<tr key={i}>{columns.map(c => <td key={c.key} className={c.num ? \"num\" : undefined}>{r[c.key]}</td>)}</tr>",
  "<tr key={i}>{columns.map(c => c.rowHead ? <th key={c.key} scope=\"row\">{r[c.key]}</th> : <td key={c.key} className={c.num ? \"num\" : undefined}>{r[c.key]}</td>)}</tr>", "SpecTable's cells");
// StackedBar: each piece of the bar says what it is on hover, and a part can say what it counts on its row
// in the key (what fills a run's context, in feed/ThreadStatus.tsx).
tsx = swap(tsx, "  /** Any CSS colour or token, if neither of the above. */\n  color?: string;\n}",
  "  /** Any CSS colour or token, if neither of the above. */\n  color?: string;\n  /** App patch (parts-sync.ts). What the part counts, on hover over its row in a StackedBar's key. */\n  hint?: string;\n}", "ChartPart");
tsx = swap(tsx, "{parts.map((p, i) => p.value > 0 && <span key={p.label} style={{ flexGrow: p.value, background: partColour(p, i) }} />)}",
  "{parts.map((p, i) => p.value > 0 && <span key={p.label} title={`${p.label}: ${format(p.value)}` /* App patch (parts-sync.ts) */} style={{ flexGrow: p.value, background: partColour(p, i) }} />)}", "StackedBar's pieces");
tsx = swap(tsx, "            <li key={p.label}><span className=\"pc-legend__key\"", "            <li key={p.label} title={p.hint}><span className=\"pc-legend__key\"", "StackedBar's key");
// Dot: a state the three tones don't cover takes a token's colour, as Tag and a chart's part do: the accent
// for a worktree with uncommitted files (feed/Workspaces.tsx).
tsx = swap(tsx, "  /** idle (faint, the default), busy (accent: under way), live (green) or warn (red). */\n  tone?: \"idle\" | \"busy\" | \"live\" | \"warn\";\n}\n\n/** A 7px round mark",
  "  /** idle (faint, the default), busy (accent: under way), live (green) or warn (red). */\n  tone?: \"idle\" | \"busy\" | \"live\" | \"warn\";\n  /** App patch (parts-sync.ts). Any CSS colour or token, for a state the tones don't cover. */\n  color?: string;\n}\n\n/** A 7px round mark", "Dot's props");
tsx = swap(tsx, "export function Dot({ tone = \"idle\" }: DotProps) {\n  return <span className={cx(\"pc-dot\", tone !== \"idle\" && \"pc-dot--\" + tone)} aria-hidden=\"true\" />;",
  "export function Dot({ tone = \"idle\", color }: DotProps) {\n  return <span className={cx(\"pc-dot\", tone !== \"idle\" && \"pc-dot--\" + tone)} style={color ? { background: color } : undefined} aria-hidden=\"true\" />;", "Dot");
// WorkCard (PC-105): the ticket wizard's Where step says on hover what the project card is and what pressing it
// does, and what each folder's switch leaves out, as the app's own cards did.
tsx = swap(tsx, "  /** Usually WorkPick rows in a radiogroup. */\n  children?: React.ReactNode;\n}",
  "  /** Usually WorkPick rows in a radiogroup. */\n  children?: React.ReactNode;\n  /** App patch (parts-sync.ts). A tooltip on the head: what the card is, and what pressing it does. */\n  title?: string;\n  /** App patch (parts-sync.ts). A tooltip on the switch: what turning it off leaves out. */\n  useTitle?: string;\n}", "WorkCard's props");
tsx = swap(tsx, "export function WorkCard({ icon, name, now, changed, tag, on = true, onUse, open, onFold, note, lead, children }: WorkCardProps) {",
  "export function WorkCard({ icon, name, now, changed, tag, on = true, onUse, open, onFold, note, lead, children, title, useTitle }: WorkCardProps) {", "WorkCard's signature");
tsx = swap(tsx, '<button type="button" className="pc-workcard__fold" aria-expanded={!!open} onClick={onFold}>{inner}',
  '<button type="button" className="pc-workcard__fold" aria-expanded={!!open} title={title} onClick={onFold}>{inner}', "WorkCard's fold");
tsx = swap(tsx, ': <div className="pc-workcard__fold">{inner}</div>}', ': <div className="pc-workcard__fold" title={title}>{inner}</div>}', "WorkCard's head");
tsx = swap(tsx, 'checked={on} role="switch" onChange={e => onUse(e.target.checked)}', 'checked={on} role="switch" title={useTitle} onChange={e => onUse(e.target.checked)}', "WorkCard's switch");
// Pager (PC-63): the Changes view's two buttons say on hover which key does the same (k and j).
tsx = swap(tsx, "  /** Names for the two buttons. Default Previous and Next. */\n  prevLabel?: string;\n  nextLabel?: string;\n}",
  "  /** Names for the two buttons. Default Previous and Next. */\n  prevLabel?: string;\n  nextLabel?: string;\n  /** App patch (parts-sync.ts). A tooltip on each button, when it says more than the name: the key that does the same. */\n  prevTitle?: string;\n  nextTitle?: string;\n}", "Pager's props");
tsx = swap(tsx, 'export function Pager({ page, pages, onPage, of, label = "Pages", prevLabel = "Previous", nextLabel = "Next" }: PagerProps) {',
  'export function Pager({ page, pages, onPage, of, label = "Pages", prevLabel = "Previous", nextLabel = "Next", prevTitle, nextTitle }: PagerProps) {', "Pager's signature");
tsx = swap(tsx, 'icon="chevronLeft" aria-label={prevLabel} disabled', 'icon="chevronLeft" aria-label={prevLabel} title={prevTitle} disabled', "Pager's previous button");
tsx = swap(tsx, 'icon="chevronRight" aria-label={nextLabel} disabled', 'icon="chevronRight" aria-label={nextLabel} title={nextTitle} disabled', "Pager's next button");
// FolderAdd (PC-106, for the project dialog): the pack's word in "What the crew can do in it".
tsx = swap(tsx, "  choosing?: boolean;\n  onCancel?: () => void;\n}",
  "  choosing?: boolean;\n  onCancel?: () => void;\n  /** App patch (parts-sync.ts). The pack's words: { crew: \"staff\" }. */\n  words?: PackWords;\n}", "FolderAdd's props");
tsx = swap(tsx, "export function FolderAdd({ path, onPath, access, onAccess, onAdd, onChoose, choosing, onCancel }: FolderAddProps) {",
  "export function FolderAdd({ path, onPath, access, onAccess, onAdd, onChoose, choosing, onCancel, words }: FolderAddProps) {\n  const pw = packWords(words);", "FolderAdd's signature");
tsx = swap(tsx, '<Segmented label="What the crew can do in it" value={access}', '<Segmented label={`What the ${pw.crew} can do in it`} value={access}', "FolderAdd's access");
// RefList (PC-106): what's typed and not yet pinned is told to the caller, so a save can pin it too (the
// app's box of references saved whatever was in it).
tsx = swap(tsx, "  onChange: (items: string[]) => void;\n  label?: string;\n  placeholder?: string;\n}",
  "  onChange: (items: string[]) => void;\n  label?: string;\n  placeholder?: string;\n  /** App patch (parts-sync.ts). Told what's in the box as it changes: typed, and not pinned yet. */\n  onDraft?: (text: string) => void;\n}", "RefList's props");
tsx = swap(tsx, 'export function RefList({ items, onChange, label = "Pinned references", placeholder = "links/app/docs/architecture.md or https://…" }: RefListProps) {\n  const [draft, setDraft] = React.useState("");',
  'export function RefList({ items, onChange, label = "Pinned references", placeholder = "links/app/docs/architecture.md or https://…", onDraft }: RefListProps) {\n  const [draft, setOwnDraft] = React.useState("");\n  const setDraft = (text: string) => { setOwnDraft(text); onDraft?.(text); };', "RefList's draft");
// ModelRow (PC-106): the ring as the app draws it (the pack's mark, the colour of a member you added), in
// place of the Guild's.
tsx = swap(tsx, "  /** The model and effort selects. */\n  children: React.ReactNode;\n}",
  "  /** The model and effort selects. */\n  children: React.ReactNode;\n  /** App patch (parts-sync.ts). Their ring, in place of the Guild's mark: an Avatar at 22px. */\n  avatar?: React.ReactNode;\n}", "ModelRow's props");
tsx = swap(tsx, "export function ModelRow({ crew, name, children }: ModelRowProps) {", "export function ModelRow({ crew, name, children, avatar }: ModelRowProps) {", "ModelRow's signature");
tsx = swap(tsx, '<span className="pc-modelrow__who"><Avatar crew={crew} size={22} />{name}</span>', '<span className="pc-modelrow__who">{avatar ?? <Avatar crew={crew} size={22} />}{name}</span>', "ModelRow's ring");
// Composer, in a crew member's page (components/AgentDrawer.tsx): Enter alone sends there, and Shift-Enter
// is a new line, as that box always did. (After the Composer's own patches above.)
tsx = swap(tsx, "  dropping?: boolean;\n}", "  dropping?: boolean;\n  /** App patch (parts-sync.ts): Enter alone sends, and Shift-Enter is a new line. For the plain box. */\n  enterSends?: boolean;\n}", "Composer's enterSends prop");
tsx = swap(tsx, "canSend, sending, dropping }: ComposerProps) {", "canSend, sending, dropping, enterSends }: ComposerProps) {", "Composer's enterSends");
tsx = swap(tsx, 'value={text} onChange={e => set(e.target.value)}\n            onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing)',
  'value={text} onChange={e => set(e.target.value)}\n            onKeyDown={e => { if (e.key === "Enter" && (enterSends ? !e.shiftKey : e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing)', "Composer's Enter");
// Dictation in the message box (components/Dictate.tsx): the catalog has no microphone yet. Until it does,
// these are added here, built from what it has. Drop each as the catalog gains it:
//   - the mic icon (APP_ICONS, above);
//   - TalkButton, the microphone in the box's foot (a quiet icon Button that stays pressed, with a solid 2px
//     accent edge, while it listens), and Waveform, how loud it has heard you (a row of dashes that stand up with your voice);
//   - two places in Composer's foot: `talk`, a TalkButton just before Send, and `listening`, which says the
//     box is listening (a Waveform that fills the gap between the tools and the mic, and the time);
//   - KeyCapture, the control in Settings that sets the dictation key by pressing it (a Kbd, a Button that
//     waits for the key with a solid 2px accent edge, a way back to the default and a line under them).
tsx = swap(tsx, "  enterSends?: boolean;\n}", `  enterSends?: boolean;
  /** App patch (parts-sync.ts): a TalkButton, just before Send: dictation. */
  talk?: React.ReactNode;
  /** App patch (parts-sync.ts): what says the box is listening, in the foot's gap up against the TalkButton: a Waveform, which takes the room there is, and after it the time or a Spinner. Words for a screen reader go in a pc-sr span. */
  listening?: React.ReactNode;
}`, "Composer's props, for dictation");
tsx = swap(tsx, "canSend, sending, dropping, enterSends }: ComposerProps) {", "canSend, sending, dropping, enterSends, talk, listening }: ComposerProps) {", "Composer's signature, for dictation");
tsx = swap(tsx, "        {meter && <span className=\"pc-composer__meter\">{meter}</span>}\n",
  "        {listening && <span className=\"pc-composer__listening\">{listening}</span>}\n        {meter && <span className=\"pc-composer__meter\">{meter}</span>}\n", "Composer's meter, for the listening line");
tsx = swap(tsx, "        {running && <Button small onClick={send} disabled={empty || sending} title=", "        {talk}\n        {running && <Button small onClick={send} disabled={empty || sending} title=", "Composer's Queue or Steer, for the Talk button");
tsx = swap(tsx, `${rule}// PC-14 Status\n`, `${rule}// App patch (parts-sync.ts): Talk button, Waveform and Key capture. Dictation in the message box and its key in Settings; not in the catalog yet.
${rule}
export interface TalkButtonProps extends Omit<ButtonProps, "variant" | "small" | "icon" | "kbd" | "children"> {
  /** The microphone is open: the button stays pressed, and the next press ends it. */
  listening?: boolean;
  /** What was said is on its way back as text: the button waits. */
  busy?: boolean;
  /** Why it can't listen here (a page that isn't secure), as its tooltip. It shows as off but still takes a press, so the caller can say why in the open. */
  off?: string;
  /** The key that does the same, for its tooltip: Ctrl+Shift+Space. */
  keys?: string;
  /** The key is pressed once to start and again to stop, not held: the tooltip says so. */
  tap?: boolean;
}

/** App patch (parts-sync.ts). The microphone in the message box's foot: press to talk, press again to stop. A quiet icon Button that stays pressed, with a solid 2px accent edge, while it listens. */
export const TalkButton = React.forwardRef<HTMLButtonElement, TalkButtonProps>(function TalkButton(
  { listening, busy, off, keys, tap, className, title, ...rest }, ref) {
  return (
    <Button variant="quiet" small icon="mic" aria-label="Dictate" aria-pressed={off ? undefined : !!listening} aria-disabled={off ? true : undefined} aria-busy={busy || undefined}
      title={title ?? off ?? (listening ? "Stop listening, and put your words in the box" : \`Dictate\${keys ? (tap ? \` (or press \${keys}, talk, and press it again)\` : \` (or hold \${keys} and talk)\`) : ""}\`)}
      {...rest} ref={ref} className={cx("pc-talk", className)} />
  );
});

export interface WaveformProps {
  /** How loud it has been, oldest first, each from 0 (silence) to 1: a dash for each. The last is now. */
  levels: number[];
  /** It has stopped listening: the dashes stand as they were, in the quiet colour. */
  still?: boolean;
  /** Its name for screen readers. Default "Microphone level". */
  label?: string;
}

/** App patch (parts-sync.ts). How loud the microphone has heard you: a row of dashes, the newest at the right, each standing up in accent as far as the sound was loud. It fills the room it's given, and the oldest fade as they run off its left end. It moves many times a second, so keep it out of a live region. */
export function Waveform({ levels, still, label = "Microphone level" }: WaveformProps) {
  const at = (v: number) => Math.round(Math.max(0, Math.min(1, v || 0)) * 100);
  return (
    <span className="pc-wave" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={at(levels[levels.length - 1])} data-still={still || undefined}>
      {levels.map((v, i) => <i key={i} data-on={at(v) > 6 || undefined} style={{ "--v": at(v) / 100 } as React.CSSProperties} />)}
    </span>
  );
}

export interface KeyCaptureProps {
  /** What the key does, for screen readers and the button: Dictation key. */
  label: string;
  /** The key as it's set now, as it's written: Ctrl+Shift+Space. */
  keys: string;
  /** A key came down while it waited (Ctrl, Shift, Alt or ⌘ alone included). Answer true to take it, and it stops waiting; false and it waits on, say for the rest of a chord or after a key you refused. */
  onKey: (ev: React.KeyboardEvent<HTMLButtonElement>) => boolean;
  /** It began or stopped waiting, so the page can hold its own shortcuts off meanwhile. */
  onWaiting?: (waiting: boolean) => void;
  /** Puts the default back. Shown when given: give it only while the key isn't the default. */
  onReset?: () => void;
  /** The line under it: why the last key was refused, or what else is known to take the one that's set. */
  note?: React.ReactNode;
  /** bad (default): refused. wait: set, with a caution. */
  tone?: "bad" | "wait";
}

/** App patch (parts-sync.ts). A keyboard shortcut you set by pressing it: the key as it is in a Kbd, and a Button that waits for the new one with a solid 2px accent edge. Esc, Tab or a click elsewhere stops the wait and keeps the key. */
export function KeyCapture({ label, keys, onKey, onWaiting, onReset, note, tone = "bad" }: KeyCaptureProps) {
  const [waiting, setWaiting] = React.useState(false);
  const down = React.useRef(false); // a key went down while it waited: its coming up isn't a press of the button
  const noteId = React.useId();
  const wait = (on: boolean) => { if (on !== waiting) { setWaiting(on); onWaiting?.(on); } };
  const still = React.useRef(waiting);
  still.current = waiting;
  React.useEffect(() => () => { if (still.current) onWaiting?.(false); }, []); // taken away while it waited // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pc-keycap">
      <div className="pc-keycap__row">
        <Kbd>{keys}</Kbd>
        <Button small className="pc-keycap__set" aria-pressed={waiting} aria-label={waiting ? \`Press the new \${label.toLowerCase()}. Esc keeps \${keys}.\` : \`Change the \${label.toLowerCase()}, now \${keys}\`} aria-describedby={note ? noteId : undefined}
          onClick={() => wait(!waiting)} onBlur={() => wait(false)}
          onKeyDown={e => {
            if (!waiting) return;
            if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) return; // the keyboard's way out
            e.preventDefault(); e.stopPropagation();
            down.current = true;
            if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) return wait(false);
            if (onKey(e)) wait(false);
          }}
          onKeyUp={e => { if (!down.current) return; e.preventDefault(); if (!["Control", "Shift", "Alt", "Meta"].includes(e.key)) down.current = false; }}>
          {waiting ? "Press the new key…" : "Change"}
        </Button>
        {waiting ? <span className="pc-keycap__hint">Esc keeps {keys}</span> : onReset && <LinkButton icon={false} onClick={onReset}>Back to the default</LinkButton>}
      </div>
      {note && <p className="pc-keycap__note" id={noteId} data-tone={tone} role={tone === "bad" ? "alert" : "status"}>{note}</p>}
    </div>
  );
}

${rule}// PC-14 Status\n`, "the Status section, for the Talk button before it");
// Velocity (the plan's "New Parts Catalog parts"): the catalog has no parts for it yet. Until it does, these
// are added here, built from what it has (CrewMark, Stamp, Spinner, Kbd, Input, TextArea, Button, and
// dictation's TalkButton and Waveform above). Drop each as the catalog gains it:
//   - VelocityBar, the one bar: the crew member's ring, a box that is the typed ask's field and, while an ask
//     is under way, your words as heard, the Talk button, and a line that says where it stands;
//   - VelocityButton, the top bar's way into Velocity and what the bar hangs from: the mark, the word and the
//     talk key, pressed while a turn is on;
//   - ReadBack, the words about to go and where, with Send, Change (edited in place) and Cancel, and what
//     to say for each: on its own, or as the bar's lower half;
//   - ringControl, the action ring: a solid 2px ring round the control that was just used, drawn over the
//     page so nothing moves, gone after a moment.
// Nothing here talks to the server: the page (ui/src/velocity/) drives them.
tsx = swap(tsx, `${rule}// PC-14 Status\n`, `${rule}// App patch (parts-sync.ts): Velocity bar, Velocity button, Read-back and Action ring. Velocity's own parts (you say what you want, and a crew member works the page); not in the catalog yet.
${rule}export type VelocityState = "idle" | "listening" | "working" | "confirm" | "done" | "error" | "off";

export interface VelocityBarProps {
  /** Where the ask stands. idle: on, and waiting for you. listening: the microphone is open. working: from the moment you let go until the line comes back, so a slow turn never sits silent. confirm: a send or an answer waits for your yes (its ReadBack is the bar's children). done and error: the line that came back. off: Velocity is switched off. */
  state: VelocityState;
  /** The crew member's name in the pack in use. Default "Outrider". */
  name?: string;
  /** The name as a sentence says it, with "the" when it takes one: "the Outrider", "Turbo". Default "the" and the name. */
  called?: string;
  /** Their ring, in place of the CrewMark the bar draws: the pack's picture of them. */
  mark?: React.ReactNode;
  /** Your words as heard: so far while it listens, and in full after. For a typed ask, what you typed. */
  heard?: string;
  /** The one line back: what was done, or what went wrong. When off, why (default "Velocity is off."). */
  reply?: React.ReactNode;
  /** While it listens, how loud each moment was, oldest first, each 0 to 1: a Waveform's levels. */
  levels?: number[];
  /** The talk key as it's written: Ctrl+Alt+Space. */
  keys?: string;
  /** The key is pressed once to start and again to stop, not held. */
  tap?: boolean;
  /** Why the microphone can't be used here (it was refused, the page isn't secure): the Talk button shows as off, and the bar says to type. */
  noMic?: string;
  /** The Talk button was pressed: start listening, or stop. Left out, the bar has no Talk button. */
  onTalk?: () => void;
  /** A typed ask, on Enter or the Ask button. Left out, the bar has no field to type in. */
  onAsk?: (text: string) => void;
  /** What's typed, when the caller keeps it (with onText). Left out, the bar keeps it and empties the field after an ask. */
  text?: string;
  onText?: (text: string) => void;
  /** Stops a listen or a turn that's under way: a quiet button with Esc on it. The key itself is the caller's. */
  onStop?: () => void;
  /** The quiet words at the end of the line, in place of the bar's own: how this listen ends, when it wasn't the key that began it. */
  hint?: React.ReactNode;
  /** Small Buttons at the end of the line: Turn on when it's off, Try again after an error. */
  actions?: React.ReactNode;
  /** Under the line: the ReadBack, while state is confirm. */
  children?: React.ReactNode;
  className?: string;
}

const VELOCITY_SAYS: Record<Exclude<VelocityState, "idle">, [NonNullable<StampProps["tone"]>, string]> = {
  listening: ["run", "Listening"], working: ["run", "Working"], confirm: ["wait", "Needs your yes"],
  done: ["done", "Done"], error: ["fail", "Didn't work"], off: ["idle", "Off"],
};

/** App patch (parts-sync.ts). Velocity in one bar: the crew member's ring, a box that is the field you type an ask in and, while one is under way, your words as they were heard, the Talk button, and under them one line that says where it stands (listening with the level, working, needs your yes, done, didn't work, off) and what came back. It takes the keyboard only when you click into it. The box is one line and one height in every state: words arriving as you speak run off its left end. */
export function VelocityBar({ state, name = "Outrider", called = \`the \${name}\`, mark, heard, reply, levels, keys, tap, noMic, onTalk, onAsk, text, onText, onStop, hint, actions, children, className }: VelocityBarProps) {
  const [own, setOwn] = React.useState("");
  const typed = text ?? own;
  const type = (next: string) => { if (text === undefined) setOwn(next); onText?.(next); };
  const ask = () => { const said = typed.trim(); if (!said || !onAsk) return; onAsk(said); if (text === undefined) setOwn(""); };
  const under = state === "listening" || state === "working" || state === "confirm"; // an ask is under way: the box shows what was heard
  const box = React.useRef<HTMLDivElement>(null);
  // The newest words stay in sight: a long sentence runs off the box's left end, and the box never wraps or grows.
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    el.toggleAttribute("data-over", el.scrollWidth > el.clientWidth + 1);
  }, [heard, under]);
  const says = state === "idle" ? null : VELOCITY_SAYS[state];
  const quote = heard && (state === "done" || state === "error") ? <q className="pc-vbar__quote" title={heard}>{heard}</q> : null;
  const how = hint ?? (
    state === "idle" ? (noMic ? <>{noMic}{onAsk && " Type what you want instead."}</>
      : onTalk && keys ? (tap ? <>Press <Kbd>{keys}</Kbd>, say what you want, and press it again{onAsk && ", or type it"}.</> : <>Hold <Kbd>{keys}</Kbd> and say what you want{onAsk && ", or type it"}.</>)
      : onAsk ? "Type what you want, and press Enter." : null)
    : state === "listening" && keys ? (tap ? <>Press <Kbd>{keys}</Kbd> again when you're done.</> : <>Let go of <Kbd>{keys}</Kbd> when you're done.</>)
    : null);
  return (
    <section className={cx("pc-vbar", className)} data-state={state} aria-label={\`Velocity: \${name}\`}>
      <div className="pc-vbar__row">
        {mark ?? <CrewMark crew="outrider" label={name} size={24} state={state === "working" ? "working" : state === "confirm" ? "held" : state === "off" ? "off" : undefined} />}
        {under || !onAsk
          ? <div ref={box} className="pc-vbar__heard" role="group" aria-label="What was heard">{heard || <span className="pc-vbar__none">{state === "listening" ? "Say what you want…" : state === "off" ? "" : " "}</span>}</div>
          : <Input className="pc-vbar__box" aria-label={\`Type what you want \${called} to do\`} placeholder={\`Ask \${called}…\`} enterKeyHint="send" autoComplete="off" value={typed} disabled={state === "off"}
              onChange={e => type(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }} />}
        {!under && onAsk && <Button small onClick={ask} disabled={state === "off" || !typed.trim()}>Ask</Button>}
        {onStop && (state === "listening" || state === "working") && <Button variant="quiet" small kbd="Esc" onMouseDown={e => e.preventDefault()} onClick={onStop}>{state === "listening" ? "Cancel" : "Stop"}</Button>}
        {onTalk && <TalkButton aria-label={\`Talk to \${called}\`} listening={state === "listening"} busy={state === "working"} off={noMic} keys={keys} tap={tap} disabled={state === "off"}
          title={noMic ?? (state === "listening" ? "Stop listening" : \`Talk to \${called}\${keys ? (tap ? \` (or press \${keys}, talk, and press it again)\` : \` (or hold \${keys} and talk)\`) : ""}\`)}
          onMouseDown={e => e.preventDefault() /* the keyboard stays where it was */} onClick={onTalk} />}
      </div>
      <div className="pc-vbar__line">
        <span className="pc-vbar__said" role={state === "error" ? "alert" : "status"}>
          {says && <Stamp tone={says[0]}>{state === "working" && <Spinner label="" />}{says[1]}</Stamp>}
          {(state === "done" || state === "error") && reply != null && <span className="pc-vbar__reply">{reply}</span>}
          {state === "off" && <span className="pc-vbar__reply">{reply ?? "Velocity is off."}</span>}
          {quote}
        </span>
        {state === "listening" && levels && <Waveform levels={levels} />}
        {how && <span className="pc-vbar__hint">{how}</span>}
        {actions && <span className="pc-vbar__actions">{actions}</span>}
      </div>
      {children}
    </section>
  );
}

export interface VelocityButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Velocity's mark, drawn by the page in its wordmark's colour. */
  mark?: React.ReactNode;
  /** The talk key as it's written: Ctrl+Alt+Space. */
  keys?: string;
  /** A turn is on (listening, working, a line back, a read-back): pressed, with a solid 2px accent edge. */
  pressed?: boolean;
  /** The bar hangs open from it. */
  open?: boolean;
  /** The word. Default "Velocity". */
  children?: React.ReactNode;
}

/** App patch (parts-sync.ts). The top bar's way into Velocity, and what its bar hangs from: the mark, the word and the talk key, quiet as the bar's own controls. Pressed while a turn is on, with a solid 2px accent edge. On a narrow window the word goes, and the mark and the key stay; on a phone's, the key goes too (there's no key to hold), and it's a 30px square like the bar's other icons. */
export const VelocityButton = React.forwardRef<HTMLButtonElement, VelocityButtonProps>(function VelocityButton(
  { mark, keys, pressed, open, className, children = "Velocity", type = "button", ...rest }, ref) {
  return (
    <button aria-label={typeof children === "string" ? children : undefined} {...rest} ref={ref} type={type} className={cx("pc-vbtn", className)} aria-pressed={!!pressed} aria-expanded={!!open}>
      {mark}<span className="pc-vbtn__word">{children}</span>{keys && <Kbd>{keys}</Kbd>}
    </button>
  );
});

export interface ReadBackProps {
  /** send (default): a request on its way to the crew. answer: an answer to a card that waits. */
  kind?: "send" | "answer";
  /** Where the words are going, as it reads in the sentence: "the Quartermaster". For an answer, what is being answered: "the Artificer's question". */
  to: string;
  /** The words about to go. */
  words: string;
  /** The sentence over the words, in place of the part's own ("Send this to the Quartermaster:"). */
  lead?: React.ReactNode;
  /** The button that lets them go. Default Send, or Answer. */
  action?: string;
  /** Yes: the words go, as they stand or as they were changed. */
  onSend: (words: string) => void;
  onCancel: () => void;
  /** Whether the words are being changed, when the caller keeps that (a spoken "change it" opens the box): with onEditing. Left out, the part keeps it. */
  editing?: boolean;
  onEditing?: (editing: boolean) => void;
  /** The words are on their way: the buttons wait. */
  busy?: boolean;
  /** What to say for each answer, shown beside the buttons. false: this one can't be answered by voice, and nothing is shown. */
  say?: false | { send?: string; change?: string; cancel?: string };
  /** Why the last try didn't go. */
  error?: React.ReactNode;
  /** The words can't be changed (an approve or a deny): no Change button. */
  fixed?: boolean;
}

/** App patch (parts-sync.ts). The words about to go and where they're going, read back before a send or an answer: Send, Change (the words become a box you edit in place; Enter sends, Esc goes back) and Cancel, with what to say for each. It doesn't take the keyboard as it appears, so a spoken yes and a click both answer it. On its own it's drawn as an ask card is; inside a VelocityBar it's the bar's lower half. */
export function ReadBack({ kind = "send", to, words, lead, action, onSend, onCancel, editing, onEditing, busy, say, error, fixed }: ReadBackProps) {
  const [own, setOwn] = React.useState(false);
  const changing = !fixed && (editing ?? own);
  const [draft, setDraft] = React.useState(words);
  const root = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const change = (on: boolean) => { if (on) setDraft(words); if (editing === undefined) setOwn(on); onEditing?.(on); };
  // Opened, by a click or a spoken "change it": the box takes the keyboard, with the cursor after the last word.
  React.useEffect(() => {
    if (!changing) return;
    setDraft(words);
    const el = root.current?.querySelector<HTMLTextAreaElement>("textarea");
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, [changing]); // eslint-disable-line react-hooks/exhaustive-deps
  const back = () => { const had = root.current?.contains(document.activeElement); change(false); if (had) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".pc-readback__change")?.focus()); };
  const go = () => { const out = (changing ? draft : words).trim(); if (out && !busy) onSend(out); };
  const does = action ?? (kind === "answer" ? "Answer" : "Send");
  const s = say === false ? null : { send: "yes", change: "change it", cancel: "cancel", ...say };
  return (
    <div ref={root} className="pc-readback" data-kind={kind} role="group" aria-labelledby={id + "-lead"} aria-describedby={changing ? undefined : id + "-words"}>
      <div className="pc-readback__lead" id={id + "-lead"}>{lead ?? (kind === "answer" ? \`Answer \${to} with:\` : \`Send this to \${to}:\`)}</div>
      {changing
        ? <TextArea className="pc-readback__edit" aria-labelledby={id + "-lead"} rows={2} value={draft} disabled={busy} onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); }
              else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back(); }
            }} />
        : <blockquote className="pc-readback__words" id={id + "-words"}>{words}</blockquote>}
      {error && <div className="pc-readback__problem" role="alert">{error}</div>}
      <div className="pc-readback__row">
        <Button variant="primary" small onClick={go} disabled={busy || !(changing ? draft : words).trim()} aria-busy={busy || undefined}>{busy ? <><Spinner label="" />{does}</> : does}</Button>
        {changing
          ? <Button small onClick={back} disabled={busy}>Back</Button>
          : !fixed && <Button small className="pc-readback__change" onClick={() => change(true)} disabled={busy}>Change</Button>}
        <Button variant="quiet" small onClick={onCancel} disabled={busy}>Cancel</Button>
        {changing ? <span className="pc-readback__say">Enter sends. Esc goes back.</span>
          : s && <span className="pc-readback__say">Or say <b>{s.send}</b>{fixed ? " or " : <>, <b>{s.change}</b> or </>}<b>{s.cancel}</b>.</span>}
      </div>
    </div>
  );
}

export interface RingOptions {
  /** How long it stays, in ms. Default 900. */
  ms?: number;
  /** Whose hand it was: the ring is their colour. Default "outrider", Velocity's own. */
  crew?: Crew;
}

let ringOff: (() => void) | null = null;

/** App patch (parts-sync.ts). The action ring: a solid 2px ring drawn round a control on the page for a moment, to show what was just used. Give it the element, or a selector for it. The ring is drawn over the page (fixed, taking no clicks), so nothing in the layout moves; it follows its control if the page scrolls, and goes after \`ms\`. One at a time: a new ring takes the last one's place. With reduced motion it appears and goes with no fade. It answers a function that clears it early. For the eye only: say what was done in words as well. */
export function ringControl(target: Element | string | null | undefined, { ms = 900, crew = "outrider" }: RingOptions = {}): () => void {
  ringOff?.();
  if (typeof document === "undefined") return () => {};
  let el: Element | null | undefined;
  try { el = typeof target === "string" ? document.querySelector(target) : target; } catch { el = null; }
  if (!el || !el.isConnected) return () => {};
  const first = el.getBoundingClientRect();
  if (!first.width && !first.height) return () => {}; // not on show
  const GAP = 3;
  const ring = document.createElement("div");
  ring.className = "pc-ring";
  ring.setAttribute("aria-hidden", "true");
  ring.style.setProperty("--c", \`var(--c-\${crew})\`);
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) ring.dataset.still = "";
  else ring.style.animationDelay = \`0ms, \${Math.max(0, ms - 160)}ms\`; // in at once, and out over its last 160ms
  const round = getComputedStyle(el).borderTopLeftRadius;
  ring.style.borderRadius = round.endsWith("%") ? round : (parseFloat(round) || 0) + GAP + "px";
  const place = () => {
    const r = el.getBoundingClientRect();
    ring.style.left = r.left - GAP + "px"; ring.style.top = r.top - GAP + "px";
    ring.style.width = r.width + GAP * 2 + "px"; ring.style.height = r.height + GAP * 2 + "px";
  };
  place();
  document.body.appendChild(ring);
  let frame = 0;
  const follow = () => { if (!el.isConnected) return off(); place(); frame = requestAnimationFrame(follow); };
  frame = requestAnimationFrame(follow);
  const timer = setTimeout(() => off(), ms);
  function off() {
    clearTimeout(timer); cancelAnimationFrame(frame); ring.remove();
    if (ringOff === off) ringOff = null;
  }
  ringOff = off;
  return off;
}

${rule}// PC-14 Status\n`, "the Status section, for Velocity's parts before it");
// Files, diffs and the terminal (components/Files.tsx, Changes.tsx, FilesView.tsx, FileViewer.tsx, FileEditor.tsx,
// DiffTable.tsx, Terminal.tsx). The parts are the frame and the controls; the app keeps what each one does.
// Tree: a row's tooltip and class (what kind of file it is, git's mark, a secret that's listed but not opened),
// one that can't be opened, and something under a row (where a worktree's branch stands), whose keys stay its own.
tsx = swap(tsx, "  /** Quiet sans words at the right: a count, a size, a status. */\n  meta?: React.ReactNode;\n  children?: TreeNode[];\n}",
  "  /** Quiet sans words at the right: a count, a size, a status. */\n  meta?: React.ReactNode;\n  children?: TreeNode[];\n  /** App patch (parts-sync.ts). The row's tooltip. */\n  title?: string;\n  /** App patch (parts-sync.ts). A class for the row. */\n  className?: string;\n  /** App patch (parts-sync.ts). Listed, but it can't be opened. */\n  disabled?: boolean;\n  /** App patch (parts-sync.ts). Drawn under the row, above what's inside it. Its keys are its own. */\n  under?: React.ReactNode;\n}", "TreeNode");
tsx = swap(tsx, "aria-expanded={has ? isOpen : undefined} aria-selected={n.id === selected}\n", "aria-expanded={has ? isOpen : undefined} aria-selected={n.id === selected} aria-disabled={n.disabled || undefined}\n", "Tree's items");
tsx = swap(tsx, '<span className="pc-tree__row" style={{ paddingLeft: 4 + (level - 1) * 16 }}', '<span className={cx("pc-tree__row", n.className)} title={n.title} style={{ paddingLeft: 4 + (level - 1) * 16 }}', "Tree's rows");
tsx = swap(tsx, '          {n.meta !== undefined && <span className="pc-meta">{n.meta}</span>}\n        </span>\n',
  '          {n.meta !== undefined && <span className="pc-meta">{n.meta}</span>}\n        </span>\n        {n.under !== undefined && <div className="pc-tree__under" onKeyDown={e => e.stopPropagation()}>{n.under}</div>}\n', "what's under a Tree's row");
// ChangedFiles: a list of changes whose counts aren't known (the Files drawer's, which reads no diffs), a row's
// own words (the folder dimmed before the name), name and tooltip, a deleted file that can't be opened, and a
// control on either side of a row (a box to tick for a commit, the @ that mentions it).
tsx = swap(tsx, '  state?: "added" | "removed" | "changed";\n  add: number;\n  del: number;\n}',
  '  state?: "added" | "removed" | "changed";\n  /** App patch (parts-sync.ts): optional. Without both, no counts. */\n  add?: number;\n  del?: number;\n  /** App patch (parts-sync.ts). Drawn in place of the path. */\n  name?: React.ReactNode;\n  /** App patch (parts-sync.ts). The row\'s name for screen readers, and its tooltip. */\n  label?: string;\n  title?: string;\n  /** App patch (parts-sync.ts). Listed, but there\'s nothing to open. */\n  disabled?: boolean;\n  /** App patch (parts-sync.ts). A control before the row and after it. */\n  before?: React.ReactNode;\n  after?: React.ReactNode;\n}', "ChangedFile");
tsx = swap(tsx, `        <li key={f.path}>
          <button type="button" className="pc-files__row" aria-current={f.path === current || undefined} onClick={() => onOpen?.(f.path)}>
            <span className="pc-files__letter" data-state={f.state ?? "changed"} title={f.state ?? "changed"}>{letter[f.state ?? "changed"]}</span>
            <span className="pc-files__path">{f.path}</span>
            <DiffCounts add={f.add} del={f.del} />
          </button>
        </li>`, `        <li key={f.path} className={f.before !== undefined || f.after !== undefined ? "pc-files__item" : undefined}>
          {f.before}
          <button type="button" className="pc-files__row" aria-current={f.path === current || undefined} aria-disabled={f.disabled || undefined} aria-label={f.label} title={f.title} onClick={() => onOpen?.(f.path)}>
            <span className="pc-files__letter" data-state={f.state ?? "changed"} title={f.state ?? "changed"}>{letter[f.state ?? "changed"]}</span>
            <span className={cx("pc-files__path", f.name !== undefined && "pc-files__path--own")}>{f.name ?? f.path}</span>
            {f.add !== undefined && f.del !== undefined && <DiffCounts add={f.add} del={f.del} />}
          </button>
          {f.after}
        </li>`, "ChangedFiles' rows");
// Diff: the table's name, and words in place of the lines when there are none to show (a deleted file, one
// still loading); no counts then.
tsx = swap(tsx, '  /** Buttons at the right of the head. */\n  actions?: React.ReactNode;\n}',
  '  /** Buttons at the right of the head. */\n  actions?: React.ReactNode;\n  /** App patch (parts-sync.ts). The table\'s name for screen readers. */\n  label?: string;\n  /** App patch (parts-sync.ts). Shown under the head in place of the lines: why there are none. */\n  children?: React.ReactNode;\n}', "Diff's props");
tsx = swap(tsx, 'export function Diff({ path, lines, view = "unified", actions }: DiffProps) {', 'export function Diff({ path, lines, view = "unified", actions, label, children }: DiffProps) {', "Diff's signature");
tsx = swap(tsx, '<span className="pc-diff__path">{path}</span><DiffCounts add={add} del={del} />{actions}</header>\n      <div className="pc-diff__scroll">\n        <table className={cx("pc-diff__table", view === "split" && "pc-diff__table--split")}>',
  '<span className="pc-diff__path">{path}</span>{lines.length > 0 && <DiffCounts add={add} del={del} />}{actions}</header>\n      {children !== undefined ? <div className="pc-diff__none">{children}</div> : <div className="pc-diff__scroll">\n        <table className={cx("pc-diff__table", view === "split" && "pc-diff__table--split")} aria-label={label}>', "Diff's table");
tsx = swap(tsx, "            ) : <tr key={i}>{cell(r.left, \"old\")}{cell(r.right, \"new\")}</tr>)}\n          </tbody>\n        </table>\n      </div>\n    </section>",
  "            ) : <tr key={i}>{cell(r.left, \"old\")}{cell(r.right, \"new\")}</tr>)}\n          </tbody>\n        </table>\n      </div>}\n    </section>", "Diff's end");
// CodeEditor: the file viewer's head is the editor's, its text coloured by language under the box's clear
// letters (and then the editor grows to its text, and the page around it scrolls), the app's own Tab and Enter
// (which indent by the file's own step, and which undo takes back), and the line an answer pointed at, marked.
// Read only, Escape is the page's: there's no Tab to let go of.
tsx = swap(tsx, "  /** Lines tall at the least. Default 10. */\n  rows?: number;\n}",
  "  /** Lines tall at the least. Default 10. */\n  rows?: number;\n  /** App patch (parts-sync.ts). No head: the page around it says the file. */\n  bare?: boolean;\n  /** App patch (parts-sync.ts). The text coloured as code (HTML), drawn under the box's clear letters. The editor then grows to its text, and the page around it scrolls. null: grows, letters plain. */\n  colour?: string | null;\n  /** App patch (parts-sync.ts). The caller's own Tab and Enter, in place of the part's. */\n  keys?: (ev: React.KeyboardEvent<HTMLTextAreaElement>) => void;\n  /** App patch (parts-sync.ts). A line to mark (from 1), brought into view. */\n  mark?: number;\n}", "CodeEditor's props");
tsx = swap(tsx, 'export function CodeEditor({ value, onChange, filename, language, dirty, readOnly, onSave, label = "Code", tabSize = 2, rows = 10 }: CodeEditorProps) {',
  'export function CodeEditor({ value, onChange, filename, language, dirty, readOnly, onSave, label = "Code", tabSize = 2, rows = 10, bare, colour, keys, mark }: CodeEditorProps) {\n  const marked = React.useRef<HTMLDivElement>(null);\n  React.useEffect(() => { if (mark) marked.current?.scrollIntoView?.({ block: "center" }); }, [mark]);', "CodeEditor's signature");
tsx = swap(tsx, 'if (ev.key === "Escape") { if (!free.current && !ev.defaultPrevented) {', 'if (ev.key === "Escape") { if (!readOnly && !free.current && !ev.defaultPrevented) {', "CodeEditor's Escape");
tsx = swap(tsx, "    if (readOnly) return;\n    if (ev.key === \"Tab\" && !free.current) {", "    if (readOnly) return;\n    if (keys) { if (!(ev.key === \"Tab\" && free.current)) keys(ev); return; }\n    if (ev.key === \"Tab\" && !free.current) {", "CodeEditor's keys");
tsx = swap(tsx, '    <section className="pc-editor" aria-label={label}>\n      <header className="pc-editor__head">', '    <section className={cx("pc-editor", colour !== undefined && "pc-editor--grow")} aria-label={label}>\n      {!bare && <header className="pc-editor__head">', "CodeEditor's head");
tsx = swap(tsx, '        <span className="pc-meta pc-editor__pos">Ln {caret.ln}, Col {caret.col}</span>\n      </header>\n      <div className="pc-editor__body" style={{ minHeight: rows * 20 + 16 }}>',
  '        <span className="pc-meta pc-editor__pos">Ln {caret.ln}, Col {caret.col}</span>\n      </header>}\n      <div className="pc-editor__body" style={{ minHeight: rows * 20 + 16 }}>\n        {mark ? <div ref={marked} className="pc-editor__mark" style={{ top: 10 + (mark - 1) * 20 }} aria-hidden="true" /> : null}', "CodeEditor's body");
{
  const box = tsx.match(/\n        (<textarea ref=\{ta\} className="pc-editor__text"[^]*?\/>)\n      <\/div>\n    <\/section>/)?.[1];
  if (!box) throw new Error("Can't find CodeEditor's textarea: check its app patch.");
  tsx = swap(tsx, box, `{colour === undefined ? ${box} : (
          <div className={cx("pc-editor__pane", colour === null && "pc-editor__pane--plain")}>
            {colour !== null ? <pre className="pc-editor__colour" aria-hidden="true" dangerouslySetInnerHTML={{ __html: colour }} /> : <pre className="pc-editor__colour" aria-hidden="true">{value}</pre>}
            ${box}
          </div>
        )}`, "CodeEditor's textarea");
}
// Sheet: Close's name and tooltip (the file viewer's "Close the file", "Close (Esc)").
tsx = swap(tsx, "  /** Fade the page and hold focus inside, like a Dialog. Default false: the page stays usable beside it. */\n  modal?: boolean;\n",
  "  /** Fade the page and hold focus inside, like a Dialog. Default false: the page stays usable beside it. */\n  modal?: boolean;\n  /** App patch (parts-sync.ts). Close's name and its tooltip. */\n  closeLabel?: string;\n  closeTitle?: string;\n", "Sheet's props");
tsx = swap(tsx, 'export function Sheet({ title, no, meta, onClose, side = "right", width = 480, actions, tabs, foot, modal, children }: SheetProps) {',
  'export function Sheet({ title, no, meta, onClose, side = "right", width = 480, actions, tabs, foot, modal, closeLabel, closeTitle, children }: SheetProps) {', "Sheet's signature");
tsx = swap(tsx, '          {actions}\n          <Button variant="quiet" icon="x" aria-label="Close" onClick={onClose} />\n        </header>\n        {tabs}\n        <div className="pc-sheet__body">',
  '          {actions}\n          <Button variant="quiet" icon="x" aria-label={closeLabel ?? "Close"} title={closeTitle} onClick={onClose} />\n        </header>\n        {tabs}\n        <div className="pc-sheet__body">', "Sheet's Close");
// Sheet: a width in CSS's own words as well as px (the feed's side panel is min(380px, 42%)).
tsx = swap(tsx, "  /** Width in px. Default 480. */\n  width?: number;\n  /** Buttons in the head, before Close. */",
  "  /** Width in px. Default 480. App patch (parts-sync.ts): or a CSS width. */\n  width?: number | string;\n  /** Buttons in the head, before Close. */", "Sheet's width");
// Terminal: the app's xterm in place of the lines, each tab's tooltip, icon and buttons beside it (lock, close),
// more in the head after the tabs (the crew's processes, quick actions), New's name, the app's own button in
// place of Close (it hides the panel, and the shells go on), and no tab picked.
tsx = swap(tsx, "export interface TerminalProps {\n  /** Shell names, one tab each. */\n  tabs?: string[];",
  "/** App patch (parts-sync.ts). A tab with more than its name. */\nexport interface TerminalTab {\n  label: React.ReactNode;\n  title?: string;\n  /** Default terminal. */\n  icon?: IconName;\n  /** Buttons after it: lock, close. */\n  tools?: React.ReactNode;\n}\n\nexport interface TerminalProps {\n  /** Shell names, one tab each. App patch (parts-sync.ts): or a TerminalTab. */\n  tabs?: Array<string | TerminalTab>;", "Terminal's tabs");
tsx = swap(tsx, "  /** Mono path at the right of the head. */\n  cwd?: string;\n  lines: TerminalLine[];\n}",
  "  /** Mono path at the right of the head. */\n  cwd?: string;\n  /** App patch (parts-sync.ts): optional with children. */\n  lines?: TerminalLine[];\n  /** App patch (parts-sync.ts). In the head after the tabs. */\n  tools?: React.ReactNode;\n  /** App patch (parts-sync.ts). The + button's name. Default New shell. */\n  newLabel?: string;\n  /** App patch (parts-sync.ts). In place of Close. */\n  close?: React.ReactNode;\n  /** App patch (parts-sync.ts). The shell itself (xterm), in place of the lines. */\n  children?: React.ReactNode;\n}", "Terminal's props");
tsx = swap(tsx, 'export function Terminal({ tabs = ["zsh"], tab = 0, onTab, onNew, onClose, cwd, lines }: TerminalProps) {',
  'export function Terminal({ tabs = ["zsh"], tab = 0, onTab, onNew, onClose, cwd, lines = [], tools, newLabel = "New shell", close, children }: TerminalProps) {', "Terminal's signature");
tsx = swap(tsx, `          {tabs.map((t, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === tab} className="pc-term__tab" onClick={() => onTab?.(i)}>
              <Icon name="terminal" />{t}
            </button>
          ))}
          {onNew && <Button variant="quiet" small icon="plus" aria-label="New shell" onClick={onNew} />}
        </div>
        {cwd && <span className="pc-meta pc-term__cwd">{cwd}</span>}
        {onClose && <Button variant="quiet" small icon="x" aria-label="Close the terminal" onClick={onClose} />}
      </header>
      <pre className="pc-term__body" role="log">
        {lines.map((l, i) => <div key={i} className="pc-term__line" data-kind={l.kind ?? "out"}>{l.kind === "in" && <span className="pc-term__prompt">$ </span>}{l.text}</div>)}
      </pre>`, `          {tabs.map((t, i) => {
            const own = typeof t === "string" ? { label: t } : t;
            const button = (
              <button key={i} type="button" role="tab" aria-selected={i === tab} className="pc-term__tab" title={own.title} onClick={() => onTab?.(i)}>
                <Icon name={own.icon ?? "terminal"} />{own.label}
              </button>
            );
            return own.tools === undefined ? button : <span key={i} className="pc-term__tabwrap" data-on={i === tab || undefined}>{button}{own.tools}</span>;
          })}
          {onNew && <Button variant="quiet" small icon="plus" aria-label={newLabel} title={newLabel} onClick={onNew} />}
        </div>
        {tools}
        {cwd && <span className="pc-meta pc-term__cwd">{cwd}</span>}
        {close ?? (onClose && <Button variant="quiet" small icon="x" aria-label="Close the terminal" onClick={onClose} />)}
      </header>
      {children !== undefined ? <div className="pc-term__screen">{children}</div> : <pre className="pc-term__body" role="log">
        {lines.map((l, i) => <div key={i} className="pc-term__line" data-kind={l.kind ?? "out"}>{l.kind === "in" && <span className="pc-term__prompt">$ </span>}{l.text}</div>)}
      </pre>}`, "Terminal's head and body");
// ScribeNote (PC-107, under the commit and pull request boxes): packs rename the Scribe, and draw them their own way.
tsx = swap(tsx, "  /** For failed: why. */\n  why?: React.ReactNode;\n}",
  "  /** For failed: why. */\n  why?: React.ReactNode;\n  /** App patch (parts-sync.ts). What the pack calls the Scribe: \"Comms Officer\". */\n  who?: string;\n  /** App patch (parts-sync.ts). The Scribe's drawing as the pack draws it, in place of the catalog's. */\n  mark?: React.ReactNode;\n}", "ScribeNote's props");
tsx = swap(tsx, `export function ScribeNote({ state, onUse, why }: ScribeNoteProps) {
  const words = state === "writing" ? "The Scribe is writing this from the diff and your skills. It changes when it's done, unless you've edited it."
    : state === "waiting" ? "The Scribe is waiting its turn to write this. It changes when it's done, unless you've edited it."
    : state === "used" ? "Written by the Scribe from the diff. Read it over."
    : state === "ready" ? "The Scribe's draft is ready. You've edited this one, so it wasn't swapped in."
    : <>{why ?? "The Scribe couldn't write this just now."} The first draft stands.</>;`,
  `export function ScribeNote({ state, onUse, why, who = "Scribe", mark }: ScribeNoteProps) {
  const words = state === "writing" ? \`The \${who} is writing this from the diff and your skills. It changes when it's done, unless you've edited it.\`
    : state === "waiting" ? \`The \${who} is waiting its turn to write this. It changes when it's done, unless you've edited it.\`
    : state === "used" ? \`Written by the \${who} from the diff. Read it over.\`
    : state === "ready" ? \`The \${who}'s draft is ready. You've edited this one, so it wasn't swapped in.\`
    : <>{why ?? \`The \${who} couldn't write this just now.\`} The first draft stands.</>;`, "ScribeNote's words");
tsx = swap(tsx, `      <Avatar crew="scribe" size={22} />
      <span>{words}{state === "ready" && onUse && <> <LinkButton inherit icon={false} onClick={onUse}>Use the Scribe's draft</LinkButton></>}</span>`,
  `      <Avatar crew="scribe" size={22} mark={mark} />
      <span>{words}{state === "ready" && onUse && <> <LinkButton inherit icon={false} onClick={onUse}>{\`Use the \${who}'s draft\`}</LinkButton></>}</span>`, "ScribeNote's mark and Use");
// Provider tiles: a tile's pill in a tone of its own. Settings → Folders shows each linked folder as a
// tile, and a folder that was left behind (live) or couldn't be caught up (bad) isn't "ok or not".
tsx = swap(tsx, "  /** Connected or signed in: the pill turns good. */\n  ok?: boolean;\n  /** This one runs the crew: a 2px text-coloured edge. */",
  "  /** Connected or signed in: the pill turns good. */\n  ok?: boolean;\n  /** App patch (parts-sync.ts). The pill's tone when ok's good or plain doesn't say it: live for one to look at, bad for one that failed. */\n  tone?: PillProps[\"tone\"];\n  /** This one runs the crew: a 2px text-coloured edge. */", "a provider tile's ok prop");
tsx = swap(tsx, "            <Pill tone={t.ok ? \"done\" : \"plain\"}>{t.status}</Pill>", "            <Pill tone={t.tone ?? (t.ok ? \"done\" : \"plain\")}>{t.status}</Pill>", "a provider tile's pill");
// And the card in its panel, so the two pills agree: Settings → Connectors' cards say a server's error or
// a sign-in that's needed in the tone their tiles do.
tsx = swap(tsx, "  status?: React.ReactNode;\n  ok?: boolean;\n  /** What happens to the work sent there, in one muted line. */",
  "  status?: React.ReactNode;\n  ok?: boolean;\n  /** App patch (parts-sync.ts). The pill's tone when ok's good or plain doesn't say it, as on its tile. */\n  tone?: PillProps[\"tone\"];\n  /** What happens to the work sent there, in one muted line. */", "a provider card's ok prop");
tsx = swap(tsx, "export function ProviderCard({ name, status, ok, note, children }: ProviderCardProps) {", "export function ProviderCard({ name, status, ok, tone, note, children }: ProviderCardProps) {", "a provider card's props");
tsx = swap(tsx, "<h4>{name}</h4>{status && <Pill tone={ok ? \"done\" : \"plain\"}>{status}</Pill>}", "<h4>{name}</h4>{status && <Pill tone={tone ?? (ok ? \"done\" : \"plain\")}>{status}</Pill>}", "a provider card's pill");

writeFileSync(partsAt, tsx);

// The stylesheet.
let css = readFileSync(join(from, "components/bundle.css"), "utf8");
// The catalog's own page (its body rule) goes, and the two values it sets on :root are in tokens.css.
css = swap(css, css.match(/^:root\[data-pc-catalog\] body \{[^\n]*\}\n/m)?.[0] ?? "the body rule", "", "the catalog's body rule");
const onRoot = css.match(/^:root \{([^}\n]*)\}[^\n]*\n/m);
if (onRoot) {
  const tokens = readFileSync(join(root, "ui/src/styles/tokens.css"), "utf8");
  for (const [, name, value] of onRoot[1].matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g))
    if (!tokens.includes(`${name}: ${value.trim()};`)) throw new Error(`The catalog sets ${name}: ${value.trim()} on :root: put it in ui/src/styles/tokens.css.`);
  css = css.replace(onRoot[0], "");
}
css = cut(css, "/* PC-49 Theme packs: palettes", "/* end PC-49 palettes */", "the palettes (PC-49)").replace("/* end PC-49 palettes */\n", "");
css = swap(css, "/* The Parts Catalog parts. Every value comes from a token in tokens.css, so palettes and theme packs carry through. */",
  `/* The Parts Catalog's parts (parts/parts.tsx), written by scripts/parts-sync.ts from the catalog's
   components/bundle.css, less its body rule and its copy of the palettes (palettes.css has them). Every value
   comes from a token in tokens.css, so palettes and theme packs carry through. Only pc-* classes live here. */`, "the stylesheet's opening comment");
// NavItem's row with buttons after it, and a group's own list under it (see the NavItem patch above).
// MenuItem's trailing tick (a switch with an icon) sits at the row's end.
if (!css.includes(".pc-tick--end")) css = swap(css, '.pc-menu__item[aria-checked="false"] .pc-tick { visibility: hidden; }\n',
  '.pc-menu__item[aria-checked="false"] .pc-tick { visibility: hidden; }\n.pc-menu__item > .pc-tick--end { margin-left: auto; } /* App patch (parts-sync.ts) */\n', "MenuItem's trailing tick");
if (!css.includes(".pc-nav__row")) css = swap(css, ".pc-nav__name {", ".pc-nav__row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }\n.pc-nav__row > .pc-nav__item { flex: 1; min-width: 0; }\n.pc-nav__row > .pc-nav { flex-basis: 100%; padding-left: var(--space-4); }\n.pc-nav__name {", "NavItem's row");
// The Composer's and AttachmentChip's app patches (above): the tools after +, the + turning to × while its
// menu is open, files held over the box, and a chip's picture and link.
if (!css.includes(".pc-composer__tools")) css = swap(css, ".pc-composer__chips {", `.pc-composer__tools { flex: 0 1 auto; min-width: 0; margin-right: auto; display: flex; align-items: center; gap: 4px 6px; }
.pc-composer__foot > .pc-btn--icon .pc-icon { transition: transform .15s; }
.pc-composer__foot > .pc-btn--icon[aria-expanded="true"] { color: var(--text); background: var(--surface-2); }
.pc-composer__foot > .pc-btn--icon[aria-expanded="true"] .pc-icon { transform: rotate(45deg); }
.pc-composer--drop, .pc-composer--drop:focus-within { outline: var(--stroke-mark) dashed var(--accent); outline-offset: 3px; background: var(--accent-soft); }
.pc-chip__thumb { flex: none; align-self: stretch; width: 30px; object-fit: cover; }
.pc-chip:has(> .pc-chip__thumb--big) { height: auto; }
.pc-chip__thumb--big { width: 64px; height: 64px; }
a.pc-chip__name { color: var(--accent); }
@media (prefers-reduced-motion: reduce) { .pc-composer__foot > .pc-btn--icon .pc-icon { transition: none; } }
.pc-composer__chips {`, "the composer's chips");
// App patch (parts-sync.ts): the seventh crew member's colour (see the Crew type's patch above): wherever a
// part gives the Wizard theirs by data-crew, the Outrider gets --c-outrider the same way.
if (!css.includes('[data-crew="outrider"]')) {
  const lines = css.split("\n");
  if (!lines.some((l) => l.includes('[data-crew="wizard"]'))) throw new Error("Can't find the crew's colour rules in the catalog: have they changed? (Check by hand and update this script.)");
  css = lines.flatMap((l) => (l.includes('[data-crew="wizard"]') ? [l, `${l.replaceAll("wizard", "outrider")} /* App patch (parts-sync.ts) */`] : [l])).join("\n");
}
// App patch (parts-sync.ts): and the Surveyor's, the same way (see their patch to the Crew type above).
if (!css.includes('[data-crew="surveyor"]')) {
  css = css.split("\n").flatMap((l) => (l.includes('[data-crew="wizard"]') ? [l, `${l.replaceAll("wizard", "surveyor")} /* App patch (parts-sync.ts) */`] : [l])).join("\n");
}
// Dictation (TalkButton, Waveform and the Composer's listening line: see their patch above). The pressed
// button's edge is a solid 2px ring all round, drawn inside it so nothing moves.
if (!css.includes(".pc-talk")) css = swap(css, ".pc-composer__chips {", `.pc-btn--quiet.pc-btn--icon.pc-talk[aria-pressed="true"], .pc-btn--quiet.pc-btn--icon.pc-talk[aria-pressed="true"]:hover { color: var(--accent-deep); background: var(--accent-soft); box-shadow: inset 0 0 0 var(--stroke-mark) var(--accent); } /* App patch (parts-sync.ts) */
.pc-btn--quiet.pc-btn--icon.pc-talk[aria-disabled="true"], .pc-btn--quiet.pc-btn--icon.pc-talk[aria-disabled="true"]:hover { opacity: var(--pc-disabled); cursor: default; color: var(--muted); background: none; }
.pc-btn--quiet.pc-btn--icon.pc-talk[aria-busy="true"] { cursor: progress; }
.pc-composer__listening { display: contents; font: 12px/1.5 var(--font-sans); font-variant-numeric: tabular-nums; color: var(--muted); }
.pc-composer__listening > * { flex: none; }
.pc-composer__listening > .pc-wave { flex: 1 1 0; width: 0; margin: 0 6px 0 10px; }
.pc-composer__listening + .pc-composer__meter { margin-left: 0; }
.pc-wave { min-width: 0; height: 22px; display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px; overflow: hidden; -webkit-mask-image: linear-gradient(to right, transparent, #000 28px); mask-image: linear-gradient(to right, transparent, #000 28px); }
.pc-wave > i { flex: none; width: 8px; height: calc(2px + var(--v, 0) * var(--v, 0) * (100% - 2px)); border-radius: 4px; background: var(--border-strong); }
.pc-wave > i[data-on] { background: var(--accent); }
.pc-wave[data-still] > i[data-on] { background: var(--muted); }
.pc-keycap { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.pc-keycap__row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.pc-keycap__row > .pc-kbd { font-size: 13px; line-height: 22px; padding: 0 8px; color: var(--text); }
.pc-btn.pc-keycap__set[aria-pressed="true"], .pc-btn.pc-keycap__set[aria-pressed="true"]:hover { color: var(--accent-deep); background: var(--accent-soft); border-color: var(--accent); box-shadow: inset 0 0 0 var(--stroke-hair) var(--accent); }
.pc-keycap__hint { font: 12px/1.5 var(--font-sans); color: var(--muted); }
.pc-keycap__note { margin: 0; font: 13px/1.45 var(--font-sans); color: var(--bad); }
.pc-keycap__note[data-tone="wait"] { color: var(--muted); }
.pc-composer__chips {`, "the composer's chips, for dictation");
// Velocity's parts (VelocityBar, VelocityButton, ReadBack and the action ring: see their patch above). A bar that listens or
// waits for your yes has a solid 2px accent edge all round, the second pixel drawn inside it so nothing moves.
if (!css.includes(".pc-vbar")) css = swap(css, ".pc-composer__chips {", `.pc-vbar { display: flex; flex-direction: column; gap: 6px; min-width: 0; box-sizing: border-box; padding: 8px 10px; border: var(--stroke-hair) solid var(--border-strong); border-radius: var(--radius-lg); background: var(--surface); color: var(--text); font: var(--text-row); box-shadow: var(--shadow-lg); } /* App patch (parts-sync.ts) */
.pc-vbar[data-state="listening"], .pc-vbar[data-state="confirm"] { border-color: var(--accent); box-shadow: inset 0 0 0 var(--stroke-hair) var(--accent), var(--shadow-lg); }
.pc-vbar[data-state="confirm"] { background: var(--accent-soft); }
.pc-vbar[data-state="off"] { background: var(--surface-2); border-color: var(--border); box-shadow: none; }
.pc-vbar__row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pc-vbar__row > .pc-avatar { flex: none; }
.pc-vbar__row > .pc-btn { flex: none; }
.pc-vbar__box, .pc-vbar__heard { flex: 1 1 0; width: 0; min-width: 0; height: 34px; box-sizing: border-box; }
.pc-vbar__heard { padding: 7px 10px; border: var(--stroke-hair) solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); font: 14px/18px var(--font-sans); color: var(--text); white-space: pre; overflow: hidden; }
.pc-vbar__heard[data-over] { -webkit-mask-image: linear-gradient(to right, transparent, #000 28px); mask-image: linear-gradient(to right, transparent, #000 28px); }
.pc-vbar[data-state="confirm"] .pc-vbar__heard { background: var(--surface); }
.pc-vbar__none { color: var(--faint); }
.pc-vbar__box:disabled { opacity: var(--pc-disabled); cursor: default; }
.pc-vbar__line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-height: 22px; padding-left: 30px; font: var(--text-secondary); color: var(--muted); }
.pc-vbar__said { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; min-width: 0; }
.pc-vbar__said:empty { display: none; }
.pc-vbar__said .pc-spin { align-self: center; }
.pc-vbar__reply { min-width: 0; color: var(--text); overflow-wrap: anywhere; }
.pc-vbar:is([data-state="done"], [data-state="error"], [data-state="off"]) .pc-vbar__said { flex: 1 1 0; display: flex; }
.pc-vbar__quote { flex: 1 1 0; width: 0; min-width: 8ch; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pc-vbar__line > .pc-wave { flex: 1 1 60px; width: 0; }
.pc-vbar__hint { min-width: 0; }
.pc-vbar__line > .pc-wave + .pc-vbar__hint { flex: none; }
.pc-vbar__actions { display: inline-flex; gap: 6px; margin-left: auto; }
.pc-vbar > .pc-readback { padding: 8px 0 2px 30px; border: 0; border-top: var(--stroke-hair) solid var(--border-strong); border-radius: 0; background: none; box-shadow: none; }
@media (max-width: 640px) { .pc-vbar__line, .pc-vbar > .pc-readback { padding-left: 0; } .pc-vbar__line > .pc-wave + .pc-vbar__hint { flex: 1 0 100%; } .pc-vbar__row > .pc-btn > .pc-kbd { display: none; } }
.pc-readback { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 12px 14px; border: var(--stroke-mark) solid var(--accent); border-radius: var(--radius-xs); background: var(--accent-soft); color: var(--text); font: var(--text-row); box-shadow: var(--shadow-lg); }
.pc-readback__lead { font-weight: 600; }
.pc-readback__words { margin: 0; max-height: 8.8em; overflow-y: auto; padding: 8px 10px; border: var(--stroke-hair) solid var(--border); border-radius: var(--radius-xs); background: var(--surface); font: var(--text-read); white-space: pre-wrap; overflow-wrap: anywhere; }
.pc-readback__edit { display: block; width: 100%; min-height: 58px; box-sizing: border-box; resize: vertical; font: var(--text-read); }
.pc-readback__problem { font: var(--text-secondary); color: var(--text); }
.pc-readback__problem::before { content: "✕ "; color: var(--bad); font-weight: 700; }
.pc-readback__row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; }
.pc-readback__say { margin-left: auto; font: var(--text-secondary); color: var(--muted); }
.pc-readback__say b { font-weight: 600; color: var(--text); }
.pc-vbtn { display: inline-flex; flex: none; align-items: center; gap: 8px; height: 30px; box-sizing: border-box; padding: 0 8px 0 5px; border: var(--stroke-hair) solid var(--border); border-radius: var(--radius-xs); background: none; color: var(--muted); font: 400 13px/1 var(--font-sans); white-space: nowrap; cursor: pointer; }
.pc-vbtn:hover { background: var(--surface-2); color: var(--text); }
.pc-vbtn[aria-expanded="true"] { color: var(--text); }
.pc-vbtn[aria-pressed="true"] { padding: 0 7px 0 4px; border: var(--stroke-mark) solid var(--accent); color: var(--text); }
.pc-vbtn:focus-visible { outline: var(--stroke-mark) solid var(--accent); outline-offset: 2px; }
.pc-vbtn > svg { display: block; flex: none; width: 18px; height: 18px; }
.pc-drawer__tools, .pc-settings__tools { display: flex; align-items: center; gap: 8px; }
.pc-settings__tools { margin-left: auto; }
@media (max-width: 760px) { .pc-vbtn__word { display: none; } }
@media (max-width: 480px) { .pc-vbtn, .pc-vbtn[aria-pressed="true"] { width: 30px; padding: 0; justify-content: center; } .pc-vbtn > .pc-kbd { display: none; } }
.pc-ring { position: fixed; z-index: 90; box-sizing: border-box; pointer-events: none; border: var(--stroke-mark) solid var(--c, var(--c-outrider)); animation: pc-ring-in var(--duration-enter) var(--ease-out), pc-ring-out var(--duration-leave) ease-in 740ms forwards; }
.pc-ring[data-still] { animation: none; }
@keyframes pc-ring-in { from { opacity: 0; transform: scale(1.12); } }
@keyframes pc-ring-out { to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .pc-ring { animation: none; } }
.pc-composer__chips {`, "the composer's chips, for Velocity");
// AskCard's folds (see its patch above): the plan as it was written, inside the card, and an answered command as one line.
if (!css.includes(".pc-ask--folded")) css = swap(css, ".pc-ask--resolved.pc-ask--held {", `.pc-ask .pc-disc { border-top: 0; }
.pc-ask .pc-disc__head { padding: 0; }
.pc-ask .pc-disc__body { padding: 8px 0 0; }
.pc-ask--folded { padding: 7px 12px; gap: 0; }
.pc-ask--folded .pc-disc__sum { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 10px; color: var(--text); }
.pc-ask--folded .pc-disc__sum > code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 400 12px/1.5 var(--font-mono); color: var(--muted); }
.pc-ask--folded .pc-disc[data-open] .pc-disc__sum > code { visibility: hidden; }
.pc-ask--folded .pc-disc__body:not([hidden]) { display: flex; flex-direction: column; gap: 10px; padding-bottom: 3px; }
.pc-ask--resolved.pc-ask--held {`, "AskCard's resolved rule");
// AskCard's long command: its first 300px, fading out at the foot where there's more.
if (!css.includes(".pc-ask__cmd")) css = swap(css, ".pc-ask__plain {", `.pc-ask__cmd { min-width: 0; }
.pc-ask__body--clip { box-sizing: border-box; max-height: var(--ask-clip, 300px); overflow: hidden; }
.pc-ask__cmd[data-clipped] > .pc-ask__body { -webkit-mask: linear-gradient(#000 calc(100% - 48px), transparent); mask: linear-gradient(#000 calc(100% - 48px), transparent); }
.pc-ask__cmd > .pc-more__btn { color: var(--accent-deep); }
.pc-ask__plain {`, "AskCard's plain words rule");
// Provider tiles: a tile in a row with a taller one (a name that runs to a second line) keeps its name at the
// top and its pill at the bottom, at the pill's own height. The grid's rows shared the extra height out, which
// stretched the pill.
css = swap(css, ".pc-provtile { display: grid; justify-items: start; gap: 6px; min-height: 58px; padding: 9px 12px;", ".pc-provtile { display: grid; justify-items: start; align-content: space-between; gap: 6px; min-height: 58px; padding: 9px 12px;", "a provider tile's rule");
// WarnNote: its 2px edge runs straight down a square side, not round the box's corners.
css = swap(css, ".pc-warnnote { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; padding: 9px 12px; border: var(--stroke-hair) solid var(--accent); border-left-width: var(--stroke-mark); border-radius: var(--radius-sm);",
  ".pc-warnnote { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; padding: 9px 12px; border: var(--stroke-hair) solid var(--accent); border-left-width: var(--stroke-mark); border-radius: 0 var(--radius-sm) var(--radius-sm) 0;", "WarnNote's edge");
if (/^(body|html|:root|\*)\b/m.test(css)) throw new Error("The catalog's stylesheet styles the page itself now: take that rule out by hand.");
// The log's rows in the app (QuestRow, QuestTag, PlanList and Message above): a row with a control beside it,
// the run's total, a count in red, the rows under a plan drawn as a trail, and the colour of someone added
// to the crew (the app's class sets --c; the ink follows it).
if (!css.includes(".pc-qrow__line")) css = swap(css, ".pc-qrow__brief {", ".pc-qrow__line { display: flex; align-items: center; gap: var(--space-1); }\n.pc-qrow__line > .pc-qrow__row { flex: 1; min-width: 0; }\n.pc-qrow--total { border-bottom: 0; }\n.pc-qrow--total > .pc-qrow__row { min-height: 36px; }\n.pc-qrow--total > .pc-qrow__row > .pc-qrow__what { font-size: 12px; color: var(--faint); }\n.pc-qrow--total > .pc-qrow__row > .pc-qrow__took { color: var(--text); }\n.pc-qrow__tag--bad { color: var(--bad); }\n.pc-plan--trail > .pc-plan-card { margin-bottom: var(--space-2); }\n:is(.pc-msg, .pc-qrow__who)[class*=\"c-x-\"] { --ci: var(--c); }\n" + ".pc-qrow__brief {", "the log's rows");
// Files, diffs and the terminal (see their patches above): what's under a Tree's row, a ChangedFiles row with
// controls beside it and words of its own, a Diff with no lines, a CodeEditor that grows to its coloured text
// with a line marked, and the Terminal's tabs with buttons and the app's shell in its body.
if (!css.includes(".pc-tree__under")) css = swap(css, ".pc-tree__group { position: relative; }", `.pc-tree__under { padding: 2px 4px 4px 24px; }
.pc-tree__item[aria-disabled="true"] > .pc-tree__row { cursor: default; color: var(--faint); }
.pc-tree__group { position: relative; }`, "Tree's group");
// The file on show is marked with a solid 2px edge all round, not a strip down its left that the list's
// rounded corner bends.
css = swap(css, ".pc-files__row[aria-current] { background: var(--accent-soft); border-left-color: var(--accent); }",
  ".pc-files__row[aria-current] { background: var(--accent-soft); box-shadow: inset 0 0 0 var(--stroke-mark) var(--accent); }", "ChangedFiles' current row");
if (!css.includes(".pc-files__item")) css = swap(css, ".pc-files__letter {", `.pc-files__item { display: flex; align-items: center; gap: 2px; padding-left: 8px; }
.pc-files__item > .pc-files__row { flex: 1; min-width: 0; }
.pc-files__row[aria-disabled="true"] { cursor: default; color: var(--faint); }
.pc-files__path.pc-files__path--own { display: flex; direction: ltr; }
.pc-files__letter {`, "ChangedFiles' letter");
if (!css.includes(".pc-diff__none")) css = swap(css, "\n.pc-diff__word {", "\n.pc-diff__none { padding: 12px; background: var(--bg); color: var(--muted); font: 13px/1.5 var(--font-sans); }\n.pc-diff__word {", "Diff's words");
// App patch (parts-sync.ts): in split view a long line wraps on its own side; the fixed columns let it run over the other side.
css = swap(css, ".pc-diff__table--split td:nth-child(4) {", ".pc-diff__table--split .pc-diff__code { white-space: pre-wrap; overflow-wrap: anywhere; } /* App patch (parts-sync.ts) */\n.pc-diff__table--split td:nth-child(4) {", "Diff's split lines");
// App patch (parts-sync.ts): on a phone a banner's actions go under its words; four columns left the words a word a line.
css = swap(css, ".pc-banner__actions { display: flex; gap: 6px; }", ".pc-banner__actions { display: flex; gap: 6px; }\n@media (max-width: 640px) { .pc-banner { grid-template-columns: 14px 1fr auto; } .pc-banner__actions { grid-row: 2; grid-column: 2 / -1; flex-wrap: wrap; } } /* App patch (parts-sync.ts) */", "Banner on a phone");
if (!css.includes(".pc-editor--grow")) css = swap(css, ".pc-editor__text {", `.pc-editor--grow { overflow: visible; min-width: max(100%, max-content); }
.pc-editor--grow .pc-editor__gutter { position: sticky; left: 0; z-index: 1; }
.pc-editor__pane { position: relative; min-width: 0; }
.pc-editor__colour { margin: 0; padding: 10px var(--space-4) 10px 12px; font: 13px/20px var(--font-mono); white-space: pre; tab-size: 2; color: var(--text); }
.pc-editor__colour::after { content: " "; }
.pc-editor__pane > .pc-editor__text { position: absolute; inset: 0; width: 100%; height: 100%; overflow: hidden; color: transparent; caret-color: var(--text); }
.pc-editor__pane--plain > .pc-editor__text { color: var(--text); }
.pc-editor__pane--plain > .pc-editor__colour { visibility: hidden; }
.pc-editor__mark { position: absolute; left: 0; right: 0; height: 20px; background: var(--accent-soft); border-left: var(--stroke-mark) solid var(--accent); pointer-events: none; }
.pc-editor__mark ~ .pc-editor__gutter { background: none; }
.pc-editor__mark ~ * { position: relative; }
.pc-editor__text {`, "CodeEditor's text");
if (!css.includes(".pc-term__tabwrap")) css = swap(css, ".pc-term__cwd {", `.pc-term__tabwrap { display: inline-flex; align-items: center; flex: none; border-bottom: var(--stroke-mark) solid transparent; }
.pc-term__tabwrap[data-on] { background: var(--surface-2); border-bottom-color: var(--accent); }
.pc-term__tabwrap > .pc-term__tab { border-bottom: 0; background: none; }
.pc-term__screen { position: relative; flex: 1; min-height: 120px; display: flex; flex-direction: column; }
.pc-term__cwd {`, "Terminal's cwd");
writeFileSync(cssAt, css);
console.log(`parts.tsx: ${tsx.split("\n").length} lines; parts.css: ${css.split("\n").length} lines.`);
