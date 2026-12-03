// How Winter's drift changes: snow lands and rolls into the dips, faster with the crew at work;
// shovels clear it; and an idle camp calls the elves out once it's deep.
import { describe, expect, it } from "vitest";
import { FORT_COLUMNS, FORT_NEEDS, SHOVEL_WHEN, ceilingRows, dig, flakesPerSecond, fortSpots, forts, fresh, fullness, mound, moundCaps, resample, settle, snowfall, wantsShovel } from "./snowpack.ts";

const seeded = (seed: number) => { let n = (seed * 2654435761) % 2147483647 || 1; return () => (n = (n * 48271) % 2147483647) / 2147483647; };

describe("snowpack", () => {
  it("may get deeper as the season goes on", () => {
    expect(ceilingRows(0)).toBe(10);
    expect(ceilingRows(1)).toBe(20);
    expect(ceilingRows(null)).toBe(10);
  });

  it("comes down faster with the crew at work, and faster still for more of them", () => {
    expect(flakesPerSecond(300, 0)).toBe(2);
    expect(flakesPerSecond(300, 1)).toBeGreaterThan(flakesPerSecond(300, 0) * 3);
    expect(flakesPerSecond(300, 3)).toBeGreaterThan(flakesPerSecond(300, 1));
    expect(flakesPerSecond(300, 20)).toBe(flakesPerSecond(300, 1) * 3);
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
    snowfall(deep, 500, [4, 4, 0, 4, 4, 4], seeded(7));
    expect(deep).toEqual([4, 4, 0, 4, 4, 4]);
  });

  it("lies no steeper than a pixel a column once it has built up", () => {
    const h = Array(60).fill(0);
    snowfall(h, 200, Array(60).fill(20), seeded(11));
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
    const quiet = SHOVEL_WHEN.quietMs, again = SHOVEL_WHEN.againMs;
    expect(wantsShovel(0.9, 0, quiet, again)).toBe(true);
    expect(wantsShovel(0.9, 1, quiet, again)).toBe(false);
    expect(wantsShovel(0.9, 0, quiet - 1, again)).toBe(false);
    expect(wantsShovel(0.7, 0, quiet, again)).toBe(false); // not before it's nearly full: the fights come first
    expect(wantsShovel(0.9, 0, quiet, again - 1)).toBe(false);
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
