// What falls through the haze: as many flecks as the look says, in its colours, coming back in at
// the top once they've fallen out of the bottom; none for a look with no fall.
import { expect, test } from "vitest";
import { moveFall, newFall } from "./draw.ts";
import { CAMP, PIXEL, type Look } from "./looks.ts";

const snowy: Look = { ...CAMP, fall: { colors: ["#abc", "#def"], count: 12, speed: 40, sway: 10 } };

test("a look with no fall has nothing falling", () => {
  expect(newFall(CAMP, 800, 600)).toEqual([]);
});

test("a look's fall is its count of flecks, in its colours, across the window", () => {
  const flakes = newFall(snowy, 800, 600);
  expect(flakes).toHaveLength(12);
  for (const k of flakes) {
    expect(["#abc", "#def"]).toContain(k.color);
    expect(k.x).toBeGreaterThanOrEqual(0);
    expect(k.x).toBeLessThanOrEqual(800);
    expect(k.y).toBeGreaterThanOrEqual(0);
    expect(k.y).toBeLessThanOrEqual(600);
    expect([PIXEL, 2 * PIXEL]).toContain(k.size);
    expect(k.vy).toBeGreaterThan(0);
  }
});

test("flecks fall, and come back in at the top", () => {
  const flakes = newFall(snowy, 800, 600, () => 0.5);
  const y = flakes[0].y;
  moveFall(flakes, 0.5, 800, 600);
  expect(flakes[0].y).toBeGreaterThan(y);
  flakes[0].y = 700;
  moveFall(flakes, 0.01, 800, 600, () => 0.25);
  expect(flakes[0].y).toBeLessThan(0);
  expect(flakes[0].x).toBe(200);
});
