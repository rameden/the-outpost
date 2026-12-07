// Santa's sleigh (sleigh.ts): it crosses the whole window on a path that curves and changes pace but
// never turns back, drops one or two presents inside the window, and each present bounces once,
// sits on the drift a while and goes.
import { expect, test } from "vitest";
import { AHEAD, FADE_MS, GIFT_PX, REST_MS, TEAM_W, TILT, drop, fall, place, plan, shows } from "./sleigh.ts";

const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test("it comes in off one side and goes off the other, always onward, curving and leaning with its path", () => {
  for (let s = 1; s <= 40; s++) {
    const f = plan(1280, 800, seeded(s));
    const xs = Array.from({ length: 101 }, (_, i) => place(f, i / 100));
    expect(xs[0].x * f.dir).toBeLessThanOrEqual((f.dir > 0 ? -TEAM_W : 1280) * f.dir);
    expect(xs[100].x * f.dir).toBeGreaterThanOrEqual((f.dir > 0 ? 1280 : -TEAM_W) * f.dir);
    for (let i = 1; i <= 100; i++) expect((xs[i].x - xs[i - 1].x) * f.dir).toBeGreaterThan(0);
    for (const p of xs) expect([p.y > 0, p.y < 800 * 0.6, Math.abs(p.tilt) <= TILT]).toEqual([true, true, true]);
    // Not a straight line: its height changes along the way, and so does its pace.
    const ys = xs.map((p) => p.y), steps = xs.slice(1).map((p, i) => Math.abs(p.x - xs[i].x));
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(10);
    expect(Math.max(...steps) / Math.min(...steps)).toBeGreaterThan(2);
  }
});

test("one present or two, inside the window, in the order it gets to them", () => {
  const counts = new Set<number>();
  for (let s = 1; s <= 40; s++) {
    const f = plan(1280, 800, seeded(s));
    counts.add(f.drops.length);
    expect(f.paper).toHaveLength(f.drops.length);
    for (const x of f.drops) expect(x > 100 && x < 1180).toBe(true);
    if (f.drops.length === 2) expect((f.drops[1] - f.drops[0]) * f.dir).toBeGreaterThan(0);
  }
  expect([...counts].sort()).toEqual([1, 2]);
});

test("a present falls, bounces once, sits on the drift, then fades away", () => {
  const g = drop({ x: 400, y: 100 }, 1, "#3fa34d");
  const floor = () => 700;
  let t = 0, bounces = 0, wasFalling = true;
  while (g.landed === null && t < 10_000) {
    fall(g, 16, (t += 16), floor);
    if (wasFalling && g.vy < 0 && t > 100) bounces++;
    wasFalling = g.vy >= 0;
  }
  expect(bounces).toBe(1);
  expect(g.y).toBe(700 - GIFT_PX);
  expect(g.x).toBeGreaterThan(400 - GIFT_PX / 2);
  const landed = g.landed!;
  expect(shows(g, landed + REST_MS)).toBe(1);
  expect(shows(g, landed + REST_MS + FADE_MS / 2)).toBeCloseTo(0.5);
  expect(shows(g, landed + REST_MS + FADE_MS)).toBe(0);
});

test("it doesn't drop a present where it would land on the Composer rather than in the snow", () => {
  const composer = [400, 900] as const;
  for (let s = 1; s <= 40; s++) {
    const f = plan(1280, 800, seeded(s), [composer]);
    for (const x of f.drops) {
      const [a, b] = f.dir > 0 ? [x, x + AHEAD] : [x - AHEAD, x];
      expect(b + GIFT_PX < composer[0] || a - GIFT_PX > composer[1]).toBe(true);
    }
  }
});

test("a present carries on no further than AHEAD as it falls", () => {
  const g = drop({ x: 400, y: 100 }, 1, "#3fa34d");
  for (let t = 16; g.landed === null; t += 16) fall(g, 16, t, () => 900);
  expect(g.x + GIFT_PX / 2 - 400).toBeLessThan(AHEAD);
});
