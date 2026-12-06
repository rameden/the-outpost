// How a scene's drift changes (Winter's snow, say): it lands and rolls into the dips, faster with the
// crew at work; shovels clear it; and an idle camp calls the visitors out once it's deep.
import { describe, expect, it } from "vitest";
import { CLEAR_WHEN, FORT_COLUMNS, FORT_NEEDS, ceilingRows, dig, fall, fallPerSecond, fortSpots, forts, fresh, fullness, heap, mound, moundCaps, rake, rakeAll, resample, settle, settleAt, together, wantsClearing } from "./drift.ts";

const seeded = (seed: number) => { let n = (seed * 2654435761) % 2147483647 || 1; return () => (n = (n * 48271) % 2147483647) / 2147483647; };

describe("drift", () => {
  it("may get deeper as the season goes on", () => {
    expect(ceilingRows(0)).toBe(10);
    expect(ceilingRows(1)).toBe(20);
    expect(ceilingRows(null)).toBe(10);
  });

  it("comes down faster with the crew at work, and faster still for more of them", () => {
    expect(fallPerSecond(300, 0)).toBe(2);
    expect(fallPerSecond(300, 1)).toBeGreaterThan(fallPerSecond(300, 0) * 3);
    expect(fallPerSecond(300, 3)).toBeGreaterThan(fallPerSecond(300, 1));
    expect(fallPerSecond(300, 20)).toBe(fallPerSecond(300, 1) * 3);
  });

  it("rolls into a dip rather than piling up on a peak", () => {
    const h = [0, 1, 2, 1, 1];
    expect(settle(h, 2, [9, 9, 9, 9, 9], () => 0)).toBe(true);
    expect(h).toEqual([1, 1, 2, 1, 1]);
    // A lower neighbour that's full (under the Composer) is passed over.
    const by = [3, 3, 0];
    expect(settle(by, 1, [9, 9, 0])).toBe(true);
    expect(by).toEqual([3, 4, 0]);
  });

  it("never goes over a column's cap", () => {
    const h = [3, 3, 3];
    expect(settle(h, 1, [3, 3, 3])).toBe(false);
    expect(h).toEqual([3, 3, 3]);
    const deep = [0, 0, 0, 0, 0, 0];
    fall(deep, 500, [4, 4, 0, 4, 4, 4], seeded(7));
    expect(deep).toEqual([4, 4, 0, 4, 4, 4]);
  });

  it("lies no steeper than a pixel a column once it has built up", () => {
    const h = Array(60).fill(0);
    fall(h, 200, Array(60).fill(20), seeded(11));
    for (let i = 1; i < h.length; i++) expect(Math.abs(h[i] - h[i - 1])).toBeLessThanOrEqual(1);
  });

  it("is carried on, or cut off, for a window of another width", () => {
    expect(resample([1, 2, 3], 5)).toEqual([1, 2, 3, 3, 3]);
    expect(resample([1, 2, 3], 2)).toEqual([1, 2]);
    expect(resample([], 2)).toEqual([0, 0]);
  });

  it("is dug out around a shovel", () => {
    const h = Array(10).fill(5);
    expect(dig(h, 3, 15, 4)).toBe(20); // x 11 to 19: columns 3 to 6
    expect(h).toEqual([5, 5, 5, 0, 0, 0, 0, 5, 5, 5]);
  });

  it("knows how full it is, leaving out columns with no room", () => {
    expect(fullness([2, 4, 9], [4, 4, 0])).toBe(0.75);
    expect(fullness([], [])).toBe(0);
  });

  it("calls the elves out only when the camp's been quiet, the drift's deep, and not straight after the last", () => {
    const quiet = CLEAR_WHEN.quietMs, again = CLEAR_WHEN.againMs;
    expect(wantsClearing(0.9, 0, quiet, again)).toBe(true);
    expect(wantsClearing(0.9, 1, quiet, again)).toBe(false);
    expect(wantsClearing(0.9, 0, quiet - 1, again)).toBe(false);
    expect(wantsClearing(0.7, 0, quiet, again)).toBe(false); // not before it's nearly full: the fights come first
    expect(wantsClearing(0.9, 0, quiet, again - 1)).toBe(false);
  });

  it("builds into mounds: full depth on top of one, a third of it in the dips", () => {
    const caps = moundCaps(400, 20);
    expect(Math.max(...caps)).toBeGreaterThanOrEqual(19);
    expect(Math.min(...caps)).toBeLessThanOrEqual(8);
    // Several tops along a window this wide, not one long swell.
    const tops = caps.filter((c, i) => i > 0 && i < caps.length - 1 && c >= caps[i - 1] && c > caps[i + 1] && mound(i) > 0.7).length;
    expect(tops).toBeGreaterThanOrEqual(4);
    // A fresh drift has their shape, lower down.
    const f = fresh(400, 20);
    expect(Math.max(...f)).toBe(6);
    expect(f.every((h, i) => h <= caps[i])).toBe(true);
  });

  it("puts a snow fort in each half, facing the other, where there's room", () => {
    const caps = moundCaps(400, 20);
    const [left, right] = fortSpots(caps);
    expect(left).toMatchObject({ faces: 1 });
    expect(right).toMatchObject({ faces: -1 });
    expect(left!.column).toBeLessThan(200 - FORT_COLUMNS);
    expect(right!.column).toBeGreaterThan(200);
    // No room (all under the Composer, say): no fort.
    expect(fortSpots(Array(400).fill(FORT_NEEDS - 1))).toEqual([null, null]);
  });

  it("stands a fort only where the snow all along it is deep enough, on the snow under it", () => {
    const spots = [{ column: 2, faces: 1 as const }, { column: 20, faces: -1 as const }];
    const h = Array(40).fill(FORT_NEEDS + 2);
    expect(forts(h, spots)).toEqual([{ column: 2, faces: 1, base: FORT_NEEDS + 2 }, { column: 20, faces: -1, base: FORT_NEEDS + 2 }]);
    h[5] = FORT_NEEDS - 1; // dug through
    expect(forts(h, spots).map((f) => f.column)).toEqual([20]);
    expect(forts(h, [null, null])).toEqual([]);
  });

});

