// A bank of snow rolled into a ball by the pointer (Winter's, on the Composer's box): what's taken
// is in the ball, what a ball puts back is no more than it had, and none of it goes over the caps.
import { describe, expect, it } from "vitest";
import { PACKED, ballCells, bankCaps, bankRows, inSnow, leaving, put, radius, reach, roll, slump, take, type Ball, type Hand, type Lying } from "./touch.ts";

const seeded = (seed: number) => { let n = (seed * 2654435761) % 2147483647 || 1; return () => (n = (n * 48271) % 2147483647) / 2147483647; };
const PX = 3, MOST = 9;
const sum = (h: readonly number[]) => h.reduce((a, b) => a + b, 0);
const hand = (l: Lying, rand: () => number = Math.random): Hand => ({ take: (x, reach, keep) => take(l, x, reach, keep), put: (column, count) => put(l, column, count, rand) });
const lying = (heights: number[], over: Partial<Lying> = {}): Lying => ({ heights, caps: heights.map(() => 12), px: PX, ...over });

describe("the bank", () => {
  it("may get deeper as the season goes on", () => {
    expect(bankRows(0, [2, 6])).toBe(2);
    expect(bankRows(0.5, [2, 6])).toBe(4);
    expect(bankRows(1, [2, 6])).toBe(6);
    expect(bankRows(null, [2, 6])).toBe(2);
  });

  it("rises and falls along the box, and falls away to a pixel at each end", () => {
    const caps = bankCaps(200, 6);
    expect(caps).toHaveLength(200);
    expect([caps[0], caps[1], caps[199], caps[198]]).toEqual([1, 2, 1, 2]);
    expect(Math.max(...caps)).toBe(6);
    expect(Math.min(...caps.slice(6, 194))).toBeGreaterThanOrEqual(3);
    expect(bankCaps(0, 6)).toEqual([]);
  });

  it("a point is in the snow when it's under its top at that column", () => {
    const h = [4, 0, 2];
    expect(inSnow(h, PX, 1, 11)).toBe(true);
    expect(inSnow(h, PX, 1, 12)).toBe(false);
    expect(inSnow(h, PX, 4, 1)).toBe(false); // bare there
    expect(inSnow(h, PX, 7, 5)).toBe(true);
    expect(inSnow(h, PX, 7, -1)).toBe(false); // under the edge it lies on
    expect(inSnow(h, PX, -2, 1)).toBe(false);
    expect(inSnow(h, PX, 40, 1)).toBe(false);
  });

  it("takes what lies within reach, down to what's to be kept", () => {
    const h = [5, 5, 5, 5, 5, 5, 5];
    expect(take(lying(h), 10, 6)).toBe(25);
    expect(h).toEqual([5, 0, 0, 0, 0, 0, 5]);
    const kept = [5, 5, 5];
    expect(take(lying(kept), 4, 3, 2)).toBe(9);
    expect(kept).toEqual([2, 2, 2]);
  });

  it("puts back under the caps, as far along as it takes to find room", () => {
    const h = Array<number>(60).fill(0);
    const caps = h.map((_, i) => (i < 40 ? 0 : 3));
    expect(put(lying(h, { caps }), 2, 30, seeded(1))).toBe(30);
    expect(sum(h)).toBe(30);
    expect(h.every((n, i) => n <= caps[i])).toBe(true);
    // A bank with no room anywhere turns it away.
    const full = [2, 2, 2];
    expect(put(lying(full, { caps: [2, 2, 2] }), 1, 5)).toBe(0);
    expect(full).toEqual([2, 2, 2]);
  });
});

