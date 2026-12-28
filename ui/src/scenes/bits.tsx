// The pieces a scene's activities are drawn with (scene.ts): a visitor, what it says, and something
// thrown or tossed in an arc. All placed in page px from the window's left and up from its bottom,
// inside the activity's layer (Ground.tsx gives each one a .scene-play). styles/scenes.css has their
// looks.
//
// What moves is placed with `placed`: moved there rather than laid out there, so a step of a scene
// redraws only what moved (left and bottom would lay the whole layer out again, many times a second).

import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "../utils/format.ts";
import { KEEP_CLEAR } from "./useRoom.ts";
import { ELF } from "../visitors/elves.ts";
import { Pixels } from "../visitors/Visitors.tsx";
import type { Look, Paint } from "../visitors/visit.ts";

export { Pixels };

// Where to put something: x px from the window's left, y up from its bottom, as a style. It's moved
// there from the corner (translate, which the browser does without laying the page out again), by
// two properties of its own, --at-x and --at-y, so a class can glide it along one at a different
// pace from the other (scenes.css registers them, so they can be eased). In whole px, as left and
// bottom were laid out: moved by a part of a pixel, pixel art goes soft.
export const placed = (x: number, y: number): CSSProperties => ({ left: 0, bottom: 0, translate: "var(--at-x) var(--at-y) 0", "--at-x": `${Math.round(x)}px`, "--at-y": `${-Math.round(y)}px` } as CSSProperties);

// Who the visitors are in the scene on the page: its pack's look (Ground.tsx says). Winter's elf
// where there's no scene round it, as in a test of one activity.
export const SceneLook = createContext<Look>(ELF);
export const useLook = () => useContext(SceneLook);

// A visitor standing with its feet at y and its middle at x (an elf's 27 px wide and 33 tall), facing
// right (faces -1: left). frame: its legs one way (0) or the other (1). hop: change it to hop once
// more. className: one of the moves in scenes.css (walk, wobble, lie, sit...) or the activity's own.
// paint: its colours, if not its look's (a team's tunic); look: another look than the scene's.
export function Visitor({ x, y, faces = 1, frame = 0, hop, className, style, paint, look, children }: {
  x: number; y: number; faces?: -1 | 1; frame?: 0 | 1; hop?: number | string; className?: string; style?: CSSProperties; paint?: Paint; look?: Look; children?: ReactNode;
}) {
  const scene = useLook(), who = look ?? scene;
  return (
    <div className={cx("scene-visitor", className)} style={{ ...placed(x, y), ...style }}>
      <div className="scene-visitor-turn" style={faces < 0 ? { transform: "scaleX(-1)" } : undefined}>
        <div key={hop ?? "still"} className={cx("scene-visitor-body", hop != null && "hop")}>
          <Pixels rows={who.frames[frame]} paint={paint ?? who.paint} />
        </div>
        {children}
      </div>
    </div>
  );
}

// What's said, in a bubble whose tail points down at x, its bottom at y (over a visitor's head:
// y = its feet + 41). It opens towards the middle of the window unless `towards` says, or unless
// that would cover the Composer's box, the bubble of a visitor passing by (visitors/Visitors.tsx,
// who talk as they please) or another of the scene's bubbles that's already up, and the other way
// wouldn't. If both ways would come over a bubble, it goes up over it instead.
//
// All of that is settled once for a line, when its words first show, and kept while they do: a
// speaker who walks across the window's middle mid-sentence keeps the bubble on the side it opened,
// and the page is read (where the box and the passers-by are) once a line, not at every step of a
// scene. It's settled as the line is put on the page, before it's seen; of two lines that start
// together, the first drawn is settled first and the second keeps off it.
type Way = "left" | "right";
interface Said { x: number; y: number; text: string; way: Way }  // a scene bubble that's up: where it is now (y: its bottom, lifted or not)
const up = new Set<{ current: Said }>();
export function Bubble({ x, y, text, towards }: { x: number; y: number; text: string; towards?: Way }) {
  const middle: Way = x < window.innerWidth / 2 ? "right" : "left";
  const [line, setLine] = useState<{ text: string; way: Way; lift: number } | null>(null);
  const settled = line?.text === text ? line : null;
  const way = towards ?? settled?.way ?? middle, at = y + (settled?.lift ?? 0);
  const me = useRef<Said>({ x, y: at, text, way });
  me.current = { x, y: at, text, way };
  useLayoutEffect(() => {
    const others = [...up].filter((o) => o !== me).map((o) => o.current);
    const page = pageNow(), over = (w: Way) => covered(x, y, text, w, page, others);
    const other: Way = middle === "right" ? "left" : "right";
    const opens = towards ?? (over(middle).length && !over(other).length ? other : middle);
    const under = over(opens).filter((r) => r.bubble);
    const lift = under.length ? Math.max(...under.map((r) => r.top)) + BUBBLE_GAP - y : 0;
    me.current = { x, y: y + lift, text, way: opens }; // (so one settled straight after this, in the same draw, keeps off where this ends up)
    setLine({ text, way: opens, lift });
  }, [text]); // (only when the words change: where it is then, and which way it's told to open then, are what it goes by)
  useLayoutEffect(() => { up.add(me); return () => { up.delete(me); }; }, []);
  return (
    <div className="scene-say" style={placed(x, at)}>
      <div className={cx("visitor-bubble scene-bubble", way === "right" ? "left" : "right")}>{text}</div>
    </div>
  );
}

