// Descent's rules: steering and speed, the hop, crashes, moguls and flags, the score, and the slope laid out from a seed.
import { expect, test } from "vitest";
import {
  ANGLES, BEHIND, CRASH_LASTS, DENSITY, FLAG_POINTS, GATE, GLIDE, HOP_COOL, KINDS, MARK_EVERY, MOGUL_SLOW, PLOUGH, PX_PER_M, RIDER,
  SKIER_ROAM, START_CLEAR, STEER_DELAY, STEER_REPEAT, STEP_ACROSS, STOPPED, TOP_SPEED, TUCK, TUCK_STEER,
  boxesOf, densityAt, layOut, newGame, newObstacle, riderOnScreen, step, toScreen,
  type Field, type Game, type Input, type Kind, type Obstacle, type SlopeEvent,
} from "./slope.ts";

const field: Field = { width: 700, height: 900 };
const still: Input = { x: 0, y: 0, hop: false };
const run = (g: Game, input: Partial<Input>, seconds: number, f = field): SlopeEvent[] => {
  const events: SlopeEvent[] = [];
  for (let i = 0, n = Math.max(1, Math.round(seconds * 60)); i < n; i++) events.push(...step(g, { ...still, ...input }, 1 / 60, f));
  return events;
};
const frame = (g: Game, input: Partial<Input> = {}) => run(g, input, 1 / 60);
const of = <T extends SlopeEvent["type"]>(events: SlopeEvent[], type: T) => events.filter((e): e is Extract<SlopeEvent, { type: T }> => e.type === type);
// A run on an empty slope: nothing laid (and nothing more to come), so each test has only what it puts down.
const empty = (speed = 0): Game => {
  const g = newGame(1, field);
  g.things = [];
  g.laid = 1e9;
  g.rider.speed = speed;
  return g;
};
let ids = 1000;
const put = (g: Game, kind: Kind, x: number, y: number): Obstacle => {
  const o = newObstacle(kind, x, y, ids++);
  g.things.push(o);
  return o;
};
// Skis a fresh run down the slope by moving the rider straight on (no steering, no hitting
// anything), laying out as it goes: everything that was ever on the slope, and the most at once.
const ski = (g: Game, metres: number, f = field) => {
  const all = new Map<number, Obstacle>();
  let most = 0;
  for (; g.rider.y <= metres * PX_PER_M; g.rider.y += 200) {
    layOut(g, f);
    for (const o of g.things) all.set(o.id, o);
    most = Math.max(most, g.things.length);
  }
  return { all: [...all.values()], most };
};

// ---------- Speed ----------

test("speed settles by angle: fastest straight down, slower across, stopped sideways", () => {
  const settled = (angle: number) => {
    const g = empty();
    g.rider.angle = angle;
    run(g, {}, 6);
    return g;
  };
  for (let a = -ANGLES; a <= ANGLES; a++) expect(settled(a).rider.speed).toBeCloseTo(TOP_SPEED * GLIDE[Math.abs(a)], 0);
  expect(GLIDE[0]).toBe(1);
  expect(GLIDE[3]).toBe(0);
  expect([...GLIDE].sort((a, b) => b - a)).toEqual(GLIDE); // each step across is slower
  // Left goes left, right goes right, and down is down.
  const left = settled(-1), right = settled(1), down = settled(0);
  expect(left.rider.x).toBeLessThan(field.width / 2);
  expect(right.rider.x).toBeGreaterThan(field.width / 2);
  expect(down.rider.x).toBe(field.width / 2);
  expect(down.rider.y).toBeGreaterThan(left.rider.y);
  // And it eases there, rather than jumping.
  const g = empty();
  run(g, {}, 0.3);
  expect(g.rider.speed).toBeGreaterThan(0);
  expect(g.rider.speed).toBeLessThan(TOP_SPEED * 0.6);
});

