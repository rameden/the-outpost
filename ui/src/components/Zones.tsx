// A layout on screen: its splits and zones as nested boxes, with a line between neighbours that
// you drag (or move with the arrow keys) to resize them.
//
// A line beside a panel is that panel's own: dragging it resizes that panel alone, pushing the
// panels between it and the shared space (Chat) along at their widths, and the shared space gives
// or takes the room (lineOwner). A line between two that share the space trades between them.
//
// A drag is drawn straight onto the zone (or two) beside the line, once a frame, and the layout is
// changed (and kept) once, when you let go: the page isn't drawn again for every move of the
// pointer. The line works the same whatever the zones show: how small each can go comes from
// what's in it (minOf), nothing else.
//
// The page itself is drawn this way, each zone holding a real part of mission control; so is the
// small map in the layout editor, where each zone is a labelled box. What goes in a zone, and
// whether it's on show, is up to whoever uses the frame.

import { Fragment, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { drag, fitsContent, isGrow, lineOwner, minOf, resetOne, resetPair, resizeOne, resizePair, setSizes, squeeze, sizeIn, zonesOf, type Item, type Layout, type LineOwner, type Size, type Split, type Zone } from "../utils/layout.ts";
import { cx } from "../utils/format.ts";
import { LEAVE_MS, motionOK } from "../utils/motion.ts";

// hidden: takes no room at all. collapsed: only a small tab that brings it back.
export type ZoneState = "shown" | "hidden" | "collapsed";

// Which way a closed zone's rail (the catalog's Rail) stands: up the edge it's on in a row, the first
// zone's on its right and the others' on their left; lying flat in a column (the terminal, along the foot).
export type RailSide = "start" | "end" | "flat";
export const railSide = (zone: Zone, within: Split): RailSide =>
  within.dir === "col" ? "flat" : within.items.findIndex((i) => i.id === zone.id) === 0 ? "start" : "end";

type FrameProps = {
  layout: Layout;
  onChange: (next: Layout) => void;
  stateOf?: (zone: Zone) => ZoneState;
  children: (zone: Zone, state: ZoneState, within: Split) => ReactNode;
  // The map is the page drawn small: fixed sizes are scaled by this, and a drag by its inverse.
  scale?: { x: number; y: number };
  className?: string;
  // A zone that's switched on or off slides into place or away, rather than jumping.
  animate?: boolean;
};

// A zone on its way in or out: which, and what it was before.
type Move = { kind: "in" | "out"; was: ZoneState };
// Where a zone sits among the ones on show in its split: which way it slides in from. A panel
// beside the space the others share (the conversation, most often) comes from its own side of
// it, however many panels are on that side: Files slides in from the right with Notes beyond it.
const edgeOf = (i: number, n: number, firstShared = -1, lastShared = -1) =>
  n === 1 ? "only" : i === 0 || (firstShared >= 0 && i < firstShared) ? "start" : i === n - 1 || (lastShared >= 0 && i > lastShared) ? "end" : "mid";

const shownState = (): ZoneState => "shown";
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, n) => from + n);

// A line between two items, as the frame drew it: whose it is (lineOwner), the items sharing the
// leftover space and their places in the split, and the open panels a drag would push.
type LineCtx = { owner: LineOwner; takers: Item[]; places: number[]; pushed: Item[]; pushedAt: number[] };

function flexOf(size: Size, k: number, collapsed: boolean, mustFill: boolean): string {
  if (collapsed) return "0 0 auto";
  if (mustFill) return "1 1 0px";
  if (isGrow(size)) return `${size.grow} 1 0px`;
  if ("px" in size) return `0 1 ${Math.round(size.px * k)}px`;
  return "0 0 auto";
}

