// The page's layout: zones you arrange yourself, each showing one part of mission control.
//
// A layout is a tree. A split lays its items out side by side (a row) or one above the other (a
// column); an item is a zone or another split. A zone shows one part (or nothing yet), and each
// part sits in at most one zone. Chat always has a zone: without it there's nowhere to talk to
// the crew. Sizes are a fixed number of pixels, a share of what's left over, or "fits its
// content". Everything here is plain data in, plain data out; the layout is kept in the browser
// (camp-layout).
//
// Nothing below knows one part from another by name. What a part needs from the zone it's in is
// written once, in PARTS: the least room it can work in, the size it starts at when it's given a
// fixed one, whether it's the part that takes the leftover space (Chat), and whether it fits its
// content when stacked (the roster's bar). So any part can go in any zone, and is sized for
// where it lands: a part that moves along the same direction takes its size with it, and one
// that turns (a side panel moved along the bottom) starts at its own size for that direction.

import { storeGet, storeSet } from "../services/api.service.ts";

import { w, cap } from "./words.ts";
export type Part = "roster" | "history" | "chat" | "files" | "notes" | "terminal";
export type Axis = "row" | "col";
// Along a row a size is a width, along a column a height.
type Along = Record<Axis, number>;
type PartInfo = {
  id: Part; name: string; about: string;
  min: Along; // the least room it can work in
  base: Along; // the size it starts at when it's given a fixed one
  flexible?: true; // takes the leftover space unless you say otherwise
  fits?: Axis; // in a split of this direction it's as big as what's in it, and has no size of its own
};
export const PARTS: PartInfo[] = [
  { id: "chat", name: "Chat", about: "The conversation and the message box", min: { row: 280, col: 200 }, base: { row: 480, col: 360 }, flexible: true },
  { id: "history", name: "Workspace", about: "Your conversations, projects, tickets and wiki", min: { row: 160, col: 120 }, base: { row: 272, col: 240 } },
  // The roster is a bar when it sits in a column of zones, and a bar is as tall as what's in it:
  // slim, or opened up into cards. A height of its own would only cut the cards off or leave a
  // gap. (Beside other zones, in a row, it's a list with a width like any other.)
  { id: "roster", get name() { return `${cap(w("crew"))} roster`; }, get about() { return `The ${w("crew")}, and what each is doing`; }, min: { row: 232, col: 40 }, base: { row: 260, col: 120 }, fits: "col" },
  { id: "files", name: "Files", about: "The attached folder, as a tree", min: { row: 160, col: 120 }, base: { row: 300, col: 260 } },
  { id: "notes", name: "Notes", about: "Your own notes, beside the conversation", min: { row: 180, col: 120 }, base: { row: 320, col: 260 } },
  { id: "terminal", name: "Terminal", about: "Your own shell", min: { row: 240, col: 100 }, base: { row: 480, col: 280 } },
];
const infoOf = (p: Part | null) => PARTS.find((x) => x.id === p);
export const partName = (p: Part | null) => PARTS.find((x) => x.id === p)?.name ?? "Empty";

export type Size = { px: number } | { grow: number } | { auto: true };
export type Zone = { kind: "zone"; id: string; part: Part | null; size: Size };
export type Split = { kind: "split"; id: string; dir: "row" | "col"; items: Item[]; size: Size };
export type Item = Zone | Split;
export type Layout = Split; // the outermost split
export type Side = "left" | "right" | "above" | "below";

export const MAX_ZONES = 8;
export const MIN_ZONE = 80; // the smallest an empty zone can be dragged to, in pixels
const MAX_DEPTH = 6;

export const isGrow = (s: Size): s is { grow: number } => "grow" in s;
// Whether an item fits its content here, whatever size was set (see PARTS).
export const fitsContent = (item: Item, within: Axis) => item.kind === "zone" && infoOf(item.part)?.fits === within;
const fill = (): Size => ({ grow: 1 });
const NOTES_WIDTH = 320;