test("a tuck goes faster than the top speed, and a snowplough brakes", () => {
  const g = empty();
  run(g, { y: 1 }, 8);
  expect(g.rider.speed).toBeCloseTo(TOP_SPEED * TUCK, 0);
  expect(g.rider.speed).toBeGreaterThan(TOP_SPEED);
  const p = empty(TOP_SPEED);
  run(p, { y: -1 }, 0.5);
  expect(p.rider.speed).toBeLessThan(TOP_SPEED * 0.5);
  run(p, { y: -1 }, 3);
  expect(p.rider.speed).toBeCloseTo(TOP_SPEED * PLOUGH, 0);
  // Let go and it picks up again.
  run(p, {}, 6);
  expect(p.rider.speed).toBeCloseTo(TOP_SPEED, 0);
  // Tucked sideways is still stopped.
  const s = empty();
  s.rider.angle = ANGLES;
  run(s, { y: 1 }, 3);
  expect(s.rider.speed).toBe(0);
});

// ---------- Steering ----------

test("an arrow steps one angle at once, then repeats after a delay while it's held", () => {
  const g = empty(TOP_SPEED);
  frame(g, { x: 1 });
  expect(g.rider.angle).toBe(1);
  run(g, { x: 1 }, STEER_DELAY - 0.05);
  expect(g.rider.angle).toBe(1); // still waiting
  run(g, { x: 1 }, 0.1);
  expect(g.rider.angle).toBe(2); // the first repeat
  run(g, { x: 1 }, STEER_REPEAT);
  expect(g.rider.angle).toBe(3);
  run(g, { x: 1 }, 0.3);
  expect(g.rider.angle).toBe(ANGLES); // no further than sideways
  // Tapping is as quick as you tap: let go, press again, and it steps at once.
  frame(g, { x: -1 });
  frame(g);
  frame(g, { x: -1 });
  frame(g);
  frame(g, { x: -1 });
  expect(g.rider.angle).toBe(0);
  // Holding the other way after one way steps at once, too.
  frame(g, { x: 1 });
  expect(g.rider.angle).toBe(1);
});

test("tucked, the turns come more slowly", () => {
  const g = empty(TOP_SPEED);
  frame(g, { x: -1, y: 1 });
  expect(g.rider.angle).toBe(-1); // a press still turns at once
  run(g, { x: -1, y: 1 }, STEER_DELAY + 0.05);
  expect(g.rider.angle).toBe(-1); // but the repeat waits longer
  run(g, { x: -1, y: 1 }, STEER_DELAY * (TUCK_STEER - 1));
  expect(g.rider.angle).toBe(-2);
});

test("stopped and sideways, pushing on that way steps you across; the other way turns you back", () => {
  const g = empty();
  g.rider.angle = -ANGLES;
  const x = g.rider.x;
  const once = frame(g, { x: -1 });
  expect(of(once, "step")).toEqual([{ type: "step", dir: -1 }]);
  expect(g.rider.x).toBe(x - STEP_ACROSS);
  expect(g.rider.angle).toBe(-ANGLES);
  // Held, it keeps stepping, at the steering's pace.
  const held = run(g, { x: -1 }, 1);
  expect(of(held, "step").length).toBeGreaterThanOrEqual(Math.floor((1 - STEER_DELAY) / STEER_REPEAT));
  expect(g.rider.y).toBe(0); // across, not down
  // The other arrow turns you back down the hill.
  frame(g);
  expect(of(frame(g, { x: 1 }), "step")).toEqual([]);
  expect(g.rider.angle).toBe(-ANGLES + 1);
  // Still moving, sideways only skids you to a stop: no stepping until you've stopped.
  const m = empty(TOP_SPEED);
  m.rider.angle = ANGLES;
  expect(of(run(m, { x: 1 }, 0.4), "step")).toEqual([]);
  run(m, {}, 3);
  expect(m.rider.speed).toBeLessThan(STOPPED);
  expect(of(frame(m, { x: 1 }), "step")).toHaveLength(1);
  // And the window's edge is as far as it goes.
  const e = empty();
  e.rider.angle = -ANGLES;
  e.rider.x = RIDER.w / 2;
  frame(e, { x: -1 });
  expect(e.rider.x).toBe(RIDER.w / 2);
});

