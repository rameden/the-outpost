// The stars running together into the mark, as a loop with no seam: what the app shows while
// something is starting. A sky of stars winds in round the gold dot, all turning one way, and
// settles in the mark's shape; the stars swell and run together and the mark comes up solid
// through them; it holds, bursts, and its stars are thrown back out to where they began.
//
// This is the one copy the app draws from: the star chart and an outpost's page through
// StarLoop.tsx, the desktop app's starting window through page.ts. The film it comes from,
// docs/films/stars-to-mark.html, is a page of its own that can load nothing, so it keeps a copy by
// hand: change the two together.

export type Rgb = readonly [number, number, number];
export interface StarPalette { bg: Rgb; sky: Rgb; ink: Rgb; dot: Rgb; accent: Rgb; dark: boolean }

// Outpost's own colours (the Camp palette), for a page that has no tokens to read.
export const CAMP_LIGHT: StarPalette = { bg: [245, 239, 228], sky: [234, 220, 196], ink: [20, 35, 63], dot: [185, 122, 18], accent: [158, 92, 12], dark: false };
export const CAMP_DARK: StarPalette = { bg: [19, 17, 15], sky: [20, 35, 63], ink: [243, 237, 224], dot: [217, 152, 43], accent: [240, 166, 64], dark: true };
// The star chart's own night (its .constellation tokens, whatever the theme), for the loop over a launch
// and for the mark the outpost's page picks up from it (arrive.ts): the two have to be the same colours,
// or the screen changes colour as one page hands over to the other.
export const CHART_NIGHT: StarPalette = { bg: [5, 7, 12], sky: [18, 31, 55], ink: [236, 230, 217], dot: [240, 166, 64], accent: [240, 166, 64], dark: true };

/** The way from palette `a` (u = 0) to `b` (u = 1). It counts as dark while it's mostly the dark one's. */
export function mixPalette(a: StarPalette, b: StarPalette, u: number): StarPalette {
  const m = (x: Rgb, y: Rgb): Rgb => [Math.round(x[0] + (y[0] - x[0]) * u), Math.round(x[1] + (y[1] - x[1]) * u), Math.round(x[2] + (y[2] - x[2]) * u)];
  return { bg: m(a.bg, b.bg), sky: m(a.sky, b.sky), ink: m(a.ink, b.ink), dot: m(a.dot, b.dot), accent: m(a.accent, b.accent), dark: u < .5 ? a.dark : b.dark };
}

// LOOP is a whole number of twinkles (2.2s) and of the dot's breaths (2.75s), so both are where they started when it comes round.
export const LOOP = 11;
const K = { fall: 1, hold: 6.6, out: 8.4, rest: 10.8 }; // the mark bursts at K.out; the sky rests from K.rest, through the seam, to K.fall
const FALL = 4.4;                                         // how long the sky takes to wind in
const MID = (K.hold + K.out) / 2;
/** A time at which the mark is whole and still: what to draw when motion is reduced. */
export const MARK_AT = MID;
/** When the mark bursts: the last moment it is whole, and the moment a launch goes on into the outpost (Hub.tsx, arrive.ts). */
export const BURST = K.out;

const PI = Math.PI, TAU = PI * 2;
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const prog = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const smooth = (u: number) => u * u * (3 - 2 * u);
const smoother = (u: number) => u * u * u * (u * (u * 6 - 15) + 10);
const outCubic = (u: number) => 1 - Math.pow(1 - u, 3);
const outBack = (u: number) => 1 + 2.4 * Math.pow(u - 1, 3) + 1.4 * Math.pow(u - 1, 2);
const flare = (t: number, t0: number) => (t < t0 ? 0 : Math.exp(-(t - t0) * 2.6));
function rng(seed: number) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let x = Math.imul(a ^ a >>> 15, 1 | a); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }

// ---- the mark, from the logo kit: thick bands on the left, thin arcs on the right, the dot ----
const MS = 2; // the mark's size, in stage units per logo unit
const BANDS = [[66.5, 90], [42.5, 61.5], [20.5, 37.5]] as const, ARCS = [88.25, 64, 40] as const, MARK_DOT = 15.5 * MS;
/** How big the gold dot is while the sky rests, as the loop starts: what the star chart's sun shrinks to as a launch folds the chart away (Hub.tsx). */
export const STAR_DOT = 4.6;
/** How wide the mark is, in the units the sky is drawn in: fit() sizes the drawing by it. */
const REACH = 660;