// The least room an item can work in along a direction. A split needs room for all of its items
// along its own direction, and for the neediest of them across it.
export function minOf(item: Item, along: Axis): number {
  if (item.kind === "zone") return infoOf(item.part)?.min[along] ?? MIN_ZONE;
  const each = item.items.map((i) => minOf(i, along));
  return item.dir === along ? each.reduce((a, b) => a + b, 0) : Math.max(...each);
}
// The same for a layout as it's drawn, where a zone may be closed to its tab or not drawn at all:
// own gives such a zone's need (undefined: its part's, as above).
export function minDrawn(item: Item, along: Axis, own: (zone: Zone) => number | undefined): number {
  if (item.kind === "zone") return own(item) ?? minOf(item, along);
  const each = item.items.map((i) => minDrawn(i, along, own));
  return item.dir === along ? each.reduce((a, b) => a + b, 0) : Math.max(...each);
}
// The size a part starts at in a zone of a split going this way.
export const wanted = (part: Part | null, along: Axis): Size => {
  const info = infoOf(part);
  return !info || info.flexible ? fill() : info.fits === along ? { auto: true } : { px: info.base[along] };
};
// The size an item is drawn at. Only a part that fits its content can be "auto"; a fixed size is
// never less than the part can work in.
export function sizeIn(item: Item, within: Axis): Size {
  if (fitsContent(item, within)) return { auto: true };
  if ("auto" in item.size) return item.kind === "zone" ? wanted(item.part, within) : fill();
  if ("px" in item.size) return { px: Math.max(item.size.px, minOf(item, within)) };
  return item.size;
}
// A layout with every size one its part can be drawn at where it is: what's kept, and what every
// change below gives back.
export function normalize(layout: Layout): Layout {
  const next = structuredClone(layout);
  for (const s of splitsOf(next)) for (const item of s.items) item.size = sizeIn(item, s.dir);
  return next;
}

// The layout the page starts with: the roster across the top, history on the left, chat in the
// middle, files and your notes on the right, and the terminal along the bottom. (The browser isn't
// in it: it opens beside the layout, on a stage of its own. See browser/BrowserStage.tsx.)
export function defaultLayout(sizes: { files?: number; terminal?: number } = {}): Layout {
  return {
    kind: "split", id: "s1", dir: "col", size: fill(), items: [
      { kind: "zone", id: "z1", part: "roster", size: { auto: true } },
      {
        kind: "split", id: "s2", dir: "row", size: fill(), items: [
          { kind: "zone", id: "z2", part: "history", size: { px: 272 } },
          { kind: "zone", id: "z3", part: "chat", size: fill() },
          { kind: "zone", id: "z4", part: "files", size: { px: sizes.files ?? 300 } },
          { kind: "zone", id: "z6", part: "notes", size: { px: NOTES_WIDTH } },
        ],
      },
      { kind: "zone", id: "z5", part: "terminal", size: { px: sizes.terminal ?? 280 } },
    ],
  };
}

export function zonesOf(item: Item): Zone[] {
  return item.kind === "zone" ? [item] : item.items.flatMap(zonesOf);
}
export const zoneOf = (layout: Layout, part: Part) => zonesOf(layout).find((z) => z.part === part);
export const placed = (layout: Layout, part: Part) => !!zoneOf(layout, part);

function splitsOf(item: Item): Split[] {
  return item.kind === "zone" ? [] : [item, ...item.items.flatMap(splitsOf)];
}
// Where an item sits: the split holding it, and its place there.
function locate(layout: Layout, id: string): { parent: Split; index: number } | null {
  for (const s of splitsOf(layout)) {
    const index = s.items.findIndex((i) => i.id === id);
    if (index >= 0) return { parent: s, index };
  }
  return null;
}
// Whether an item's split lays things out in a row or a column.
export const dirOf = (layout: Layout, id: string) => locate(layout, id)?.parent.dir;
function nextId(layout: Layout, letter: "z" | "s"): string {
  const used = [...zonesOf(layout), ...splitsOf(layout)].map((n) => (n.id[0] === letter ? Number(n.id.slice(1)) || 0 : 0));
  return `${letter}${Math.max(0, ...used) + 1}`;
}