test("the rider sits a third of the way down the window, and the slope scrolls past them", () => {
  const g = empty(TOP_SPEED);
  expect(riderOnScreen(field)).toBe(field.height / 3);
  const tree = put(g, "tree", 100, 500);
  const before = toScreen(g, tree.y, field);
  run(g, {}, 0.5);
  expect(toScreen(g, g.rider.y, field)).toBe(field.height / 3);
  expect(toScreen(g, tree.y, field)).toBeLessThan(before); // the tree's gone up the screen
  // Steering hard right for a long time stops at the window's edge.
  g.rider.angle = 1;
  run(g, {}, 10);
  expect(g.rider.x).toBe(field.width - RIDER.w / 2);
});

// ---------- Hitting things ----------

test("a hop clears a rock or a stump, but not a tree", () => {
  const ahead = (kind: Kind, hop: boolean) => {
    const g = empty(TOP_SPEED);
    put(g, kind, g.rider.x, g.rider.y + 60);
    return [...frame(g, { hop }), ...run(g, {}, 0.6)];
  };
  expect(of(ahead("rock", false), "crash")).toHaveLength(1);
  expect(of(ahead("rock", true), "crash")).toEqual([]);
  expect(of(ahead("rock", true), "hop")).toHaveLength(1);
  expect(of(ahead("stump", true), "crash")).toEqual([]);
  expect(of(ahead("tree", true), "crash")).toMatchObject([{ kind: "tree" }]);
  expect(KINDS.rock.low && KINDS.stump.low && !KINDS.tree.low && !KINDS.skier.low).toBe(true);
});

test("a hop has a cooldown", () => {
  const g = empty(TOP_SPEED);
  expect(of(frame(g, { hop: true }), "hop")).toHaveLength(1);
  run(g, {}, HOP_COOL - 0.1);
  expect(of(frame(g, { hop: true }), "hop")).toEqual([]); // not yet
  run(g, {}, 0.15);
  expect(of(frame(g, { hop: true }), "hop")).toHaveLength(1);
});

test("a crash is a tumble of about a second to a standstill, then you're up facing straight down", () => {
  const g = empty(TOP_SPEED);
  g.rider.angle = 1;
  run(g, {}, 0.5);
  const r = g.rider, th = Math.PI / 6;
  const tree = put(g, "tree", r.x + Math.sin(th) * r.speed * 0.1, r.y + Math.cos(th) * r.speed * 0.1);
  const hit = run(g, {}, 0.15);
  expect(of(hit, "crash")).toMatchObject([{ kind: "tree", id: tree.id }]);
  expect(tree.hit).toBe(true);
  // Down: no steering, slowing as it slides.
  const y = r.y, speed = r.speed;
  const down = run(g, { x: 1 }, CRASH_LASTS - 0.25);
  expect(of(down, "up")).toEqual([]);
  expect(r.down).toBeGreaterThan(0);
  expect(r.angle).toBe(1);
  expect(r.speed).toBeLessThan(speed);
  expect(r.y).toBeGreaterThan(y);
  // Up, about a second after the crash.
  let after = 0;
  while (!of(frame(g), "up").length) after += 1 / 60;
  expect(after).toBeLessThan(0.3);
  expect(r.down).toBe(0);
  expect(r.angle).toBe(0);
  expect(r.speed).toBe(0);
  // The tree that was hit can't be hit again, even sat right on it.
  r.x = tree.x;
  r.y = tree.y;
  expect(of(run(g, {}, 0.2), "crash")).toEqual([]);
  // And a fresh one still can.
  put(g, "tree", r.x, r.y + 20);
  expect(of(run(g, {}, 1), "crash")).toHaveLength(1);
});

test("nothing hits you while you're tumbling", () => {
  const g = empty(TOP_SPEED);
  put(g, "rock", g.rider.x, g.rider.y + 40);
  put(g, "tree", g.rider.x, g.rider.y + 80); // in the slide
  expect(of(run(g, {}, CRASH_LASTS + 0.3), "crash")).toHaveLength(1);
});

