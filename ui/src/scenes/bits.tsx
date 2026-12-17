// The pieces a scene's activities are drawn with (scene.ts): a visitor, what it says, and something
// thrown or tossed in an arc. All placed in page px from the window's left and up from its bottom,
// inside the activity's layer (Ground.tsx gives each one a .scene-play). styles/scenes.css has their
// looks.
//
// What moves is placed with `placed`: moved there rather than laid out there, so a step of a scene
// redraws only what moved (left and bottom would lay the whole layer out again, many times a second).

import { createContext, useContext, type CSSProperties, type ReactNode } from "react";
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
// that would cover the Composer's box, or the bubble of a visitor passing by (visitors/Visitors.tsx,
// who talk as they please), and the other way wouldn't. If both ways would come over a passer-by's
// bubble, it goes up over it instead.
export function Bubble({ x, y, text, towards }: { x: number; y: number; text: string; towards?: "left" | "right" }) {
  const middle = x < window.innerWidth / 2 ? "right" : "left", other = middle === "right" ? "left" : "right";
  const way = towards ?? (covered(x, y, text, middle).length && !covered(x, y, text, other).length ? other : middle);
  const under = covered(x, y, text, way).filter((r) => r.bubble);
  const at = under.length ? Math.max(...under.map((r) => r.top)) + BUBBLE_GAP : y;
  return (
    <div className="scene-say" style={placed(x, at)}>
      <div className={cx("visitor-bubble scene-bubble", way === "right" ? "left" : "right")}>{text}</div>
    </div>
  );
}

// What a bubble opening `way` from x, its bottom at y, would come over: the Composer's box, and the
// bubbles of visitors passing by (as near as can be told before it's drawn: its width by its words).
// Each one's top, px up from the window's bottom.
const BUBBLE_TALL = 24, LETTER_WIDE = 6.5, BUBBLE_EDGES = 20, BUBBLE_GAP = 4;
function covered(x: number, y: number, text: string, way: "left" | "right"): { top: number; bubble: boolean }[] {
  const w = text.length * LETTER_WIDE + BUBBLE_EDGES, h = window.innerHeight;
  const from = way === "right" ? x - 12 : x - w + 12, to = from + w;
  return [...document.querySelectorAll(`${KEEP_CLEAR}, .visitor-bubble:not(.scene-bubble)`)].flatMap((el) => {
    const r = el.getBoundingClientRect(), gap = el.classList.contains("visitor-bubble") ? BUBBLE_GAP : 0;
    const hit = r.width > 0 && from < r.right + gap && to > r.left - gap && y < h - r.top + gap && y + BUBBLE_TALL > h - r.bottom - gap;
    return hit ? [{ top: h - r.top, bubble: gap > 0 }] : [];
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