describe("a ball rolled out of it", () => {
  it("has in it just what was taken, and leaves the ground bare behind", () => {
    const h = Array.from({ length: 80 }, (_, i) => 3 + (i % 5));
    const before = sum(h), ball: Ball = { x: 30, mass: 0, turned: 0 };
    let took = 0;
    for (const to of [33, 41, 90, 150]) took += roll(ball, to, hand(lying(h)), MOST, PX);
    expect(took).toBeGreaterThan(0);
    expect(ball.mass).toBe(took);
    expect(sum(h)).toBe(before - took);
    expect(h.slice(10, 50).every((n) => n === 0)).toBe(true);
    expect(ball.x).toBe(150);
    expect(ball.turned).toBe(120);
  });

  it("a quick pointer leaves no column behind it", () => {
    const h = Array<number>(200).fill(2), ball: Ball = { x: 9, mass: 0, turned: 0 };
    roll(ball, 540, hand(lying(h)), MOST, PX);
    expect(h.slice(3, 180).every((n) => n === 0)).toBe(true);
    // Back the other way it takes what it missed at its start.
    roll(ball, 0, hand(lying(h)), MOST, PX);
    expect(h.slice(0, 180).every((n) => n === 0)).toBe(true);
    expect(ball.mass).toBe(400 - sum(h));
  });

  it("grows with what's in it, up to the pack's most", () => {
    expect(radius(0, MOST)).toBe(0);
    expect(radius(1, MOST)).toBe(1);
    expect(radius(400, MOST)).toBeGreaterThan(radius(100, MOST));
    expect(radius(1e6, MOST)).toBe(MOST);
    expect(radius(Math.PI * PACKED * 25, MOST)).toBeCloseTo(5);
    expect(reach(0, MOST, PX)).toBeGreaterThan(PX);
    expect(reach(1e6, MOST, PX)).toBe(MOST * PX);
  });

  it("let go, sinks back where it stands and puts back no more than it had", () => {
    const h = Array.from({ length: 120 }, (_, i) => 2 + (i % 7)), caps = h.map(() => 14);
    const before = sum(h), l = lying(h, { caps }), ball: Ball = { x: 12, mass: 0, turned: 0 };
    roll(ball, 240, hand(l, seeded(3)), MOST, PX);
    const had = ball.mass;
    // A share of it first, as it sinks, then the rest.
    const first = slump(ball, hand(l, seeded(3)), PX, 40);
    expect(first).toBe(40);
    expect(ball.mass).toBe(had - 40);
    const rest = slump(ball, hand(l, seeded(3)), PX);
    expect(first + rest).toBeLessThanOrEqual(had);
    expect(first + rest).toBe(had); // (there was room for all of it: it came from here)
    expect(ball.mass).toBe(0);
    expect(sum(h)).toBe(before);
    expect(h.every((n, i) => n <= caps[i])).toBe(true);
    expect(h[80]).toBeGreaterThan(0); // heaped where it stood
  });

  it("with no room left for all of it, keeps what didn't fit", () => {
    const h = [0, 0, 0, 0], ball: Ball = { x: 5, mass: 30, turned: 0 };
    expect(slump(ball, hand(lying(h, { caps: [2, 2, 2, 2] })), PX)).toBe(8);
    expect(ball.mass).toBe(22);
  });

  it("rolled up against an end of the bank it goes on off it", () => {
    const ball: Ball = { x: 12, mass: Math.PI * PACKED * 36, turned: 0 }; // 6 pixels in radius: 18 px
    expect(leaving(ball, 40, 900, MOST, PX)).toBe(-1);
    expect(leaving(ball, 10, 900, MOST, PX)).toBe(0); // headed back in
    expect(leaving({ ...ball, x: 400 }, 300, 900, MOST, PX)).toBe(0);
    expect(leaving({ ...ball, x: 890 }, 880, 900, MOST, PX)).toBe(1);
  });
});

describe("a ball as it's drawn", () => {
  it("is round, in the drift's pixels, with its edge where the light catches it", () => {
    const { left, cells, rows } = ballCells({ x: 300, mass: Math.PI * PACKED * 16, turned: 0 }, MOST, PX);
    expect(cells).toBe(8);
    expect(left).toBe(96);
    expect(rows).toHaveLength(8);
    expect(rows[0]).toBe("..llll..");
    expect(rows[3][0]).toBe("l");
    expect(rows[3][1]).toBe("X");
    // The same from either side.
    for (const row of rows.filter((r) => !/l[X]+l[X]+l/.test(r))) expect([...row].reverse().join("").replace(/l/g, "X")).toBe(row.replace(/l/g, "X"));
  });

  it("holds its shape as it rolls a pixel's width, and its marks go round", () => {
    const at = (x: number, turned: number) => ballCells({ x, mass: Math.PI * PACKED * 36, turned }, MOST, PX);
    const outline = (rows: string[]) => rows.map((r) => r.replace(/[lX]/g, "#"));
    expect(outline(at(301, 1).rows)).toEqual(outline(at(300, 0).rows));
    expect(at(303, 3).left).toBe(at(300, 0).left + 1);
    expect(at(300, 30).rows).not.toEqual(at(300, 0).rows);
  });

  it("a small one is a block or two", () => {
    expect(ballCells({ x: 30, mass: 6, turned: 0 }, MOST, PX)).toEqual({ left: 9, cells: 2, rows: ["ll", "XX"] });
    expect(ballCells({ x: 30, mass: 0, turned: 0 }, MOST, PX).rows).toEqual([]);
  });
});