test("other skiers drift from side to side, and take you down", () => {
  const g = empty();
  const s = put(g, "skier", 300, 200);
  run(g, {}, 1);
  expect(s.x).toBeGreaterThan(300); // drifting right (dir 1)
  run(g, {}, 10);
  expect(Math.abs(s.x - s.home)).toBeLessThanOrEqual(SKIER_ROAM);
  expect(s.dir).toBeDefined();
  const h = empty(TOP_SPEED);
  const other = put(h, "skier", h.rider.x, h.rider.y + 60);
  other.dir = 0; // standing still, for the test
  expect(of(run(h, {}, 0.5), "crash")).toMatchObject([{ kind: "skier" }]);
});

test("a mogul slows you but doesn't take you down, and a hop goes over it", () => {
  const g = empty(TOP_SPEED);
  put(g, "mogul", g.rider.x, g.rider.y + 60);
  let bumped: number | null = null;
  for (let i = 0; i < 30 && bumped === null; i++) if (of(frame(g), "bump").length) bumped = g.rider.speed;
  expect(bumped).not.toBeNull();
  expect(bumped!).toBeLessThan(TOP_SPEED * (MOGUL_SLOW + 0.05));
  expect(g.rider.down).toBe(0);
  run(g, {}, 7);
  expect(g.rider.speed).toBeCloseTo(TOP_SPEED, 0); // and you pick up again
  const h = empty(TOP_SPEED);
  put(h, "mogul", h.rider.x, h.rider.y + 60);
  const over = [...frame(h, { hop: true }), ...run(h, {}, 0.5)];
  expect(of(over, "bump")).toEqual([]);
});

// ---------- Score ----------

test("going between a pair of flags scores; going round them or clipping a pole doesn't", () => {
  const g = empty(TOP_SPEED);
  const through = put(g, "flags", g.rider.x, 200);
  const round = put(g, "flags", g.rider.x + 250, 400);
  const events = run(g, {}, 1.5);
  expect(of(events, "flags")).toMatchObject([
    { id: through.id, passed: true, points: FLAG_POINTS },
    { id: round.id, passed: false, points: 0 },
  ]);
  expect(g.style).toBe(FLAG_POINTS);
  expect(g.score).toBe(g.metres + FLAG_POINTS);
  // A pole: a wobble (a little slower, still up), and no points.
  const p = empty(TOP_SPEED);
  const pole = put(p, "flags", p.rider.x + GATE / 2, 200);
  const clipped = run(p, {}, 1);
  expect(of(clipped, "wobble")).toMatchObject([{ id: pole.id }]);
  expect(of(clipped, "crash")).toEqual([]);
  expect(of(clipped, "flags")).toMatchObject([{ passed: false }]);
  expect(p.style).toBe(0);
});

test("the score is metres travelled, with a mark called every so often, and the best kept", () => {
  const g = newGame(1, field, 30);
  g.things = [];
  g.laid = 1e9;
  g.rider.speed = TOP_SPEED;
  const events = run(g, {}, (MARK_EVERY * PX_PER_M) / TOP_SPEED + 0.2);
  expect(of(events, "mark")).toEqual([{ type: "mark", metres: MARK_EVERY }]);
  expect(g.metres).toBe(Math.floor(g.rider.y / PX_PER_M));
  expect(g.score).toBe(g.metres);
  expect(of(events, "best")).toHaveLength(1); // beat 30, once
  expect(g.best).toBe(g.score);
  // A first run has no best to beat, so no fanfare for it.
  const first = empty(TOP_SPEED);
  expect(of(run(first, {}, 1), "best")).toEqual([]);
  expect(first.best).toBe(first.score);
});

// ---------- The slope ----------