// A new, empty zone beside one that's there. Returns the layout and the new zone's id (the
// layout comes back unchanged, with no id, when there's no room for another).
export function addZone(layout: Layout, id: string, side: Side, evenIfFull = false): { layout: Layout; id?: string } {
  if (!evenIfFull && zonesOf(layout).length >= MAX_ZONES) return { layout };
  const next = structuredClone(layout);
  const at = locate(next, id);
  if (!at) return { layout };
  const dir = side === "left" || side === "right" ? "row" : "col";
  const before = side === "left" || side === "above";
  const fresh: Zone = { kind: "zone", id: nextId(next, "z"), part: null, size: fill() };
  const { parent, index } = at;
  if (parent.dir === dir) {
    parent.items.splice(before ? index : index + 1, 0, fresh);
  } else {
    // The other direction: the zone becomes a small split of its own, holding itself and the new one.
    const old = parent.items[index];
    const inner: Split = { kind: "split", id: nextId(next, "s"), dir, size: old.size, items: before ? [fresh, { ...old, size: fill() }] : [{ ...old, size: fill() }, fresh] };
    parent.items[index] = inner;
  }
  return { layout: normalize(next), id: fresh.id };
}

// Chat's zone stays, and so does the last zone.
export function canRemove(layout: Layout, id: string): boolean {
  const all = zonesOf(layout);
  const zone = all.find((z) => z.id === id);
  return !!zone && all.length > 1 && zone.part !== "chat";
}

export function removeZone(layout: Layout, id: string): Layout {
  if (!canRemove(layout, id)) return layout;
  let next = structuredClone(layout);
  const at = locate(next, id)!;
  at.parent.items.splice(at.index, 1);
  // A split left holding one item isn't a split any more: the item takes its place.
  for (let tidy = true; tidy;) {
    tidy = false;
    for (const s of splitsOf(next)) {
      if (s.items.length !== 1) continue;
      const only = s.items[0];
      if (s === next) {
        if (only.kind === "split") { next = { ...only, size: fill() }; tidy = true; break; }
      } else {
        const up = locate(next, s.id)!;
        up.parent.items[up.index] = { ...only, size: s.size };
        tidy = true;
        break;
      }
    }
  }
  return normalize(next);
}

// Whether a zone can show this part (or nothing). A part that's already somewhere else trades
// places with what's here; what isn't allowed is leaving Chat with no zone.
export function canAssign(layout: Layout, id: string, part: Part | null): boolean {
  const zone = zonesOf(layout).find((z) => z.id === id);
  if (!zone) return false;
  if (zone.part !== "chat" || part === "chat") return true;
  return part !== null && placed(layout, part);
}

export function assign(layout: Layout, id: string, part: Part | null): Layout {
  if (!canAssign(layout, id, part)) return layout;
  const next = structuredClone(layout);
  const all = zonesOf(next);
  const zone = all.find((z) => z.id === id)!;
  if (zone.part === part) return layout;
  const other = part ? all.find((z) => z.part === part) : undefined;
  const here = dirOf(next, zone.id)!;
  if (other) {
    // Two zones trade what they show. Along the same direction each part takes its size with it
    // (Chat moved to the far right is still the one that takes the leftover space); a part that
    // turns starts at its own size for the new direction.
    const there = dirOf(next, other.id)!, moved = zone.part;
    if (here === there) [zone.size, other.size] = [other.size, moved ? zone.size : other.size]; // (the zone left empty stays the size of the gap)
    else { zone.size = wanted(part, here); if (moved) other.size = wanted(moved, there); }
    other.part = moved;
  } else if (part && zone.part === null && isGrow(zone.size)) {
    zone.size = wanted(part, here); // a part new to the page, in a zone nobody has sized
  }
  zone.part = part;
  return normalize(next);
}