/** Where the dot is drawn (x, y, in the box's units) and how big the drawing is (k: box units to one of the sky's). */
export interface MarkPlace { x: number; y: number; k: number }
/** Its place in a `w` by `h` box of its own: the dot a little above the middle, the mark sized to the box. */
export const markPlace = (w: number, h: number): MarkPlace => ({ x: w / 2, y: h * .46, k: Math.min(w, h) / REACH });

// ---- the sky ----
// x, y: its place in the sky (r0, a0 the same, from the dot). r1, a1: its place in the mark, which
// it winds in to, the same way round as every other. rx, ax: where in the mark it is thrown back
// out from, which is some other star's place, the one facing its own part of the sky: the stars are
// lost in the solid mark by then, so the swap is never seen, and each can fly straight out.
// The sky is made the first time it's drawn (or asked about), not when this is loaded: most pages
// that load it never show it.
interface Star { x: number; y: number; s: number; ph: number; r0: number; a0: number; delay: number; r1: number; a1: number; fly: number; rx: number; ax: number }
// 640 you can see, and 900 that are next to nothing out in the sky: they show as they come in, so the mark is thick with stars before it is solid
export const STAR_COUNT = 1540;
let made: Star[] | null = null;
const sky = (): Star[] => (made ??= makeSky());
function makeSky(): Star[] {
  const R = rng(20261120);
  const sky = Array.from({ length: STAR_COUNT }, (_, i) => { const a = R() * TAU, r = Math.sqrt(R()) * 860; return { x: r * Math.cos(a), y: r * Math.sin(a), s: i < 640 ? .5 + R() * R() * 1.3 : .12 + R() * .2, ph: R() * TAU }; });
  const area = BANDS.map((b) => b[1] * b[1] - b[0] * b[0]), sum = area[0] + area[1] + area[2];
  const stars: Star[] = sky.map((p) => {
    const r0 = Math.hypot(p.x, p.y), a0 = Math.atan2(p.y, p.x), left = R() < .68;
    let a1 = (left ? PI / 2 : -PI / 2) + R() * PI;
    while (a1 - a0 < .5) a1 += TAU;
    while (a1 - a0 >= .5 + TAU) a1 -= TAU;
    const fly = 1.7 + R() * .7;
    let r1: number;
    if (left) { let u = R() * sum, b = 0; while (b < 2 && u > area[b]) u -= area[b++]; r1 = Math.sqrt(lerp(BANDS[b][0] * BANDS[b][0], BANDS[b][1] * BANDS[b][1], R())) * MS; }
    else { const u = R() * (ARCS[0] + ARCS[1] + ARCS[2]); r1 = (ARCS[u < ARCS[0] ? 0 : u < ARCS[0] + ARCS[1] ? 1 : 2] + (R() - .5) * 2.6) * MS; }
    return { ...p, r0, a0, delay: .3 * clamp(r0 / 860), r1, a1, fly, rx: 0, ax: 0 };
  });
  const turn = (a: number) => a - TAU * Math.round(a / TAU);
  const from = stars.slice().sort((a, b) => turn(a.a1) - turn(b.a1));
  stars.slice().sort((a, b) => a.a0 - b.a0).forEach((h, i) => { h.rx = from[i].r1; h.ax = h.a0 + turn(from[i].a1 - h.a0); });
  return stars;
}

/** Where star `i` is at `t`, from the dot, and how far it has settled into the mark (0 out in the sky, 1 part of the mark). */
export function starAt(i: number, t: number): [number, number, number] {
  const p = sky()[i];
  if (t <= K.fall || t >= K.rest) return [p.x, p.y, 0];
  if (t < MID) { // falling in, the near stars go first
    const e = smoother(clamp((prog(t, K.fall, K.fall + FALL) - p.delay) / .7)), r = lerp(p.r0, p.r1, e), a = lerp(p.a0, p.a1, e);
    return [r * Math.cos(a), r * Math.sin(a), e];
  }
  // thrown out, they all leave at once, fast, and slow as they reach home
  const e = outCubic(prog(t, K.out, K.out + p.fly)), r = lerp(p.rx, p.r0, e), a = lerp(p.ax, p.a0, e);
  return [r * Math.cos(a), r * Math.sin(a), 1 - e];
}
// How solid the mark is. It is never drawn on: it comes up through the stars lying in its shape, and goes in one burst.
const markA = (t: number) => (t < MID ? smooth(prog(t, K.fall + 3.7, K.fall + 5.5)) : 1 - smooth(prog(t, K.out, K.out + .4)));
// How much of the sky is showing: the stars are still there, lost in the mark, until it is nearly solid.
const starsA = (t: number) => (t < MID ? 1 - smooth(prog(t, K.fall + 4.9, K.fall + 5.6)) : smooth(prog(t, K.out, K.out + .2)));
const skyA = (t: number) => (t < MID ? 1 - smooth(prog(t, K.fall + 3.6, K.fall + 5.4)) : smooth(prog(t, K.out, K.out + 1.1)));

