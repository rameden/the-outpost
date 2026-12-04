// An outpost's page opened by a launch from the star chart (arriving.ts). The chart's star loop went
// to it held on the whole mark; this picks it up there. The mark covers the page while it signs in
// and draws itself, then bursts: its stars are thrown out over the page as the ground under them
// goes, so the burst is the way in, and then the last of it fades. It's held in the star chart's
// own night (CHART_NIGHT), the colours the chart's loop was in as it left, and takes on this page's
// as the ground goes, so nothing changes colour at the hand-over.
//
// Part of the page's main script (main.tsx), not fetched apart, so the mark is up in the page's
// first frame: anything drawn before it (an empty page, white in a new window) is a flash between
// the chart's mark and this one.

import { BURST, CHART_NIGHT, drawStarLoop, mixPalette } from "./starloop.ts";
import { paletteOf } from "./StarLoop.tsx";

const GROUND_S = .7;          // how long the ground under the mark takes to go, from the burst
const FADE_AT = 1.3, FADE_S = .9; // when what is left of the burst starts to fade, and how long it takes
const STILL_FADE_MS = 400;    // with motion reduced: the mark just fades
const LATEST_MS = 10_000;     // a page that never says it's drawn is let in anyway

const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (u: number) => u * u * (3 - 2 * u);

/**
 * Cover the page with the whole mark, now. Returns what bursts it, letting the page in: call it once
 * the page is drawn (calls after the first do nothing). Where there's no canvas, nothing is covered.
 */
export function holdMark(): () => void {
  const cv = document.createElement("canvas");
  cv.className = "starloop-arrive";
  cv.setAttribute("aria-hidden", "true");
  document.body.appendChild(cv);
  let ctx: CanvasRenderingContext2D | null = null, probe: CanvasRenderingContext2D | null = null;
  try { ctx = cv.getContext("2d"); probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); } catch { /* a page with no canvas */ }
  if (!ctx) { cv.remove(); return () => {}; }
  const c = ctx, page = paletteOf(cv, probe);
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let w = 0, h = 0, raf = 0, at = BURST, ground = 1, went = false;
  const draw = () => drawStarLoop(c, w, h, at, ground < 1 ? mixPalette(CHART_NIGHT, page, 1 - ground) : CHART_NIGHT, ground);
  const fit = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(1, innerWidth); h = Math.max(1, innerHeight);
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  };
  addEventListener("resize", fit);
  fit();
  const end = () => { cancelAnimationFrame(raf); removeEventListener("resize", fit); cv.remove(); };
  const go = () => {
    if (went) return;
    went = true; clearTimeout(latest);
    if (still) { cv.style.transition = `opacity ${STILL_FADE_MS}ms ease-out`; cv.style.opacity = "0"; setTimeout(end, STILL_FADE_MS + 50); return; }
    let t0: number | null = null;
    const frame = (now: number) => {
      t0 ??= now;
      const s = (now - t0) / 1000;
      at = BURST + s; ground = 1 - smooth(clamp(s / GROUND_S));
      cv.style.opacity = String(1 - smooth(clamp((s - FADE_AT) / FADE_S)));
      draw();
      if (s >= FADE_AT + FADE_S) return end();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  };
  const latest = setTimeout(go, LATEST_MS);
  return go;
}
