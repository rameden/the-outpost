import { describe, expect, it } from "vitest";
import { CAMP_DARK, drawStarLoop, LOOP, MARK_AT, STAR_COUNT, starAt } from "./starloop.ts";

describe("the star loop", () => {
  it("ends where it starts: every star is home again as it comes round", () => {
    for (let i = 0; i < STAR_COUNT; i += 7) {
      const a = starAt(i, 0), z = starAt(i, LOOP - 0.001);
      expect(z[0]).toBeCloseTo(a[0], 6);
      expect(z[1]).toBeCloseTo(a[1], 6);
      expect(z[2]).toBe(0);
    }
  });

  it("has every star in the mark while the mark holds, and none further out than the mark reaches", () => {
    for (let i = 0; i < STAR_COUNT; i++) {
      const [x, y, settled] = starAt(i, MARK_AT);
      expect(settled).toBe(1);
      expect(Math.hypot(x, y)).toBeLessThan(185);
    }
  });

  it("throws each star out from near its own side of the mark, not round it", () => {
    let far = 0;
    for (let i = 0; i < STAR_COUNT; i++) {
      const from = starAt(i, 8.4), home = starAt(i, 0);
      const turn = Math.abs(Math.atan2(from[1], from[0]) - Math.atan2(home[1], home[0]));
      if (Math.min(turn, Math.PI * 2 - turn) > 1) far++;
    }
    expect(far).toBe(0);
  });

  it("draws a frame at any time without leaving the context changed", () => {
    let depth = 0;
    const ctx = new Proxy({}, {
      get: (_, k) => k === "save" ? () => { depth++; } : k === "restore" ? () => { depth--; } : k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {},
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    for (let t = 0; t < LOOP; t += 0.37) drawStarLoop(ctx, 520, 400, t, CAMP_DARK);
    expect(depth).toBe(0);
  });
});