const rgba = (c: Rgb, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${Math.round(clamp(a) * 1000) / 1000})`;

/**
 * One frame: the loop at `t` seconds, in a `w` by `h` box of the context's own units, the dot a little above its middle.
 * `ground` is how much of the page's ground and its sky is drawn under it: less than 1 lets what is under the canvas
 * show through (an outpost's page, as the burst lets it in: arrive.ts). `place` puts the dot and sizes the
 * drawing other than by the box (the mark where the star chart's was on screen, arrive.ts).
 */
export function drawStarLoop(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, pal: StarPalette, ground = 1, place = markPlace(w, h)): void {
  const { k } = place, dark = pal.dark;
  // What of the sky is in the box, from the dot: to the left and right of it, above and below.
  const left = place.x / k, right = (w - place.x) / k, above = place.y / k, below = (h - place.y) / k;
  const disc = (x: number, y: number, r: number) => { ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, TAU); ctx.fill(); };
  // A soft light. On a dark page it glows; on a light one it is a wash of the same colour.
  const glow = (r: number, a: number) => {
    if (a <= .004 || r <= .5) return;
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, rgba(pal.accent, a * (dark ? 1 : .62))); g.addColorStop(.4, rgba(pal.accent, a * (dark ? .34 : .2))); g.addColorStop(1, rgba(pal.accent, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
  };
  ctx.save();
  if (ground < 1) ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = rgba(pal.bg, ground); ctx.fillRect(0, 0, w, h);
  ctx.translate(place.x, place.y); ctx.scale(k, k);

  const amt = skyA(t) * ground;
  if (amt > 0) {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 780);
    g.addColorStop(0, rgba(pal.sky, (dark ? .95 : .8) * amt)); g.addColorStop(.55, rgba(pal.sky, (dark ? .42 : .4) * amt)); g.addColorStop(1, rgba(pal.sky, 0));
    ctx.fillStyle = g; ctx.fillRect(-left, -above, left + right, above + below);
  }

  const sa = starsA(t);
  if (sa > 0) {
    const swell = t < MID ? 1 + 1.5 * markA(t) : 1.6;
    const stars = sky();
    ctx.fillStyle = rgba(pal.ink, (dark ? .8 : .5) * sa); ctx.beginPath();
    for (let i = 0; i < stars.length; i++) {
      const p = starAt(i, t);
      if (p[0] < -left - 4 || p[0] > right + 4 || p[1] < -above - 4 || p[1] > below + 4) continue; // a star at the edge is still partly in
      const s = lerp(stars[i].s * (1 + .28 * Math.sin(TAU * t / 2.2 + stars[i].ph)), 1.15, p[2]) * lerp(1, swell, p[2]);
      ctx.moveTo(p[0] + s, p[1]); ctx.arc(p[0], p[1], s, 0, TAU);
    }
    ctx.fill();
  }

  const ma = markA(t);
  if (ma > 0) {
    const z = MS * (t < K.out ? 1 : lerp(1, 1.08, outCubic(prog(t, K.out, K.out + .4)))); // it holds still until it bursts, and swells a little as it goes
    ctx.save(); ctx.scale(z, z); ctx.globalAlpha = ma; ctx.fillStyle = rgba(pal.ink);
    for (const [ri, ro] of BANDS) { ctx.beginPath(); ctx.arc(0, 0, ro, -PI / 2, PI / 2, true); ctx.arc(0, 0, ri, PI / 2, -PI / 2, false); ctx.closePath(); ctx.fill(); }
    ctx.strokeStyle = rgba(pal.ink); ctx.lineWidth = dark ? 3 : 4;
    ARCS.forEach((rad, n) => {
      ctx.beginPath();
      if (n) ctx.arc(0, 0, rad, -PI / 2, PI / 2);
      else { ctx.arc(0, 0, rad, -PI / 2, -PI * .3); ctx.moveTo(rad * Math.cos(-PI * .2), rad * Math.sin(-PI * .2)); ctx.arc(0, 0, rad, -PI * .2, PI / 2); } // the outer ring leaves a gap, and an outpost sits in it
      ctx.stroke();
    });
    const op = t < MID ? outBack(prog(t, K.fall + 4.6, K.fall + 5.6)) : ma;
    if (op > 0) { ctx.globalAlpha = Math.min(1, ma * 2); ctx.fillStyle = rgba(pal.dot); disc(ARCS[0] * Math.SQRT1_2, -ARCS[0] * Math.SQRT1_2, 9 * op); }
    ctx.restore();
  }

  // The gold dot: a star in the middle of the sky, then the dot of the mark, then a star again.
  const r = t < MID ? lerp(STAR_DOT, MARK_DOT, outBack(prog(t, K.fall + 3.8, K.fall + 5.2))) : t < K.out ? MARK_DOT : lerp(MARK_DOT, STAR_DOT, outCubic(prog(t, K.out, K.out + .45)));
  const lit = t < MID ? 1 - smooth(prog(t, K.fall + 3, K.fall + 4.8)) : smooth(prog(t, K.out + .2, K.out + 1.6));
  const fl = flare(t, K.fall + 4.9), burst = (t - K.out) / .8; // it flares as the mark closes round it, and breathes out once as the mark bursts
  if (burst >= 0 && burst < 1) glow(120 + 200 * outCubic(burst), .3 * (1 - burst) * (1 - burst));
  glow(Math.max(r * 4.3, 26) * (1 + .5 * fl), .62 * (.62 * lit * (1 + .1 * Math.sin(TAU * t / 2.75)) + .14 * fl));
  ctx.fillStyle = rgba(pal.dot); disc(0, 0, r);
  ctx.restore();
}

/**
 * Something waiting to go on through the loop's burst: once `ready` says so, the next time the mark
 * bursts the loop stops on it, whole, and `go` is called (once). The burst itself is drawn where it goes.
 */
export interface Leave { ready: () => boolean; go: () => void }
// With nothing moving (motion reduced, or no canvas), how often a Leave is asked whether it's ready.
const ASK_MS = 100;

/** How far into its rest the loop starts when it comes up over the star chart folded to its dot: the sky winds in sooner. */
export const SOONER = .55;

/**
 * Play the loop on a canvas, filling its box, until the function it returns is called. `palette`
 * is asked each frame, so the colours follow the page. With motion reduced it waits on the mark.
 * `from`: the time in the loop it starts at (seconds); later than 0 but before the sky starts in, its rest is cut short.
 * Where there is no canvas to draw on (a test's page), it draws nothing, and a `leave` goes as soon as it's ready.
 */
export function playStarLoop(canvas: HTMLCanvasElement, palette: () => StarPalette, leave?: Leave, from = 0): () => void {
  let ctx: CanvasRenderingContext2D | null = null;
  try { ctx = canvas.getContext("2d"); } catch { /* a page with no canvas */ }
  const still = !ctx || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  // Nothing moves, so there is no burst to wait for: it goes on the mark as soon as it can.
  let asking: ReturnType<typeof setInterval> | undefined;
  if (still && leave) {
    const ask = () => { if (!leave.ready()) return; clearInterval(asking); asking = undefined; leave.go(); };
    asking = setInterval(ask, ASK_MS);
  }
  if (!ctx) return () => clearInterval(asking);
  const c = ctx;
  let w = 0, h = 0, raf = 0, t0: number | null = null, gone = false, last = 0, held = false;
  const fit = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(1, canvas.clientWidth); h = Math.max(1, canvas.clientHeight);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (still || held) drawStarLoop(c, w, h, held ? BURST : MARK_AT, palette());
  };
  const frame = (now: number) => {
    if (gone) return;
    if (t0 === null) t0 = now;
    let t = ((now - t0) / 1000 + from) % LOOP;
    if (!held && leave && last < BURST && t >= BURST && leave.ready()) { held = true; leave.go(); }
    last = t;
    if (held) t = BURST;
    drawStarLoop(c, w, h, t, palette());
    if (held) return; // it stays on the whole mark: the page it went to bursts it
    raf = requestAnimationFrame(frame);
  };
  const watch = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
  watch?.observe(canvas);
  if (!watch) addEventListener("resize", fit);
  fit();
  if (!still) raf = requestAnimationFrame(frame);
  return () => { gone = true; cancelAnimationFrame(raf); clearInterval(asking); watch?.disconnect(); if (!watch) removeEventListener("resize", fit); };
}
