// Halloween's row of pumpkins (what's carved and why is in pumpkins.ts), drawn a pixel at a time
// as the visitors are. Only for looks: it takes no clicks, screen readers skip it, and it sits low
// in the window's bottom-left corner, under everything that can be clicked. One carved while the
// page is open lights up with a little flare; a carved one's candle flickers, and stands down
// for anyone who has asked for less motion (styles/decorations.css).

import { useEffect, useRef, useState } from "react";
import { cx } from "../utils/format.ts";
import { PUMPKIN_PAINT, carvedCount, pumpkinRow, pumpkinRows } from "./pumpkins.ts";

const PX = 3; // page px to one of a pumpkin's
const MINUTE = 60_000;

export function Pumpkins({ finished }: { finished: readonly string[] | undefined }) {
  // The day turns over now and then (into Halloween, or out of it): look at the clock again each minute.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), MINUTE); return () => clearInterval(t); }, []);
  const carved = carvedCount(finished, now);
  // The ones carved since the page first counted: they flare as they're lit.
  const first = useRef<number | null>(null);
  if (first.current === null && finished) first.current = carved;
  const fresh = first.current ?? carved;
  return (
    <div className="decor-pumpkins" aria-hidden="true" data-carved={carved}>
      {pumpkinRow(carved).map((p, i) => (
        <Pixels key={`${i}:${p.face ?? "plain"}`} rows={pumpkinRows(p.face)} className={cx("pumpkin", p.carved && "carved", p.carved && i >= fresh && "fresh")} />
      ))}
    </div>
  );
}

function Pixels({ rows, className }: { rows: readonly string[]; className?: string }) {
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
    <svg className={className} width={wide * PX} height={rows.length * PX} viewBox={`0 0 ${wide} ${rows.length}`} shapeRendering="crispEdges" focusable="false">
      {boxes.map((b) => <rect key={`${b.x},${b.y}`} x={b.x} y={b.y} width={b.n} height={1} fill={PUMPKIN_PAINT[b.c]} className={b.c === "Y" ? "pumpkin-cut" : undefined} />)}
    </svg>
  );
}