export function LayoutFrame({ layout, onChange, stateOf: asked = shownState, children, scale = { x: 1, y: 1 }, className, animate = false }: FrameProps) {
  // Notice zones changing state between one drawing and the next. One that's going stays drawn
  // as it was until it has slid away; one that's arriving is marked so it can slide in. The zone
  // itself takes or gives up its room in one step: easing its size would lay the whole page out
  // again on every frame, which stutters with a long conversation beside it.
  const now: Record<string, ZoneState> = Object.fromEntries(zonesOf(layout).map((z) => [z.id, asked(z)]));
  const stamp = JSON.stringify(now);
  const [seen, setSeen] = useState({ stamp, states: now });
  const [moves, setMoves] = useState<Record<string, Move>>({});
  let moving = moves;
  if (seen.stamp !== stamp) {
    if (animate && motionOK()) {
      moving = { ...moves };
      for (const [id, is] of Object.entries(now)) {
        const was = seen.states[id];
        if (!was || was === is) continue; // a zone that's new to the layout just appears
        if (is === "shown") moving[id] = { kind: "in", was };
        else if (was === "shown") moving[id] = { kind: "out", was };
        else delete moving[id];
      }
      setMoves(moving);
    }
    setSeen({ stamp, states: now });
  }
  const busy = Object.keys(moves).length > 0;
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setMoves({}), LEAVE_MS + 40);
    return () => clearTimeout(t);
  }, [moves, busy]);
  const stateOf = (zone: Zone): ZoneState => (moving[zone.id]?.kind === "out" ? moving[zone.id].was : asked(zone));

  const visible = (item: Item): boolean => (item.kind === "zone" ? stateOf(item) !== "hidden" : item.items.some(visible));
  const collapsed = (item: Item) => item.kind === "zone" && stateOf(item) === "collapsed";

  // A drag under way: stopped if the frame goes away mid-drag.
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const kOf = (split: Split) => (split.dir === "row" ? scale.x : scale.y);
  // An item's size on the page now, along its split (in the page's own pixels, not the map's).
  const along = (split: Split, el: Element | null) => { const r = el?.getBoundingClientRect(); return r ? (split.dir === "row" ? r.width : r.height) / kOf(split) : 0; };

  // A panel's line, worked out on the page as it is now. room is how much the items sharing the
  // leftover space can still give up before they're down to what they can work in; past that, a
  // panel that's growing squeezes the open panels it's pushing (nearest the shared space first).
  // Item j's box is child 2j of the split's: a line sits before every item but the first.
  const measure = (split: Split, line: Element, ctx: LineCtx) => {
    const box = (j: number) => line.parentElement?.children[2 * j] as HTMLElement | undefined;
    const room = ctx.places.reduce((sum, j, n) => sum + Math.max(0, along(split, box(j) ?? null) - minOf(ctx.takers[n], split.dir)), 0);
    const pushed = ctx.pushed.map((item, n) => { const el = box(ctx.pushedAt[n]); return { item, el, px: along(split, el ?? null), min: minOf(item, split.dir) }; });
    return { room, pushed, spare: pushed.reduce((sum, p) => sum + Math.max(0, p.px - p.min), 0) };
  };
  // A panel made `grow` bigger (or smaller): its new size, and those of the panels it squeezes.
  const resizePanel = (split: Split, item: Item, px: number, grow: number, m: ReturnType<typeof measure>): Record<string, Size> => {
    // One that was sharing the space gets a width of its own, starting from the one it has now.
    const from = sizeIn(item, split.dir);
    const size = resizeOne(isGrow(from) ? { px } : from, px, grow, minOf(item, split.dir), m.room + m.spare);
    const sizes: Record<string, Size> = { [item.id]: size };
    const over = "px" in size ? size.px - px - m.room : 0;
    if (over > 0) squeeze(m.pushed, over).forEach((n, i) => { if (n !== Math.round(m.pushed[i].px)) sizes[m.pushed[i].item.id] = { px: n }; });
    return sizes;
  };

  // Drag the line. Every move is worked out from where the drag started, and drawn onto the
  // items themselves; letting go makes it the layout.
  function startDrag(ev: ReactPointerEvent<HTMLElement>, split: Split, a: Item, b: Item, fillA: boolean, fillB: boolean, ctx: LineCtx) {
    if (ev.button > 0) return;
    ev.preventDefault();
    stop.current?.();
    const line = ev.currentTarget, elA = line.previousElementSibling as HTMLElement | null, elB = line.nextElementSibling as HTMLElement | null;
    if (!elA || !elB) return;
    const k = kOf(split), row = split.dir === "row", { owner } = ctx;
    const from = row ? ev.clientX : ev.clientY;
    const aPx = along(split, elA), bPx = along(split, elB);
    const sizeA = sizeIn(a, split.dir), sizeB = sizeIn(b, split.dir), minA = minOf(a, split.dir), minB = minOf(b, split.dir);
    const m = owner === "pair" ? null : measure(split, line, ctx);
    const els: Record<string, HTMLElement> = { [a.id]: elA, [b.id]: elB };
    for (const p of m?.pushed ?? []) if (p.el) els[p.item.id] = p.el;
    const was = Object.fromEntries(Object.entries(els).map(([id, el]) => [id, el.style.flex]));
    let sizes: Record<string, Size> | null = null, at = from, frame = 0;
    const paint = () => {
      frame = 0;
      const delta = (at - from) / k;
      for (const [id, el] of Object.entries(els)) el.style.flex = was[id]; // squeezed on an earlier move, perhaps not on this one
      if (m) {
        sizes = owner === "a" ? resizePanel(split, a, aPx, delta, m) : resizePanel(split, b, bPx, -delta, m);
        for (const [id, size] of Object.entries(sizes)) els[id].style.flex = flexOf(size, k, false, false);
      } else {
        const pair = resizePair(sizeA, sizeB, aPx, bPx, delta, minA, minB);
        sizes = { [a.id]: pair[0], [b.id]: pair[1] };
        elA.style.flex = flexOf(pair[0], k, false, fillA);
        elB.style.flex = flexOf(pair[1], k, false, fillB);
      }
    };
    const move = (ev: PointerEvent) => { at = row ? ev.clientX : ev.clientY; frame ||= requestAnimationFrame(paint); };
    const end = (commit: boolean) => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", cancel);
      if (frame) { cancelAnimationFrame(frame); if (commit) paint(); }
      document.documentElement.classList.remove("resizing", "resizing-row", "resizing-col");
      line.classList.remove("dragging");
      // Back to what the page drew, so the layout's own sizes are what's shown from here on.
      for (const [id, el] of Object.entries(els)) el.style.flex = was[id];
      stop.current = null;
      if (commit && sizes) onChange(setSizes(layout, sizes));
    };
    const up = () => end(true), cancel = () => end(false);
    stop.current = cancel;
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    // While dragging, nothing on the page takes the pointer or selects text (styles/layout.css).
    document.documentElement.classList.add("resizing", `resizing-${split.dir}`);
    line.classList.add("dragging");
  }
  // Arrow keys move the line a step (a bigger one with Shift).
  function onKey(ev: KeyboardEvent<HTMLElement>, split: Split, a: Item, b: Item, ctx: LineCtx) {
    const by = ev.shiftKey ? 64 : 16;
    const step = split.dir === "row" ? { ArrowLeft: -by, ArrowRight: by }[ev.key] : { ArrowUp: -by, ArrowDown: by }[ev.key];
    if (!step) return;
    ev.preventDefault();
    const line = ev.currentTarget;
    if (ctx.owner === "pair") { onChange(drag(layout, a.id, b.id, along(split, line.previousElementSibling), along(split, line.nextElementSibling), step)); return; }
    const m = measure(split, line, ctx);
    const sizes = ctx.owner === "a" ? resizePanel(split, a, along(split, line.previousElementSibling), step, m) : resizePanel(split, b, along(split, line.nextElementSibling), -step, m);
    onChange(setSizes(layout, sizes));
  }

  const draw = (split: Split, style: CSSProperties, outer: boolean): ReactNode => {
    const k = kOf(split);
    const shown = split.items.filter(visible);
    // Something has to take up the leftover space: the last one on show, when nothing else does.
    const fits = (i: Item) => fitsContent(i, split.dir);
    const filler = shown.some((i) => isGrow(i.size) && !collapsed(i) && !fits(i)) ? null : [...shown].reverse().find((i) => !collapsed(i) && !fits(i)) ?? null;
    const shared = shown.flatMap((item, i) => (isGrow(item.size) && !collapsed(item) && !fits(item) ? [i] : []));
    // What gives or takes the room when a panel is resized: the items sharing the leftover space,
    // or the one filling it when nothing shares it.
    const allPlaces = shared.length ? shared : filler ? [shown.indexOf(filler)] : [];
    return (
      <div className={cx("split", split.dir, outer && className)} style={style}>
        {shown.map((item, i) => {
          const before = shown[i - 1];
          // A panel's own line can be dragged whatever is on its other side (a tab, the roster's bar);
          // a line between two that share the space needs both to be open.
          const stuck = (x: Item) => collapsed(x) || fits(x);
          let places = allPlaces, owner = lineOwner(i, places);
          // A line between a tab and a panel sharing the space (Notes made to share it with Chat,
          // say) would be the tab's, and a tab can't be dragged: it's the open panel's instead, and
          // the others sharing the space give or take the room.
          const mine = owner === "a" ? before : owner === "b" ? item : null, theirs = owner === "a" ? item : before;
          if (mine && stuck(mine) && allPlaces.length > 1 && allPlaces.includes(shown.indexOf(theirs))) {
            places = allPlaces.filter((j) => shown[j] !== theirs);
            owner = lineOwner(i, places);
          }
          const takers = places.map((j) => shown[j]);
          // The open panels between this one and the shared space, nearest that space first.
          const pushedAt = owner === "b" ? range(places.at(-1)! + 1, i) : owner === "a" ? range(i, places[0]).reverse() : [];
          const ctx: LineCtx = { owner, takers, places, pushed: [], pushedAt: pushedAt.filter((j) => !stuck(shown[j])) };
          ctx.pushed = ctx.pushedAt.map((j) => shown[j]);
          const fixed = !before || (owner === "a" ? stuck(before) : owner === "b" ? stuck(item) : stuck(before) || stuck(item));
          const open = !collapsed(item) && !fits(item);
          // A zone on show is never squeezed to less than what's in it can work in.
          const least = open ? Math.round(minOf(item, split.dir) * k) : undefined;
          const flex: CSSProperties = { flex: flexOf(sizeIn(item, split.dir), k, !open, item === filler), ...(split.dir === "row" ? { minWidth: least } : { minHeight: least }) };
          return (
            <Fragment key={item.id}>
              {before && (fixed
                ? <div className="zone-line" />
                : <div className="zone-line drag" role="separator" tabIndex={0} aria-orientation={split.dir === "row" ? "vertical" : "horizontal"}
                    aria-label={owner === "pair" ? "Resize these zones" : "Resize this zone"} title={owner === "pair" ? "Drag to resize. Double-click to set both back." : "Drag to resize. Double-click to set it back."}
                    onPointerDown={(ev) => startDrag(ev, split, before, item, before === filler, item === filler, ctx)} onKeyDown={(ev) => onKey(ev, split, before, item, ctx)}
                    onDoubleClick={() => onChange(owner === "a" ? resetOne(layout, before.id) : owner === "b" ? resetOne(layout, item.id) : resetPair(layout, before.id, item.id))}>
                    {/* The catalog's split pane marks its handle with a small grip, so a line you can drag can be found. */}
                    <span className="pc-pane__grip" aria-hidden="true" />
                  </div>)}
              {item.kind === "split" ? draw(item, flex, false) : (
                <div className={cx("zone", collapsed(item) && "collapsed", moving[item.id]?.kind === "in" && "entering", moving[item.id]?.kind === "out" && "leaving")}
                  data-edge={edgeOf(i, shown.length, shared[0], shared.at(-1))} data-zone={item.id} data-part={item.part ?? "empty"} data-in={split.dir} style={flex}>
                  {children(item, stateOf(item), split)}
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
    );
  };
  return draw(layout, { flex: "1 1 0px" }, true);
}
