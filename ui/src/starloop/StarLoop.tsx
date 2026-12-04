// The whole page given over to the star loop while something is starting, with a line saying
// what: the star chart while an outpost launches (and goes on into it as the mark bursts: `onBurst`) or the app starts again, an outpost's page while
// it has no server to talk to (ConnectionLoop.tsx, which fetches this apart from the page's main script). It
// wears the page's own theme, read from its tokens.

import { useEffect, useRef } from "react";
import { CAMP_DARK, playStarLoop, type Rgb, type StarPalette } from "./starloop.ts";

// Any colour CSS can write, as the three numbers the drawing wants: painted on a dot and read back.
function rgbOf(css: string, probe: CanvasRenderingContext2D | null): Rgb | null {
  if (!probe || !css) return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000"; probe.fillStyle = css; // a colour it can't read leaves the black
  probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
}
const mix = (a: Rgb, b: Rgb, u: number): Rgb => [Math.round(a[0] + (b[0] - a[0]) * u), Math.round(a[1] + (b[1] - a[1]) * u), Math.round(a[2] + (b[2] - a[2]) * u)];

/** The loop's colours, from the tokens `el` has: the page's ground, its text for the stars and the mark, its accent for the dot. */
export function paletteOf(el: Element, probe: CanvasRenderingContext2D | null): StarPalette {
  const cs = getComputedStyle(el), read = (name: string) => rgbOf(cs.getPropertyValue(name).trim(), probe);
  const bg = read("--bg"), ink = read("--text"), accent = read("--accent");
  if (!bg || !ink || !accent) return CAMP_DARK; // no theme to read: dark, the loop's default
  const dark = bg[0] * .299 + bg[1] * .587 + bg[2] * .114 < 128;
  // the sky round the dot: night blue over a dark page, a warmer shade of the ground on a light one
  return { bg, ink, accent, dot: accent, sky: dark ? mix(bg, CAMP_DARK.sky, .85) : mix(bg, accent, .14), dark };
}

/**
 * small: a little mark of it, off to one side, that covers nothing and takes no clicks (ConnectionLoop.tsx's, once the page has been up).
 * onBurst: called the first time the mark bursts once `ready` is true, the loop held on the whole mark (starloop.ts, Leave).
 * palette: colours of its own instead of the page's tokens (a launch's, which the outpost's page goes on in: CHART_NIGHT).
 * from: the time in the loop it starts at (starloop.ts, playStarLoop): the star chart's, folded to the dot, starts the sky winding in sooner.
 */
export function StarLoop({ says, small = false, ready = false, onBurst, palette, from = 0 }: { says: string; small?: boolean; ready?: boolean; onBurst?: () => void; palette?: StarPalette; from?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const leave = useRef({ ready, onBurst });
  leave.current = { ready, onBurst };
  const leaving = !!onBurst;
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    let probe: CanvasRenderingContext2D | null = null;
    try { probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); } catch { /* a page with no canvas */ }
    // The tokens are read now and then, not every frame: a theme changed while it plays is picked up within the second.
    let pal = palette ?? paletteOf(cv, probe), read = 0;
    return playStarLoop(cv, () => { if (!palette && ++read % 60 === 0) pal = paletteOf(cv, probe); return pal; },
      leaving ? { ready: () => leave.current.ready, go: () => leave.current.onBurst?.() } : undefined, from);
  }, [leaving, palette, from]);
  return (
    <div className={small ? "starloop small" : "starloop"} role="status">
      <canvas ref={canvas} aria-hidden="true" />
      <p>{says}</p>
    </div>
  );
}
