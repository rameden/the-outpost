// The pieces the elves' idle activities in Winter's drift are drawn with (activity.ts): an elf, what
// it says, and something thrown or tossed in an arc. All placed in page px from the window's left
// and up from its bottom, inside the activity's layer (Snowdrift.tsx gives each one a .snow-play).
// styles/snow.css has their looks.

import type { CSSProperties, ReactNode } from "react";
import { cx } from "../utils/format.ts";
import { ELF } from "../visitors/elves.ts";
import { Pixels } from "../visitors/Visitors.tsx";
import type { Paint } from "../visitors/visit.ts";

export { Pixels };
export const ELF_LOOK = ELF;

// An elf standing with its feet at y and its middle at x (it's 27 px wide and 33 tall), facing right
// (faces -1: left). frame: its legs one way (0) or the other (1). hop: change it to hop once more.
// className: one of the moves in snow.css (walk, wobble, lie, sit...) or the activity's own.
export function Elf({ x, y, faces = 1, frame = 0, hop, className, style, paint, children }: {
  x: number; y: number; faces?: -1 | 1; frame?: 0 | 1; hop?: number | string; className?: string; style?: CSSProperties; paint?: Paint; children?: ReactNode;
}) {
  return (
    <div className={cx("snow-elf", className)} style={{ left: x, bottom: y, ...style }}>
      <div className="snow-elf-turn" style={faces < 0 ? { transform: "scaleX(-1)" } : undefined}>
        <div key={hop ?? "still"} className={cx("snow-elf-body", hop != null && "hop")}>
          <Pixels rows={ELF.frames[frame]} paint={paint ?? ELF.paint} />
        </div>
        {children}
      </div>
    </div>
  );
}

// What's said, in a bubble whose tail points down at x, its bottom at y (over an elf's head:
// y = its feet + 41). It opens towards the middle of the window unless `towards` says.
export function Bubble({ x, y, text, towards }: { x: number; y: number; text: string; towards?: "left" | "right" }) {
  const way = towards ?? (x < window.innerWidth / 2 ? "right" : "left");
  return (
    <div className="snow-say" style={{ left: x, bottom: y }}>
      <div className={cx("visitor-bubble snow-bubble", way === "right" ? "left" : "right")}>{text}</div>
    </div>
  );
}

// Something thrown from one place to another in an arc over `ms` (a snowball, a block of snow, a
// mug), landing at `to`; it starts when it's first drawn (give it a new key to throw again). peak:
// how far above the higher end it goes (px). children: what's thrown (a small square of snow unless
// said); splat: a burst where it lands.
export function Lob({ from, to, ms, peak = 40, splat = false, className, children }: {
  from: readonly [number, number]; to: readonly [number, number]; ms: number; peak?: number; splat?: boolean; className?: string; children?: ReactNode;
}) {
  const [x0, y0] = from, [x1, y1] = to;
  const vars = {
    left: x0, bottom: y0,
    "--dx": `${x1 - x0}px`, "--peak": `${y0 - Math.max(y0, y1) - peak}px`, "--land": `${y0 - y1}px`, "--t": `${ms}ms`,
  } as CSSProperties;
  return (
    <div className={cx("snow-lob", className)} style={vars}>
      <span className="snow-lob-y">{children ?? <i className="snow-lob-ball" />}</span>
      {splat && <b className="fight-splat" />}
    </div>
  );
}