// A part dropped on a zone. "into" puts it there (trading places with what's there). A side
// makes a new zone on that side of the target for it, and the zone it came from is closed up.
export type Drop = Side | "into";
export function dropPart(layout: Layout, part: Part, targetId: string, where: Drop): { layout: Layout; id?: string } {
  if (!zonesOf(layout).some((z) => z.id === targetId)) return { layout };
  if (where === "into") return canAssign(layout, targetId, part) ? { layout: assign(layout, targetId, part), id: targetId } : { layout };
  const from = zoneOf(layout, part);
  if (from?.id === targetId) return { layout }; // beside itself: where it already is
  const added = addZone(layout, targetId, where, !!from); // one zone opens and one closes, so there's always room for a move
  if (!added.id) return { layout };
  let next = assign(added.layout, added.id, part);
  if (from) next = removeZone(next, from.id);
  return { layout: next, id: added.id };
}

export function setSize(layout: Layout, id: string, size: Size): Layout {
  const next = structuredClone(layout);
  const at = locate(next, id);
  if (!at) return layout;
  at.parent.items[at.index].size = size;
  return next;
}

// Dragging the line between two neighbours: the sizes the two end up with. sizeA and sizeB are
// what they have now, a and b their sizes on screen (pixels along the split), delta how far the
// line moved toward b, and minA and minB the least each can be. One with a fixed size takes the
// new size in pixels; two that share the leftover space trade shares instead.
export function resizePair(sizeA: Size, sizeB: Size, a: number, b: number, delta: number, minA = MIN_ZONE, minB = MIN_ZONE): [Size, Size] {
  const d = Math.max(Math.min(delta, b - Math.min(minB, b)), Math.min(minA, a) - a);
  const na = a + d, nb = b - d;
  if (isGrow(sizeA) && isGrow(sizeB)) {
    const total = sizeA.grow + sizeB.grow;
    const share = na + nb > 0 ? na / (na + nb) : 0.5;
    return [{ grow: +(total * share).toFixed(4) }, { grow: +(total * (1 - share)).toFixed(4) }];
  }
  return [isGrow(sizeA) ? sizeA : { px: Math.round(na) }, isGrow(sizeB) ? sizeB : { px: Math.round(nb) }];
}
// The same, on a layout. Without a min, each is kept to what its parts can work in.
export function drag(layout: Layout, aId: string, bId: string, a: number, b: number, delta: number, min?: number): Layout {
  const at = locate(layout, aId), bt = locate(layout, bId);
  if (!at || !bt || at.parent !== bt.parent) return layout;
  const A = at.parent.items[at.index], B = bt.parent.items[bt.index], dir = at.parent.dir;
  const [sa, sb] = resizePair(A.size, B.size, a, b, delta, min ?? minOf(A, dir), min ?? minOf(B, dir));
  return setSizes(layout, { [aId]: sa, [bId]: sb });
}
export function setSizes(layout: Layout, sizes: Record<string, Size>): Layout {
  const next = structuredClone(layout);
  for (const [id, size] of Object.entries(sizes)) { const at = locate(next, id); if (at) at.parent.items[at.index].size = size; }
  return next;
}
// Which side of a line a drag resizes. A line beside a panel belongs to that panel: the one on
// the far side of it from the space the others share (Chat, most often, or whatever is filling
// the leftover room). Dragging it resizes that panel alone; the panels between it and the shared
// space keep their widths and are pushed along, and the shared space gives or takes the room.
// So Notes can be resized with Files closed to its tab beside it, and as far as Chat can give, not
// only as far as Files can. Between two items that share the space, a line beside a
// fixed panel is that panel's too; one with sharers on both sides trades between the two, as
// before. i is the line's place: it sits between items i - 1 and i; takers are the places of the
// items that share the leftover space, in order.
export type LineOwner = "a" | "b" | "pair";
export function lineOwner(i: number, takers: number[]): LineOwner {
  if (!takers.length) return "pair";
  if (i <= takers[0]) return "a";
  if (i > takers[takers.length - 1]) return "b";
  const a = takers.includes(i - 1), b = takers.includes(i);
  return a === b ? "pair" : a ? "b" : "a";
}
// One panel resized by a line: px is its size on screen now, grow how much bigger the drag makes
// it, min the least it can work in and room how much the shared space can still give up. It's
// never made smaller than it can work in, nor bigger than the room there is.
export function resizeOne(size: Size, px: number, grow: number, min = MIN_ZONE, room = Infinity): Size {
  if (isGrow(size)) return size;
  const next = Math.min(Math.max(px + grow, Math.min(min, px)), px + Math.max(0, room));
  return { px: Math.round(next) };
}

