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

// 3. Shortcut sheet: each group is a region named for where its keys work.
tsx = swap(tsx, `{groups.map(g => (
          <section key={g.title}>`, `{groups.map(g => (
          <section key={g.title} aria-label={g.title /* App patch (parts-sync.ts): a named region */}>`, "the shortcut sheet's groups");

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
// NavItem: a conversation row carries its ⋯ menu inside its li, and the li is what's dragged.
if (!tsx.includes("after?: React.ReactNode;\n  /** Props for the li")) {
  tsx = swap(tsx, '  thread?: "live" | "idle";\n  children: React.ReactNode;\n}',
    '  thread?: "live" | "idle";\n  /** After the row\'s own button, inside its li: a quiet ⋯ or +, and a group\'s own NavList, which wraps under it. */\n  after?: React.ReactNode;\n  /** Props for the li itself: a class, draggable and its drag handlers. */\n  row?: React.LiHTMLAttributes<HTMLLIElement>;\n  children: React.ReactNode;\n}', "NavItem's props");
  tsx = swap(tsx, "export function NavItem({ icon, current, count, needs, aside, running, thread, className, children, ...rest }: NavItemProps) {\n  return (\n    <li>",
    "export function NavItem({ icon, current, count, needs, aside, running, thread, after, row, className, children, ...rest }: NavItemProps) {\n  return (\n    <li {...row} className={cx(after !== undefined && \"pc-nav__row\", row?.className)}>", "NavItem's li");
  tsx = swap(tsx, '{aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}\n      </button>\n    </li>',
    '{aside && <span className={cx("pc-nav__aside", running && "pc-nav__aside--run")}>{aside}</span>}\n      </button>\n      {after}\n    </li>', "NavItem's after");
}
// CrewBar: what the page's crew bar has and the part doesn't yet. A member's own class (the colour of one you
// added, on the row and its ring), a count after the name (several quests out), the row's own title (their
// role), something over the ring (a costume) and, on a card, a button after the level (Edit).
if (!tsx.includes("over?: React.ReactNode;\n}\n\n/** A crew member's picture")) {
  tsx = swap(tsx, "  /** Shown when there is no drawing and no emoji. Defaults to the label's first letter. */\n  initial?: string;\n}",
    "  /** Shown when there is no drawing and no emoji. Defaults to the label's first letter. */\n  initial?: string;\n  /** App patch (parts-sync.ts). Drawn over the ring, inside it: a costume. */\n  over?: React.ReactNode;\n}", "Avatar's props");
  tsx = swap(tsx, "export function Avatar({ crew, label, size = 44, mark, picture, emoji, initial, className, ...rest }: AvatarProps) {",
    "export function Avatar({ crew, label, size = 44, mark, picture, emoji, initial, over, className, ...rest }: AvatarProps) {", "Avatar's signature");
  tsx = swap(tsx, "        : <span className=\"pc-avatar__initial\">{letter}</span>}\n    </span>", "        : <span className=\"pc-avatar__initial\">{letter}</span>}\n      {over}\n    </span>", "Avatar's ring");
  tsx = swap(tsx, "  /** Anything else for the ring, such as an img, as on Avatar. */\n  picture?: React.ReactNode;\n  emoji?: string;\n}\n\nexport interface CrewBarProps {",
    "  /** Anything else for the ring, such as an img, as on Avatar. */\n  picture?: React.ReactNode;\n  emoji?: string;\n  /** App patch (parts-sync.ts). A class for the row and its ring: the colour of a member you added. */\n  className?: string;\n  /** App patch (parts-sync.ts). After the name: how many they have out, when it's more than one. */\n  count?: React.ReactNode;\n  /** App patch (parts-sync.ts). The title of the row's button, in place of the part's own. */\n  title?: string;\n  /** App patch (parts-sync.ts). Drawn over the ring: a costume. */\n  over?: React.ReactNode;\n  /** App patch (parts-sync.ts). After the level on a card: Edit, for a member you added. */\n  tools?: React.ReactNode;\n}\n\nexport interface CrewBarProps {", "CrewBarMember");
  tsx = swap(tsx, "<div key={m.id} className=\"pc-crewbar__member\" data-crew={m.crew} data-status={m.status}>\n                  <Avatar crew={m.crew} size={22} mark={m.mark} picture={m.picture} emoji={m.emoji} initial={m.name} />",
    "<div key={m.id} className={cx(\"pc-crewbar__member\", m.className)} data-crew={m.crew} data-status={m.status}>\n                  <Avatar crew={m.crew} size={22} mark={m.mark} picture={m.picture} emoji={m.emoji} initial={m.name} className={m.className} over={m.over} />", "CrewBar's member");
  tsx = swap(tsx, "                      <span>{m.name}</span>\n                      <span className=\"pc-crewbar__level\">{lv}</span>",
    "                      <span>{m.name}</span>{m.count}\n                      <span className=\"pc-crewbar__level\">{lv}</span>{opened && m.tools}", "CrewBar's name line");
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
// Tag: the × says what it takes the tag off ("Remove notes from this project"), where the part can only say
// "Remove" and the tag's words, and only when those are plain text.
tsx = swap(tsx, "  /** Shows an × to take the tag off. */\n  onRemove?: () => void;\n", "  /** Shows an × to take the tag off. */\n  onRemove?: () => void;\n  /** App patch (parts-sync.ts). The ×'s name, in place of \"Remove\" and the tag's words. */\n  removeLabel?: string;\n", "Tag's props");
tsx = swap(tsx, "export function Tag({ children, color, crew, onRemove, onClick, selected, title }: TagProps) {", "export function Tag({ children, color, crew, onRemove, removeLabel, onClick, selected, title }: TagProps) {", "Tag's signature");
tsx = swap(tsx, "aria-label={\"Remove \" + words} onClick={onRemove}>", "aria-label={removeLabel ?? \"Remove \" + words} onClick={onRemove}>", "Tag's remove button");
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
// Stepper: the ticket wizard (components/TicketWizard.tsx) lets you go to any step you've reached, forward as well
// as back, and holds every step still while the work starts. The part makes only a done step a button.
tsx = swap(tsx, "  /** Lets people go back to a done step. */\n  onStep?: (index: number) => void;\n}",
  "  /** Lets people go back to a done step. */\n  onStep?: (index: number) => void;\n  /** App patch (parts-sync.ts): the furthest step reached. Every step is a button, and those past it are disabled. */\n  reached?: number;\n  /** App patch (parts-sync.ts): no step can be pressed just now. */\n  disabled?: boolean;\n}", "Stepper's props");
tsx = swap(tsx, 'export function Stepper({ steps, current, orientation = "horizontal", label = "Progress", onStep }: StepperProps) {',
  'export function Stepper({ steps, current, orientation = "horizontal", label = "Progress", onStep, reached, disabled }: StepperProps) {', "Stepper's signature");
tsx = swap(tsx, '{onStep && state === "done"\n              ? <button type="button" className="pc-stepper__btn" onClick={() => onStep(i)}>',
  '{onStep && (reached !== undefined || state === "done")\n              ? <button type="button" className="pc-stepper__btn" disabled={disabled || (reached !== undefined && i > reached)} onClick={() => onStep(i)}>', "Stepper's buttons");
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
// Stepper: a step past the one reached can't be pressed (see the Stepper patch above).
if (!css.includes(".pc-stepper__btn:disabled")) css = swap(css, ".pc-stepper__btn:hover .pc-stepper__label {", ".pc-stepper__btn:disabled { cursor: default; }\n.pc-stepper__btn:disabled:hover .pc-stepper__label { text-decoration: none; }\n.pc-stepper__btn:hover .pc-stepper__label {", "Stepper's disabled step");
if (/^(body|html|:root|\*)\b/m.test(css)) throw new Error("The catalog's stylesheet styles the page itself now: take that rule out by hand.");
writeFileSync(cssAt, css);
console.log(`parts.tsx: ${tsx.split("\n").length} lines; parts.css: ${css.split("\n").length} lines.`);
