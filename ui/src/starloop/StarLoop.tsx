// The whole page given over to the star loop while something is starting, with a line saying
// what: the star chart while an outpost launches or the app starts again, an outpost's page while
// it has no server to talk to. It wears the page's own theme, read from its tokens.

import { useEffect, useRef, useState } from "react";
import type { Connection } from "../services/camp.service.ts";
import { CAMP_DARK, CAMP_LIGHT, playStarLoop, type Rgb, type StarPalette } from "./starloop.ts";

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
  if (!bg || !ink || !accent) return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches ? CAMP_DARK : CAMP_LIGHT;
  const dark = bg[0] * .299 + bg[1] * .587 + bg[2] * .114 < 128;
  // the sky round the dot: night blue over a dark page, a warmer shade of the ground on a light one
  return { bg, ink, accent, dot: accent, sky: dark ? mix(bg, CAMP_DARK.sky, .85) : mix(bg, accent, .14), dark };
}

export function StarLoop({ says }: { says: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    let probe: CanvasRenderingContext2D | null = null;
    try { probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); } catch { /* a page with no canvas */ }
    // The tokens are read now and then, not every frame: a theme changed while it plays is picked up within the second.
    let pal = paletteOf(cv, probe), read = 0;
    return playStarLoop(cv, () => { if (++read % 60 === 0) pal = paletteOf(cv, probe); return pal; });
  }, []);
  return (
    <div className="starloop" role="status">
      <canvas ref={canvas} aria-hidden="true" />
      <p>{says}</p>
    </div>
  );
}

// How long an outpost's page may be without its server before the loop covers it: a blink of the
// connection, or a page that connects at once, never shows it.
const PATIENCE_MS = 3000;

/** The loop over an outpost's page while it connects or reconnects, once that has gone on a while. When it gives up ("offline") the header says so instead. */
export function ConnectionLoop({ conn }: { conn: Connection }) {
  const waiting = conn === "connecting" || conn === "reconnecting";
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!waiting) { setShown(false); return; }
    const timer = setTimeout(() => setShown(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  if (!shown || !waiting) return null;
  return <StarLoop says={conn === "reconnecting" ? "Reconnecting…" : "Connecting…"} />;
}