// Once the shared space is down to what it can work in, a panel that's still being made bigger
// squeezes the panels it's pushing, the one nearest the shared space first, each no smaller than
// it can work in. have is their sizes now and least sizes, nearest first; need is how much room
// to find. Returns their new sizes, in the same order.
export function squeeze(have: { px: number; min: number }[], need: number): number[] {
  let left = Math.max(0, need);
  return have.map(({ px, min }) => {
    const take = Math.min(left, Math.max(0, px - min));
    left -= take;
    return Math.round(px - take);
  });
}

// Both sides of a line back to the sizes their parts start at (a double click on the line).
export function resetPair(layout: Layout, aId: string, bId: string): Layout {
  const dir = dirOf(layout, aId);
  const fresh = (id: string): Size => { const z = zonesOf(layout).find((x) => x.id === id); return z && dir ? wanted(z.part, dir) : fill(); };
  return dir ? setSizes(layout, { [aId]: fresh(aId), [bId]: fresh(bId) }) : layout;
}
// One item back to the size its part starts at (a double click on a panel's own line).
export function resetOne(layout: Layout, id: string): Layout {
  const dir = dirOf(layout, id);
  const z = zonesOf(layout).find((x) => x.id === id);
  return dir ? setSizes(layout, { [id]: z ? wanted(z.part, dir) : fill() }) : layout;
}

// ---------- Focus mode ----------
// The panels that close to a tab. Focus mode closes whichever are open, leaving the conversation;
// used again with none open, it brings back the ones it closed (history, if it closed nothing).
export const PANELS = ["history", "files", "notes", "terminal"] as const;
export type Panel = (typeof PANELS)[number];
export function focusPlan(open: Panel[], closedBefore: string | null): { close: Panel[]; reopen: Panel[] } {
  if (open.length) return { close: open, reopen: [] };
  const back = (closedBefore ?? "").split(",").filter((p): p is Panel => (PANELS as readonly string[]).includes(p));
  return { close: [], reopen: back.length ? back : ["history"] };
}

// ---------- Kept in the browser ----------
function validSize(s: unknown): s is Size {
  if (!s || typeof s !== "object") return false;
  const o = s as Record<string, unknown>;
  if (o.auto === true) return true;
  if (typeof o.px === "number") return o.px >= 20 && o.px <= 10_000;
  return typeof o.grow === "number" && o.grow > 0 && o.grow <= 1000;
}
function validItem(n: unknown, depth: number, ids: Set<string>): n is Item {
  if (!n || typeof n !== "object" || depth > MAX_DEPTH) return false;
  const o = n as Record<string, unknown>;
  if (typeof o.id !== "string" || ids.has(o.id) || !validSize(o.size)) return false;
  ids.add(o.id);
  if (o.kind === "zone") return o.part === null || PARTS.some((p) => p.id === o.part);
  return o.kind === "split" && (o.dir === "row" || o.dir === "col") && Array.isArray(o.items) && o.items.length > 0 && o.items.every((i) => validItem(i, depth + 1, ids));
}

// A saved layout, if it's one this page can show: well formed, each part at most once, Chat in it.
export function parseLayout(text: string | null): Layout | null {
  if (!text) return null;
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  if (!validItem(v, 0, new Set()) || v.kind !== "split") return null;
  const parts = zonesOf(v).flatMap((z) => (z.part ? [z.part] : []));
  if (zonesOf(v).length > MAX_ZONES || new Set(parts).size !== parts.length || !parts.includes("chat")) return null;
  return v;
}

// Notes came after layouts could be arranged, so a layout kept from before then has no zone for
// them. It's given one, at the right of Files (or of Chat, without Files).
export function withNotes(layout: Layout): Layout {
  if (placed(layout, "notes")) return layout;
  const beside = zoneOf(layout, "files") ?? zoneOf(layout, "chat")!;
  const added = addZone(layout, beside.id, "right");
  if (!added.id) return layout; // no room for another zone: Notes can be given one in the layout editor
  return setSize(assign(added.layout, added.id, "notes"), added.id, { px: NOTES_WIDTH });
}