test("the same seed lays out the same slope, and another seed a different one", () => {
  const lay = (seed: number) => ski(newGame(seed, field), 2000).all.map((o) => [o.kind, o.x, o.y]);
  const a = lay(7);
  expect(a.length).toBeGreaterThan(100);
  expect(lay(7)).toEqual(a);
  expect(lay(8)).not.toEqual(a);
  // Nothing in the first stretch, to get going on.
  expect(Math.min(...a.map(([, , y]) => y as number))).toBeGreaterThan(START_CLEAR);
});

test("what's behind is dropped, so the slope in memory stays the same size however far you go", () => {
  const g = newGame(3, field);
  const { most } = ski(g, 10_000);
  layOut(g, field);
  expect(g.laid).toBeGreaterThan(160);
  expect(most).toBeLessThan(80);
  for (const o of g.things) expect(o.y).toBeGreaterThan(g.rider.y - riderOnScreen(field) - BEHIND - 30);
});

test("the slope gets busier the further you go", () => {
  expect(densityAt(0)).toBe(DENSITY.start);
  for (let m = 0; m < 5000; m += 100) expect(densityAt(m + 100)).toBeGreaterThanOrEqual(densityAt(m));
  expect(densityAt(1e6)).toBe(DENSITY.most);
  let early = 0, late = 0;
  for (let seed = 1; seed <= 5; seed++) {
    const { all } = ski(newGame(seed, field), 3000);
    early += all.filter((o) => o.y < 500 * PX_PER_M).length;
    late += all.filter((o) => o.y >= 2500 * PX_PER_M && o.y < 3000 * PX_PER_M).length;
  }
  expect(late).toBeGreaterThan(early * 1.8);
});

test("there's always a way through, wide enough to ski", () => {
  // Down the slope in rows: which places across a rider could be in, coming down from the row
  // above without turning more than a step off straight down. Answers -1 if it gets to the
  // bottom, or the y where every way was shut.
  const wayThrough = (things: Obstacle[], width: number, metres: number): number => {
    const dx = 6, dy = 12, cols = Math.floor((width - RIDER.w) / dx) + 1;
    const xAt = (c: number) => RIDER.w / 2 + c * dx;
    const blocks = things.flatMap((o) =>
      o.kind === "skier" ? [{ x: o.home, y: o.y, w: 2 * SKIER_ROAM + KINDS.skier.w, h: KINDS.skier.h }]
      : KINDS[o.kind].hit === "crash" ? boxesOf(o) : []);
    const rows = Math.ceil((metres * PX_PER_M) / dy), byRow = new Map<number, typeof blocks>();
    for (const b of blocks) {
      const reach = (b.h + RIDER.h) / 2;
      for (let row = Math.floor((b.y - reach) / dy); row <= Math.ceil((b.y + reach) / dy); row++) byRow.set(row, [...(byRow.get(row) ?? []), b]);
    }
    let can = Array.from({ length: cols }, (_, c) => Math.abs(xAt(c) - width / 2) < dx);
    for (let row = 1; row <= rows; row++) {
      const y = row * dy, near = byRow.get(row) ?? [];
      const free = (c: number) => !near.some((b) => Math.abs(xAt(c) - b.x) * 2 < RIDER.w + b.w && Math.abs(y - b.y) * 2 < RIDER.h + b.h);
      can = can.map((_, c) => (can[c - 1] || can[c] || can[c + 1]) === true && free(c));
      if (!can.includes(true)) return y;
    }
    return -1;
  };
  // (It does find a wall: a row of trees right across is shut.)
  const wall = Array.from({ length: 40 }, (_, i) => newObstacle("tree", i * KINDS.tree.w, 1000));
  expect(wayThrough(wall, field.width, 200)).toBeGreaterThan(0);
  for (const width of [400, 700, 1400]) for (let seed = 1; seed <= 3; seed++) {
    const f = { width, height: 900 };
    const { all } = ski(newGame(seed, f), 3000, f);
    expect(wayThrough(all, width, 3000)).toBe(-1);
  }
  // (And the slope is busy enough by then that it means something: things in the way across most of a row.)
  const { all } = ski(newGame(1, field), 3000);
  expect(all.filter((o) => o.y > 2500 * PX_PER_M).length).toBeGreaterThan(150);
});
