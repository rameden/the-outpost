// Winter's snow that settles (utils/snowdrift.ts has the sums): a drift along the bottom of the
// window and a thin cap along the top of the top bar, a dusting on the first of December and
// deeper each day until the sixth of January. It's drawn flat, in square pixels, as two SVG paths
// each: the snow, and its top edge in a colour of its own (styles/decorations.css).
//
// Only for looks: it takes no clicks, screen readers skip it, and it sits under every menu and
// dialog and under the visitors, who stand in it. Over the Composer's box it comes no higher than
// the box's bottom edge, so it never covers the Composer's buttons. A rail along the bottom (the
// terminal's, folded away) is a ledge it settles on, so the rail stays clear to read and click.
// It doesn't move, so it stays for anyone who has asked for less motion.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CAP_PX, DRIFT_PX, capRows, columnsPath, driftRows, floors, keepClear, skyline, snowDepth, type Clear, type Ledge } from "../utils/snowdrift.ts";

// What the snow must stay out from under: the Composer's box (and the wizard's, which is one too).
const KEEP_CLEAR = ".composer-box";
// What it settles on top of: a folded-away zone's rail, when it lies along the window's bottom.
const LEDGES = ".zone-rail";

// Today's depth, taken again when the page is looked at after a while (it may be another day).
function useDepth(): number | null {
  const [depth, setDepth] = useState(() => snowDepth(new Date()));
  useEffect(() => {
    const again = () => { if (!document.hidden) setDepth(snowDepth(new Date())); };
    document.addEventListener("visibilitychange", again);
    const hourly = setInterval(again, 3_600_000);
    return () => { document.removeEventListener("visibilitychange", again); clearInterval(hourly); };
  }, []);
  return depth;
}

// The window's width, where the boxes to keep clear of are, and the rails to settle on.
function useRoom(): { width: number; boxes: Clear[]; ledges: Ledge[] } {
  const [room, setRoom] = useState(() => ({ width: window.innerWidth, boxes: [] as Clear[], ledges: [] as Ledge[] }));
  useEffect(() => {
    let frame = 0;
    const seen = new Set<Element>();
    const measure = () => {
      frame = 0;
      const h = window.innerHeight;
      const watch = (el: Element) => { if (!seen.has(el)) { seen.add(el); sizes?.observe(el); } return el.getBoundingClientRect(); };
      const boxes = [...document.querySelectorAll(KEEP_CLEAR)].flatMap((el): Clear[] => {
        const r = watch(el);
        return r.width && r.height ? [{ left: r.left, right: r.right, above: h - r.bottom }] : [];
      });
      // Only a rail lying along the bottom edge (one beside a zone stands on the floor too, but is
      // taller than it is wide and is left out: the snow sits at its foot).
      const ledges = [...document.querySelectorAll(LEDGES)].flatMap((el): Ledge[] => {
        const r = watch(el);
        return r.width > r.height && r.height && r.bottom >= h - 1 ? [{ left: r.left, right: r.right, top: Math.ceil(h - r.top) }] : [];
      });
      setRoom((was) => (was.width === window.innerWidth && JSON.stringify([was.boxes, was.ledges]) === JSON.stringify([boxes, ledges]) ? was : { width: window.innerWidth, boxes, ledges }));
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(measure); };
    // The Composer comes and goes, grows and moves as panels open: watch the page as well as the box.
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(soon) : null;
    sizes?.observe(document.body);
    window.addEventListener("resize", soon);
    measure();
    return () => { sizes?.disconnect(); window.removeEventListener("resize", soon); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return room;
}

export function Snowdrift() {
  const depth = useDepth();
  const { width, boxes, ledges } = useRoom();
  const [bar, setBar] = useState<Element | null>(null);
  useEffect(() => { setBar(document.querySelector("header.top")); }, []);

  const rows = driftRows(depth), columns = Math.ceil(width / DRIFT_PX);
  const under = floors(columns, DRIFT_PX, ledges), tall = rows * DRIFT_PX + Math.max(0, ...under);
  const drift = keepClear(skyline(columns, rows), DRIFT_PX, boxes, undefined, under);
  const capTall = capRows(depth) * CAP_PX;
  const cap = skyline(Math.ceil(width / CAP_PX), capRows(depth), 300);
  const w = drift.length * DRIFT_PX, cw = cap.length * CAP_PX;
  return (
    <>
      <svg className="snow-drift" aria-hidden="true" focusable="false" width={w} height={tall} viewBox={`0 0 ${w} ${tall}`} data-rows={rows}>
        <path className="snow-body" d={columnsPath(drift, DRIFT_PX, tall, false, false, under)} />
        <path className="snow-rim" d={columnsPath(drift, DRIFT_PX, tall, true, false, under)} />
      </svg>
      {bar && createPortal(
        <svg className="snow-cap" aria-hidden="true" focusable="false" width={cw} height={capTall} viewBox={`0 0 ${cw} ${capTall}`}>
          <path className="snow-body" d={columnsPath(cap, CAP_PX, 0, false, true)} />
          <path className="snow-rim" d={columnsPath(cap, CAP_PX, 0, true, true)} />
        </svg>,
        bar,
      )}
    </>
  );
}
