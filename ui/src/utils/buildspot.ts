// Where a decoration's big build goes in its drift (Winter's igloo camp, New Year's stage), and what
// it stands on. Each build is so many columns wide; this knows nothing else about it, or the page.

// Which columns have nothing over them all the way up (a build's taller than any drift): none of the
// boxes (the Composer's, in page px from the window's left) comes within `margin` px of one.
export function clearColumns(columns: number, px: number, boxes: readonly { left: number; right: number }[], margin = px * 4): boolean[] {
  return Array.from({ length: Math.max(0, columns) }, (_, i) => !boxes.some((b) => (i + 1) * px > b.left - margin && i * px < b.right + margin));
}

// Where a build `wide` columns across goes: the column (its left edge) nearest the middle of the window
// where nothing's above it all along it (clear: per column, true where it's clear all the way up, so
// not under the Composer), keeping `apart` columns off the spans given (the snow forts). null where it
// won't fit.
export function buildSpot(wide: number, clear: readonly boolean[], keepOff: readonly { from: number; to: number }[], apart = 4): number | null {
  const n = clear.length, middle = (n - wide) / 2;
  let best: number | null = null;
  for (let c = 0; c + wide <= n; c++) {
    if (keepOff.some((k) => c < k.to + apart && c + wide > k.from - apart)) continue;
    let ok = true;
    for (let i = c; i < c + wide && ok; i++) ok = clear[i];
    if (ok && (best == null || Math.abs(c - middle) < Math.abs(best - middle))) best = c;
  }
  return best;
}

// The drift a build `wide` columns across stands on, from its left column: the least of it all along it (pixels).
export const buildBase = (wide: number, heights: readonly number[], column: number) => Math.min(...heights.slice(column, column + wide));