// A pack that gathers (Autumn's leaves): a thin layer lying, raked together into piles.
describe("gathered into piles", () => {
  const sum = (a: readonly number[]) => a.reduce((n, h) => n + h, 0);
  it("says where a pixel settled, or -1 where it couldn't", () => {
    const h = [3, 1, 3];
    expect(settleAt(h, 0, [9, 9, 9], seeded(1))).toBe(1);
    expect(settleAt([2], 0, [2])).toBe(-1);
  });

  it("heaps what's raked into one pile, no steeper than a pixel a column, on what's lying", () => {
    const layer = Array(40).fill(1), piles = Array(40).fill(0), caps = Array(40).fill(20);
    expect(heap(piles, layer, 20, 49, caps, seeded(2))).toBe(49);
    expect(sum(piles)).toBe(49);
    const drawn = together(layer, piles);
    expect(Math.max(...drawn)).toBe(drawn[20]);
    for (let i = 1; i < drawn.length; i++) expect(Math.abs(drawn[i] - drawn[i - 1])).toBeLessThanOrEqual(1);
    expect(piles.slice(0, 10).every((p) => p === 0) && piles.slice(31).every((p) => p === 0)).toBe(true); // one heap, not spread along the window
  });

  it("heaps no higher than the caps, and stops once nothing more fits", () => {
    const piles = Array(5).fill(0);
    expect(heap(piles, Array(5).fill(0), 2, 50, Array(5).fill(2), seeded(3))).toBe(10);
    expect(piles).toEqual([2, 2, 2, 2, 2]);
  });

  it("raking takes the layer up where it goes, and leaves it in a heap once it's carrying a load", () => {
    const layer = Array(60).fill(2), piles = Array(60).fill(0), caps = Array(60).fill(20);
    let carried = rake(layer, piles, 3, 30, 6, 0, 40, caps, false, seeded(4)); // 5 columns, 10 pixels: not a load yet
    expect(carried).toBe(10);
    expect(layer.slice(8, 13)).toEqual([0, 0, 0, 0, 0]);
    expect(sum(piles)).toBe(0);
    for (let x = 45; x <= 120 && sum(piles) === 0; x += 3) carried = rake(layer, piles, 3, x, 6, carried, 40, caps, false, seeded(5));
    expect(sum(piles)).toBeGreaterThanOrEqual(40);
    // Done: what it still carries goes in a heap where it is, and none of it's lost or made.
    const lying = sum(layer), heaped = sum(piles);
    expect(rake(layer, piles, 3, 150, 6, carried, 40, caps, true, seeded(6))).toBe(0);
    expect(sum(piles) + sum(layer)).toBe(heaped + lying + carried - 0);
  });

  it("the piles aren't raked up again: only what's lying is", () => {
    const layer = Array(20).fill(0), piles = Array(20).fill(0);
    piles[10] = 5;
    expect(rake(layer, piles, 3, 30, 9, 0, 40, Array(20).fill(20))).toBe(0);
    expect(piles[10]).toBe(5);
  });

  it("raked all at once, the layer's gone and it's in distinct piles, the ground bare between them", () => {
    const n = 400, layer = Array(n).fill(2), piles = Array(n).fill(0), caps = Array(n).fill(20);
    rakeAll(layer, piles, 3, 15, 90, caps, seeded(7));
    expect(layer.every((h) => h === 0)).toBe(true);
    // Runs of pile with bare ground between.
    const heaps = piles.reduce((runs, p, i) => runs + (p > 0 && !(piles[i - 1] > 0) ? 1 : 0), 0);
    expect(heaps).toBeGreaterThanOrEqual(6);
    expect(sum(piles)).toBeGreaterThan(n * 2 * 0.8); // most of it gathered, little lost at the edges
    expect(Math.max(...piles)).toBeGreaterThanOrEqual(8);
  });
});
