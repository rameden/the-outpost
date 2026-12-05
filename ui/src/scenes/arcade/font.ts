// The arcade's lettering (Stack.tsx's calls: DOUBLE, TETRIS!, GAME OVER...): three pixels wide and
// five high, each row of a letter three bits, its left pixel the highest. Anything not here is a space.

const GLYPHS: Readonly<Record<string, readonly number[]>> = {
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [3, 4, 4, 4, 3], D: [6, 5, 5, 5, 6], E: [7, 4, 6, 4, 7],
  F: [7, 4, 6, 4, 4], G: [3, 4, 5, 5, 3], H: [5, 5, 7, 5, 5], I: [7, 2, 2, 2, 7], J: [1, 1, 1, 5, 2],
  K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7], M: [5, 7, 7, 5, 5], N: [6, 5, 5, 5, 5], O: [2, 5, 5, 5, 2],
  P: [6, 5, 6, 4, 4], Q: [2, 5, 5, 6, 3], R: [6, 5, 6, 5, 5], S: [3, 4, 2, 1, 6], T: [7, 2, 2, 2, 2],
  U: [5, 5, 5, 5, 7], V: [5, 5, 5, 5, 2], W: [5, 5, 7, 7, 5], X: [5, 5, 2, 5, 5], Y: [5, 5, 2, 2, 2],
  Z: [7, 1, 2, 4, 7],
  0: [7, 5, 5, 5, 7], 1: [2, 6, 2, 2, 7], 2: [6, 1, 2, 4, 7], 3: [6, 1, 2, 1, 6], 4: [5, 5, 7, 1, 1],
  5: [7, 4, 6, 1, 6], 6: [3, 4, 6, 5, 2], 7: [7, 1, 2, 2, 2], 8: [2, 5, 2, 5, 2], 9: [2, 5, 3, 1, 6],
  "+": [0, 2, 7, 2, 0], "-": [0, 0, 7, 0, 0], "!": [2, 2, 2, 0, 2], ",": [0, 0, 0, 2, 4], ".": [0, 0, 0, 0, 2],
};
const BLANK = [0, 0, 0, 0, 0] as const;

export const GLYPH_W = 3, GLYPH_H = 5, GLYPH_GAP = 1;

// How wide a line of it is, in its pixels.
export const textWidth = (text: string) => (text.length ? text.length * (GLYPH_W + GLYPH_GAP) - GLYPH_GAP : 0);

// Its pixels, as [x, y] from its top-left, in its own pixels.
export function textPixels(text: string): [number, number][] {
  const out: [number, number][] = [];
  [...text.toUpperCase()].forEach((ch, i) => {
    (GLYPHS[ch] ?? BLANK).forEach((bits, y) => {
      for (let x = 0; x < GLYPH_W; x++) if (bits & (1 << (GLYPH_W - 1 - x))) out.push([i * (GLYPH_W + GLYPH_GAP) + x, y]);
    });
  });
  return out;
}
