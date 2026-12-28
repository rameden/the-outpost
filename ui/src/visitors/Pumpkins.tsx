// Halloween's row of pumpkins (what's carved and why is in pumpkins.ts), drawn a pixel at a time
// as the visitors are. Only for looks: it takes no clicks, screen readers skip it, and it sits low
// in the window's bottom-right corner, under everything that can be clicked. Where the decoration's
// heap of sweets lies along the bottom (scenes/Ground.tsx), each one stands on the heap under it,
// and comes up and down with it a pixel at a time, rather than at the window's bottom with the heap
// rising over it. One carved while the page is open lights up with a little flare; a carved one's
// candle flickers, and stands down for anyone who has asked for less motion (styles/decorations.css).

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { driftTop } from "../stores/ground.store.ts";
import { cx } from "../utils/format.ts";
import { PUMPKINS, PUMPKIN_PAINT, carvedCount, pumpkinRow, pumpkinRows } from "./pumpkins.ts";

const PX = 3; // page px to one of a pumpkin's
const MINUTE = 60_000;
// Where the stylesheet lays the row out (.decor-pumpkins in styles/decorations.css): its right end
// this far in from the window's, each one nine pixels wide, this far apart.
const RIGHT = 14, WIDE = 9 * PX, GAP = 3;

// How far up each of the row stands, left to right, in page px ("12,9,…": the same words until one
// of them moves, so the row's drawn again only then). Each on the drift under it: the least of it
// along its width, and a pixel into it, as what the visitors build in the drift stands. With no
// drift on the page, none: they stand where the stylesheet puts them.
export function standing(count = PUMPKINS): string {
  const top = driftTop.get();
  if (!top) return "";
  const end = window.innerWidth - RIGHT;
  return Array.from({ length: count }, (_, i) => {
    const left = end - (count - i) * WIDE - (count - 1 - i) * GAP;
    let least = Infinity;
    for (let x = left; x < left + WIDE + PX; x += PX) least = Math.min(least, top(Math.min(x, left + WIDE - 1)));
    return Math.max(0, least - PX);
  }).join(",");
}

export function Pumpkins({ finished }: { finished: readonly string[] | undefined }) {
  // The day turns over now and then (into Halloween, or out of it): look at the clock again each minute.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), MINUTE); return () => clearInterval(t); }, []);
  const carved = carvedCount(finished, now);
  // The ones carved since the page first counted: they flare as they're lit.
  const first = useRef<number | null>(null);
  if (first.current === null && finished) first.current = carved;
  const fresh = first.current ?? carved;
  const up = useSyncExternalStore(driftTop.subscribe, standing).split(",");
  return (
    <div className="decor-pumpkins" aria-hidden="true" data-carved={carved}>
      {pumpkinRow(carved).map((p, i) => (
        <Pixels key={`${i}:${p.face ?? "plain"}`} rows={pumpkinRows(p.face)} className={cx("pumpkin", p.carved && "carved", p.carved && i >= fresh && "fresh")}
          style={Number(up[i]) > 0 ? { translate: `0 -${up[i]}px` } : undefined} />
      ))}
    </div>
  );
}

function Pixels({ rows, className, style }: { rows: readonly string[]; className?: string; style?: CSSProperties }) {
  const wide = Math.max(...rows.map((row) => row.length));
  const boxes: { x: number; y: number; n: number; c: string }[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      let n = 1;
      while (row[x + n] === row[x]) n++; // a run of one colour is one box
      if (PUMPKIN_PAINT[row[x]]) boxes.push({ x, y, n, c: row[x] });
      x += n;
    }
  });
  return (
    <svg className={className} style={style} width={wide * PX} height={rows.length * PX} viewBox={`0 0 ${wide} ${rows.length}`} shapeRendering="crispEdges" focusable="false">
      {boxes.map((b) => <rect key={`${b.x},${b.y}`} x={b.x} y={b.y} width={b.n} height={1} fill={PUMPKIN_PAINT[b.c]} className={b.c === "Y" ? "pumpkin-cut" : undefined} />)}
    </svg>
  );
}