// The browser had a zone of its own once (right of Notes, 560 wide). It's a stage beside the
// layout now, so a layout kept from then has its browser zone taken out, as the layout editor
// would (removeZone): a split left holding one item closes up around it, and the rest keep their
// sizes. This is done to what was kept before it's read, since a part the page doesn't know would
// have the whole layout thrown away (parseLayout). Anything that isn't a layout comes back as it was.
export function withoutBrowser(text: string | null): string | null {
  if (!text || !text.includes('"browser"')) return text;
  let v: unknown;
  try { v = JSON.parse(text); } catch { return text; }
  const isBrowser = (n: unknown): boolean => !!n && typeof n === "object" && (n as { kind?: unknown }).kind === "zone" && (n as { part?: unknown }).part === "browser";
  // The zones, wherever they are, without trusting the tree's shape yet.
  const find = (n: unknown, depth: number): string[] => {
    if (!n || typeof n !== "object" || depth > MAX_DEPTH + 2) return [];
    const o = n as { id?: unknown; items?: unknown };
    if (isBrowser(n)) return typeof o.id === "string" ? [o.id] : [];
    return Array.isArray(o.items) ? o.items.flatMap((i) => find(i, depth + 1)) : [];
  };
  const ids = find(v, 0);
  if (!ids.length) return text;
  // removeZone wants a layout it can read. With the browser zones shown as empty ones, a layout
  // the old page kept is one; what isn't is left for parseLayout to turn down.
  // (And a split holding one item isn't a split: the item takes its place, as it would after a
  // removal, so that taking the browser out of one doesn't leave it empty.)
  const blank = (n: unknown, outermost = false): unknown => {
    if (!n || typeof n !== "object") return n;
    if (isBrowser(n)) return { ...(n as object), part: null };
    const o = n as { items?: unknown; size?: unknown };
    if (!Array.isArray(o.items)) return n;
    const items = o.items.map((i) => blank(i));
    if (!outermost && items.length === 1 && items[0] && typeof items[0] === "object") return { ...(items[0] as object), size: o.size };
    return { ...(n as object), items };
  };
  const blanked = blank(v, true);
  if (!validItem(blanked, 0, new Set()) || blanked.kind !== "split") return text;
  let next: Layout = blanked;
  for (const id of ids) {
    // (A layout that was the browser and nothing else worth keeping: removeZone leaves the last zone, and parseLayout turns it down for having no Chat.)
    next = removeZone(next, id);
  }
  return JSON.stringify(next);
}

const KNOWS_NOTES = "camp-layout-notes"; // set once a layout has been kept by a page that has Notes
const BROWSER_OUT = "camp-layout-browser-out"; // set once a kept layout has had its browser zone taken out (withoutBrowser)
export function loadLayout(): Layout {
  // Before there were zones, the terminal's height and the files flyout's width were kept on their own.
  const px = (key: string) => { const n = Number(storeGet(key)); return n >= 120 && n <= 2000 ? n : undefined; };
  let text = storeGet("camp-layout");
  if (!storeGet(BROWSER_OUT)) {
    const without = withoutBrowser(text);
    if (without !== text && without) storeSet("camp-layout", without);
    text = without;
    storeSet(BROWSER_OUT, "1");
  }
  const read = parseLayout(text);
  const kept = read && normalize(read); // (a layout kept by an older page may hold a size its part can't be drawn at)
  if (!kept) return defaultLayout({ files: px("camp-files-width"), terminal: px("camp-term-height") });
  // Only the once: a layout you've since taken Notes out of stays without them.
  if (storeGet(KNOWS_NOTES)) return kept;
  const next = withNotes(kept);
  saveLayout(next);
  return next;
}
export function saveLayout(layout: Layout) {
  storeSet("camp-layout", JSON.stringify(layout));
  storeSet(KNOWS_NOTES, "1");
}
