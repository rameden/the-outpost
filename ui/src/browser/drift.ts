// The sky behind the browser's empty screen (BrowserEmpty.tsx): a field of stars drifting slowly
// sideways, each twinkling at its own pace, with two small constellations picked out in the
// accent's dashed lines. The stars come from a fixed seed, so the sky is the same every time.

export type DriftStar = { x: number; y: number; z: number; phase: number }; // x, y in 0..1; z is nearness, 0.2..1

// A small seeded random (Park–Miller), so the field is the same sky each time it's drawn.
export function driftStars(count = 140, seed = 7): DriftStar[] {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () => ({ x: rnd(), y: rnd(), z: 0.2 + rnd() * 0.8, phase: rnd() * Math.PI * 2 }));
}

// The two constellations, in 0..1 of the sky: one up on the left, one low on the right, clear of the middle where the mark and the words sit.
export const CONSTELLATIONS: [number, number][][] = [
  [[0.12, 0.2], [0.21, 0.13], [0.3, 0.21], [0.24, 0.31], [0.12, 0.2]],
  [[0.74, 0.86], [0.81, 0.79], [0.9, 0.85], [0.85, 0.94]],
];

/** Where a star is at time `t` (ms): it drifts right, the nearer ones faster, and wraps round. */
export function starAt(s: DriftStar, t: number, w: number, h: number): { x: number; y: number } {
  return { x: ((s.x + t * 0.000006 * s.z) % 1) * w, y: s.y * h };
}

/** One frame of the sky on `cx`, `w` by `h` CSS pixels: `ink` for the stars, `accent` for the constellations. */
export function drawDrift(cx: CanvasRenderingContext2D, stars: DriftStar[], t: number, w: number, h: number, ink: string, accent: string): void {
  cx.clearRect(0, 0, w, h);
  cx.fillStyle = ink;
  for (const s of stars) {
    const p = starAt(s, t, w, h);
    cx.globalAlpha = 0.2 + 0.5 * s.z * (0.6 + 0.4 * Math.sin(t * 0.0012 + s.phase));
    cx.beginPath(); cx.arc(p.x, p.y, 0.5 + s.z * 1.1, 0, Math.PI * 2); cx.fill();
  }
  cx.strokeStyle = accent; cx.fillStyle = accent; cx.lineWidth = 1;
  for (const line of CONSTELLATIONS) {
    cx.globalAlpha = 0.45; cx.setLineDash([2, 4]);
    cx.beginPath();
    line.forEach(([x, y], i) => (i ? cx.lineTo(x * w, y * h) : cx.moveTo(x * w, y * h)));
    cx.stroke();
    cx.setLineDash([]); cx.globalAlpha = 0.9;
    for (const [x, y] of line) { cx.beginPath(); cx.arc(x * w, y * h, 1.8, 0, Math.PI * 2); cx.fill(); }
  }
  cx.globalAlpha = 1;
}
