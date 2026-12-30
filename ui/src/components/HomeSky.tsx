// The sky behind Today: the memory map's own night sky (Orbit's three sheets of stars, .orb-stars), with
// the crew's constellation (HomeCrew.tsx) in front of it. It wears the page's colours, so it follows
// light, dark and the palettes (on a light page the sheets turn to ink).
//
// The sheets drift with the page as you scroll it, the nearer ones further, as they drift when you move
// round Orbit.
import { forwardRef, useImperativeHandle, useRef } from "react";
import { STARS, wrap } from "../orbit/scene.ts";

// How far each sheet drifts for a pixel of scroll: Orbit's depths, made big enough to be felt.
const DRIFT = 2.4;

export type HomeSkyHandle = { scrolled: (top: number) => void };

export const HomeSky = forwardRef<HomeSkyHandle>(function HomeSky(_, ref) {
  const sheets = useRef<(HTMLDivElement | null)[]>([]);
  useImperativeHandle(ref, () => ({
    scrolled: (top) => STARS.forEach(([tile, depth], j) => {
      const el = sheets.current[j];
      if (el) el.style.transform = `translate3d(0, ${wrap(-top * depth * DRIFT, tile).toFixed(1)}px, 0)`;
    }),
  }), []);
  return (
    <div className="home-sky" aria-hidden="true">
      {STARS.map((_, j) => (
        <div key={j} ref={(el) => { sheets.current[j] = el; }} className={`orb-stars s${j + 1}`} />
      ))}
    </div>
  );
});