// The page as a line is settled against it: the Composer's box and the bubbles of visitors passing
// by. Each one's sides (page px from the window's left), its top and bottom (px up from the window's
// bottom), and whether it's a bubble.
interface Taken { left: number; right: number; top: number; bottom: number; bubble: boolean }
function pageNow(): Taken[] {
  const h = window.innerHeight;
  return [...document.querySelectorAll(`${KEEP_CLEAR}, .visitor-bubble:not(.scene-bubble)`)].flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 ? [{ left: r.left, right: r.right, top: h - r.top, bottom: h - r.bottom, bubble: el.classList.contains("visitor-bubble") }] : [];
  });
}

// What a bubble opening `way` from x, its bottom at y, would come over, of the page and the scene's
// other bubbles that are up (as near as can be told before it's drawn: a bubble's width by its
// words). Each one's top, px up from the window's bottom. A bubble's kept a little apart from; the
// Composer's box only off.
const BUBBLE_TALL = 24, LETTER_WIDE = 6.5, BUBBLE_EDGES = 20, BUBBLE_GAP = 4;
const wide = (text: string) => text.length * LETTER_WIDE + BUBBLE_EDGES;
const sides = (x: number, text: string, way: Way) => { const from = way === "right" ? x - 12 : x - wide(text) + 12; return { from, to: from + wide(text) }; };
function covered(x: number, y: number, text: string, way: Way, page: readonly Taken[], others: readonly Said[]): { top: number; bubble: boolean }[] {
  const { from, to } = sides(x, text, way);
  const scene = others.map((o): Taken => { const s = sides(o.x, o.text, o.way); return { left: s.from, right: s.to, top: o.y + BUBBLE_TALL, bottom: o.y, bubble: true }; });
  return [...page, ...scene].flatMap((r) => {
    const gap = r.bubble ? BUBBLE_GAP : 0;
    const hit = from < r.right + gap && to > r.left - gap && y < r.top + gap && y + BUBBLE_TALL > r.bottom - gap;
    return hit ? [{ top: r.top, bubble: r.bubble }] : [];
  });
}

// Something thrown from one place to another in an arc over `ms` (Winter's snowballs and blocks, a
// mug), landing at `to`; it starts when it's first drawn (give it a new key to throw again). peak:
// how far above the higher end it goes (px). children: what's thrown (a small square of the drift unless
// said); splat: a burst where it lands.
export function Lob({ from, to, ms, peak = 40, splat = false, className, children }: {
  from: readonly [number, number]; to: readonly [number, number]; ms: number; peak?: number; splat?: boolean; className?: string; children?: ReactNode;
}) {
  const [x0, y0] = from, [x1, y1] = to;
  const vars = {
    ...placed(x0, y0),
    "--dx": `${x1 - x0}px`, "--peak": `${y0 - Math.max(y0, y1) - peak}px`, "--land": `${y0 - y1}px`, "--t": `${ms}ms`,
  } as CSSProperties;
  return (
    <div className={cx("scene-lob", className)} style={vars}>
      <span className="scene-lob-y">{children ?? <i className="scene-lob-ball" />}</span>
      {splat && <b className="fight-splat" />}
    </div>
  );
}
