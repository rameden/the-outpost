// Winter's snow that settles (utils/snowdrift.ts has the sums): a drift along the bottom of the
// window and a thin cap along the top of the top bar, a dusting on the first of December and
// deeper each day until the sixth of January. It's drawn flat, in square pixels, as two SVG paths
// each: the snow, and its top edge in a colour of its own (styles/decorations.css).
//
// Only for looks: it takes no clicks, screen readers skip it, and it sits under every menu and
// dialog and under the visitors, who stand in it. Over the Composer's box it comes no higher than
// the box's bottom edge, so it never covers the Composer's buttons (nor the label on the terminal's
// rail, when that's folded away along the bottom). It doesn't move, so it stays
// for anyone who has asked for less motion.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CAP_PX, DRIFT_PX, capRows, columnsPath, driftRows, keepClear, skyline, snowDepth, type Clear } from "../utils/snowdrift.ts";

// What the snow must stay out from under: the Composer's box (and the wizard's, which is one too),
// and the label on a folded-away zone's rail, such as the terminal's along the bottom.
const KEEP_CLEAR = ".composer-box, .zone-rail > *";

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

// The window's width, and where the boxes to keep clear of are.
function useRoom(): { width: number; boxes: Clear[] } {
  const [room, setRoom] = useState(() => ({ width: window.innerWidth, boxes: [] as Clear[] }));
  useEffect(() => {
    let frame = 0;
    const seen = new Set<Element>();
    const measure = () => {
      frame = 0;
      const h = window.innerHeight;
      const boxes = [...document.querySelectorAll(KEEP_CLEAR)].flatMap((el): Clear[] => {
        if (!seen.has(el)) { seen.add(el); sizes?.observe(el); }
        const r = el.getBoundingClientRect();
        return r.width && r.height ? [{ left: r.left, right: r.right, above: h - r.bottom }] : [];
      });
      setRoom((was) => (was.width === window.innerWidth && JSON.stringify(was.boxes) === JSON.stringify(boxes) ? was : { width: window.innerWidth, boxes }));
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
  const { width, boxes } = useRoom();
  const [bar, setBar] = useState<Element | null>(null);
  useEffect(() => { setBar(document.querySelector("header.top")); }, []);

  const rows = driftRows(depth), tall = rows * DRIFT_PX;
  const drift = keepClear(skyline(Math.ceil(width / DRIFT_PX), rows), DRIFT_PX, boxes);
  const capTall = capRows(depth) * CAP_PX;
  const cap = skyline(Math.ceil(width / CAP_PX), capRows(depth), 300);
  const w = drift.length * DRIFT_PX, cw = cap.length * CAP_PX;
  return (
    <>
      <svg className="snow-drift" aria-hidden="true" focusable="false" width={w} height={tall} viewBox={`0 0 ${w} ${tall}`} data-rows={rows}>
        <path className="snow-body" d={columnsPath(drift, DRIFT_PX, tall)} />
        <path className="snow-rim" d={columnsPath(drift, DRIFT_PX, tall, true)} />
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
