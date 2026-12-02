import { describe, expect, it } from "vitest";
import { capRows, columnsPath, driftRows, floors, keepClear, seasonProgress, skyline, snowDepth } from "./snowdrift.ts";

const on = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);

describe("snowDepth", () => {
  it("is 0 on the first of December and 1 on the sixth of January", () => {
    expect(snowDepth(on(2026, 12, 1))).toBe(0);
    expect(snowDepth(on(2027, 1, 6))).toBe(1);
  });

  it("goes up a day at a time across New Year", () => {
    const days = [on(2026, 12, 1), on(2026, 12, 2), on(2026, 12, 31), on(2027, 1, 1), on(2027, 1, 6)].map((d) => snowDepth(d)!);
    expect(days[1]).toBeCloseTo(1 / 36);
    expect(days[2]).toBeCloseTo(30 / 36);
    expect(days[3]).toBeCloseTo(31 / 36);
    for (let i = 1; i < days.length; i++) expect(days[i]).toBeGreaterThan(days[i - 1]);
  });

  it("is the same at any time of the day", () => {
    expect(snowDepth(on(2026, 12, 15, 0))).toBe(snowDepth(on(2026, 12, 15, 23)));
  });

  it("is null outside Winter", () => {
    expect(snowDepth(on(2026, 11, 30))).toBeNull();
    expect(snowDepth(on(2027, 1, 7))).toBeNull();
    expect(snowDepth(on(2026, 7, 4))).toBeNull();
  });

  it("counts a leap year's Winter the same way", () => {
    expect(snowDepth(on(2027, 12, 1))).toBe(0);
    expect(snowDepth(on(2028, 1, 6))).toBe(1);
  });
});

describe("seasonProgress", () => {
  it("works for a season inside one year, and has nothing for one with no dates", () => {
    const s = { id: "x", name: "X", about: "", from: "03-01", to: "03-11", effect: null, lights: false };
    expect(seasonProgress(s, on(2026, 3, 6))).toBeCloseTo(0.5);
    expect(seasonProgress(s, on(2026, 3, 12))).toBeNull();
    expect(seasonProgress({ ...s, from: undefined, to: undefined }, on(2026, 3, 6))).toBeNull();
  });
});

describe("the drift's shape", () => {
  it("is a dusting on the first day (and out of season) and deepest at the end", () => {
    expect(driftRows(0)).toBe(1);
    expect(driftRows(null)).toBe(1);
    expect(driftRows(1)).toBe(8);
    expect(capRows(0)).toBe(1);
    expect(capRows(1)).toBe(3);
    expect(driftRows(0.5)).toBeGreaterThan(driftRows(0.2));
  });

  it("drifts and dips but stays between one pixel and the depth, the same every time", () => {
    const a = skyline(400, 8);
    expect(a).toEqual(skyline(400, 8));
    expect(Math.min(...a)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...a)).toBeLessThanOrEqual(8);
    expect(new Set(a).size).toBeGreaterThan(2);
    expect(new Set(skyline(400, 1))).toEqual(new Set([1]));
    // Steps of no more than a pixel from one column to the next.
    for (let i = 1; i < a.length; i++) expect(Math.abs(a[i] - a[i - 1])).toBeLessThanOrEqual(1);
  });

  it("keeps below the Composer's box", () => {
    const heights = Array(20).fill(8); // 60 px wide, 24 px deep
    const kept = keepClear(heights, 3, [{ left: 21, right: 39, above: 16 }], 0);
    expect(kept.slice(0, 7)).toEqual(Array(7).fill(8));
    expect(kept.slice(7, 13)).toEqual(Array(6).fill(5)); // 15 px, under the box's bottom at 16
    expect(kept.slice(13)).toEqual(Array(7).fill(8));
    expect(keepClear([8], 3, [{ left: 0, right: 3, above: 0 }])).toEqual([0]);
  });

  it("draws a column as a square-cornered box", () => {
    expect(columnsPath([2, 0, 1], 3, 24)).toBe("M0 18h3v6h-3zM6 21h3v3h-3z");
    expect(columnsPath([2], 3, 24, true)).toBe("M0 18h3v3h-3z");
    expect(columnsPath([2], 2, 0, true, true)).toBe("M0 2h2v2h-2z");
  });

  it("settles on a rail along the bottom instead of covering it", () => {
    // A rail 29 px tall under the first 30 px of a 60 px window.
    const under = floors(20, 3, [{ left: 0, right: 30, top: 29 }]);
    expect(under).toEqual([...Array(10).fill(29), ...Array(10).fill(0)]);
    // Standing on it, a column's foot is the rail's top.
    expect(columnsPath([2, 2], 3, 53, false, false, [29, 0])).toBe("M0 18h3v6h-3zM3 47h3v6h-3z");
    // A box's bottom is still kept clear, counted from the rail's top: 40 px up is 11 above it.
    expect(keepClear([8, 8], 3, [{ left: 0, right: 6, above: 40 }], 0, [29, 0])).toEqual([3, 8]);
  });
});
