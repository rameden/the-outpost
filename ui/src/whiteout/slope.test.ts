// Descent's rules: steering and speed, the hop, crashes, moguls and flags, the score, and the slope
// laid out from a seed; ramps, air and tricks; the chaser and the huts.
import { expect, test } from "vitest";
import {
  ANGLES, BEHIND, CHASER, CHASER_FIRST, CHASER_GAP, CHASER_WARN, COMBO, CRASH_LASTS, DENSITY, DOOR, FLAG_POINTS, GATE, GIVEUP_BEHIND,
  GLIDE, HOP_COOL, HUT_CLEAR, HUT_EVERY, KINDS, MARK_EVERY, MOGUL_SLOW, PATCH, PLOUGH, PX_PER_M, RIDER, SKIER_ROAM, START_CLEAR,
  STEER_DELAY, STEER_REPEAT, STEP_ACROSS, STOPPED, TOP_SPEED, TRICKS, TUCK, TUCK_STEER,
  airFor, airHeight, airborne, boxesOf, chaserSpeed, chaserWarning, densityAt, hutWalls, inHut, layOut, newGame, newObstacle,
  overlaps, pouncing, riderOnScreen, step, toScreen, trickNow,
  type Field, type Game, type Input, type Kind, type Obstacle, type SlopeEvent, type Trick,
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
  // Ramps and huts included.
  expect(a.filter(([kind]) => kind === "ramp").length).toBeGreaterThan(5);
  expect(a.filter(([kind]) => kind === "hut")).toHaveLength(1); // at 2,000 m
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
      : o.kind === "hut" ? hutWalls(o)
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

// ---------- Ramps, air and tricks ----------

// A run about to go over a ramp: it's under the rider, so the first frame takes off.
const offRamp = (speed: number, input: Partial<Input> = {}) => {
  const g = empty(speed);
  const ramp = put(g, "ramp", g.rider.x, g.rider.y + 10);
  return { g, ramp, events: frame(g, input) };
};
// Frames until the rider's back on the snow (landed, or bailed): `input` says what's held on each.
const fly = (g: Game, input: (i: number) => Partial<Input> = () => ({})) => {
  const events: SlopeEvent[] = [];
  for (let i = 0; airborne(g) && i < 600; i++) events.push(...frame(g, input(i)));
  return events;
};

test("a ramp puts you in the air, for longer the faster you hit it", () => {
  const airs = [0.4, 1, TUCK].map((share) => {
    const { g, ramp, events } = offRamp(TOP_SPEED * share);
    const [up] = of(events, "launch");
    expect(up).toMatchObject({ id: ramp.id, x: ramp.x, y: ramp.y });
    expect(up.air).toBeCloseTo(airFor(g.rider.speed), 5);
    expect(airborne(g)).toBe(true);
    // Up and back down: the height rises from the snow to 1 and back.
    let frames = 0, top = 0;
    const landed = fly(g, () => { frames++; top = Math.max(top, airHeight(g)); return {}; });
    expect(top).toBeGreaterThan(0.95);
    expect(airHeight(g)).toBe(0);
    expect(of(landed, "land")).toMatchObject([{ tricks: [], points: 0 }]);
    expect(frames / 60).toBeCloseTo(up.air, 1);
    return up.air;
  });
  expect(airs[1]).toBeGreaterThan(airs[0]);
  expect(airs[2]).toBeGreaterThan(airs[1]);
  // A hop goes over a ramp, rather than taking off from it.
  const h = empty(TOP_SPEED);
  put(h, "ramp", h.rider.x, h.rider.y + 40);
  expect(of([...frame(h, { hop: true }), ...run(h, {}, 0.5)], "launch")).toEqual([]);
});

test("in the air off a ramp you fly over everything, holding your angle and speed", () => {
  const { g } = offRamp(TOP_SPEED);
  const r = g.rider, speed = r.speed;
  const below = (["tree", "rock", "mogul", "skier", "hut"] as Kind[]).map((kind, i) => put(g, kind, r.x, r.y + 60 + i * 60));
  below.forEach((o) => { o.dir = 0; });
  put(g, "flags", r.x + GATE / 2, r.y + 360);
  const events = fly(g, (i) => (i < 5 ? {} : { y: 1 })); // (↓ held from mid-air: no tuck, and no grab either: see below)
  for (const type of ["crash", "bump", "wobble", "hut"] as const) expect(of(events, type)).toEqual([]);
  expect(r.angle).toBe(0);
  expect(r.speed).toBe(speed);
  expect(r.y).toBeGreaterThan(below[4].y); // and came down past it all
  // No steering in the air: an arrow there is a spin, and the angle stays where it was.
  const s = offRamp(TOP_SPEED).g;
  s.rider.angle = 1;
  frame(s, { x: -1 });
  expect(s.rider.angle).toBe(1);
  expect(trickNow(s)).toMatchObject({ trick: "spin", dir: -1 });
});

test("each trick, finished in the air, scores when you land cleanly; more than one in a jump scores more", () => {
  const press: Record<Trick, Partial<Input>> = { spin: { x: -1 }, flip: { y: -1 }, grab: { y: 1 } };
  for (const trick of ["spin", "flip", "grab"] as Trick[]) {
    const { g } = offRamp(TOP_SPEED * TUCK);
    const events = fly(g, (i) => (i === 0 ? press[trick] : {}));
    const points = TRICKS[trick].points;
    expect(of(events, "trick")).toEqual([{ type: "trick", trick, dir: trick === "spin" ? -1 : 1, points }]);
    expect(of(events, "land")).toMatchObject([{ tricks: [trick], points }]);
    expect(of(events, "bail")).toEqual([]);
    expect(g.style).toBe(points);
    expect(g.score).toBe(g.metres + points);
  }
  expect(TRICKS.flip.points).toBeGreaterThan(TRICKS.spin.points);
  expect(TRICKS.spin.points).toBeGreaterThan(TRICKS.grab.points);
  // A spin and then a grab: the grab's worth COMBO more.
  const { g } = offRamp(TOP_SPEED * TUCK);
  const after = Math.ceil(TRICKS.spin.lasts * 60) + 2;
  const events = fly(g, (i) => (i === 0 ? { x: 1 } : i === after ? { y: 1 } : {}));
  const grab = Math.round(TRICKS.grab.points * (1 + COMBO));
  expect(of(events, "trick").map((e) => e.points)).toEqual([TRICKS.spin.points, grab]);
  expect(of(events, "land")).toMatchObject([{ tricks: ["spin", "grab"], points: TRICKS.spin.points + grab }]);
  expect(g.style).toBe(TRICKS.spin.points + grab);
});

test("landing mid-trick is a bail: a tumble, and that jump's points are lost", () => {
  const { g } = offRamp(TOP_SPEED * 0.4); // a short jump, and a flip's too long for it
  const events = fly(g, (i) => (i === 0 ? { y: -1 } : {}));
  expect(of(events, "bail")).toMatchObject([{ trick: "flip" }]);
  expect(of(events, "land")).toEqual([]);
  expect(g.rider.down).toBeGreaterThan(CRASH_LASTS - 0.05);
  expect(g.style).toBe(0);
  expect(trickNow(g)).toBeNull();
  expect(of(run(g, {}, CRASH_LASTS + 0.1), "up")).toHaveLength(1);
  // A spin finished first doesn't save it.
  const t = offRamp(TOP_SPEED).g;
  const flipAt = Math.ceil(TRICKS.spin.lasts * 60) + 2;
  const both = fly(t, (i) => (i === 0 ? { x: 1 } : i === flipAt ? { y: -1 } : {}));
  expect(of(both, "trick")).toHaveLength(1);
  expect(of(both, "bail")).toMatchObject([{ trick: "flip" }]);
  expect(t.style).toBe(0);
});

test("a trick starts on a press, not a hold", () => {
  // ↓ held onto the ramp (a tuck) is no grab in the air; → pressed in the air is one spin,
  // however long it's held.
  const { g } = offRamp(TOP_SPEED * TUCK, { y: 1 });
  expect(trickNow(g)).toBeNull();
  frame(g, { x: 1, y: 1 });
  expect(trickNow(g)).toMatchObject({ trick: "spin", dir: 1 });
  const early = trickNow(g)!.progress;
  run(g, { x: 1, y: 1 }, TRICKS.spin.lasts / 2);
  expect(trickNow(g)!.progress).toBeGreaterThan(early + 0.4);
  const events = fly(g, () => ({ x: 1, y: 1 }));
  expect(of(events, "trick")).toHaveLength(1);
  expect(of(events, "land")).toMatchObject([{ tricks: ["spin"] }]);
  // Let go and press again, and that's another.
  const h = offRamp(TOP_SPEED * TUCK).g;
  const gap = Math.ceil(TRICKS.spin.lasts * 60) + 1;
  const twice = fly(h, (i) => (i <= gap ? { x: 1 } : i === gap + 1 ? {} : { x: 1 }));
  expect(of(twice, "trick")).toHaveLength(2);
  // Back on the snow, ↓ is a tuck again.
  run(h, { y: 1 }, 8);
  expect(h.rider.speed).toBeCloseTo(TOP_SPEED * TUCK, 0);
});

// ---------- The chaser ----------

// A run with the chaser already after the rider, `behind` px up the slope from them.
const chased = (behind: number, speed = TOP_SPEED, visit = 1) => {
  const g = empty(speed);
  Object.assign(g.chaser, { mode: "chasing", x: g.rider.x, y: g.rider.y - behind, speed: chaserSpeed(visit), visits: visit });
  return g;
};
const gap = (g: Game) => Math.hypot(g.rider.x - g.chaser.x, g.rider.y - g.chaser.y);

test("the chaser comes after about 1,500 m: a warning at the top, then in from the top edge", () => {
  const g = empty(TOP_SPEED);
  g.rider.y = (CHASER_FIRST - 200) * PX_PER_M;
  expect(of(run(g, {}, 1), "warn")).toEqual([]);
  expect(g.chaser.mode).toBe("away");
  g.rider.y = CHASER_FIRST * PX_PER_M - 50;
  let warned: SlopeEvent[] = [];
  for (let i = 0; i < 60 && !warned.length; i++) warned = of(frame(g), "warn");
  expect(warned).toEqual([{ type: "warn", x: g.rider.x }]);
  expect(g.metres).toBeGreaterThanOrEqual(CHASER_FIRST);
  expect(g.chaser.mode).toBe("warning");
  expect(chaserWarning(g)).toBeLessThan(0.05);
  run(g, {}, CHASER_WARN / 2);
  expect(chaserWarning(g)).toBeCloseTo(0.5, 1);
  expect(toScreen(g, g.chaser.y, field)).toBeLessThan(0); // still out of sight
  const came = run(g, {}, CHASER_WARN / 2 + 0.05);
  expect(of(came, "chase")).toHaveLength(1);
  expect(g.chaser.mode).toBe("chasing");
  expect(chaserWarning(g)).toBe(0);
  expect(g.chaser.speed).toBe(chaserSpeed(1));
  expect(toScreen(g, g.chaser.y, field)).toBeLessThan(CHASER.h); // just in at the top edge
});

test("it's faster than a weaving rider, slower than a tuck straight down, and faster each visit", () => {
  for (let visit = 1; visit <= 30; visit++) {
    expect(chaserSpeed(visit)).toBeGreaterThan(TOP_SPEED); // faster than straight down untucked
    expect(chaserSpeed(visit)).toBeLessThan(TOP_SPEED * TUCK);
    expect(chaserSpeed(visit + 1)).toBeGreaterThanOrEqual(chaserSpeed(visit));
  }
  expect(chaserSpeed(2)).toBeGreaterThan(chaserSpeed(1));
  // Turned across: it gains, fast.
  const w = chased(250, TOP_SPEED * GLIDE[1]);
  w.rider.angle = 1;
  run(w, {}, 1);
  expect(gap(w)).toBeLessThan(250 - 80);
  // Straight down without a tuck: it still gains.
  const s = chased(250);
  run(s, {}, 1);
  expect(gap(s)).toBeLessThan(250 - 20);
  // Tucked straight down: it falls behind, even on a later, faster visit.
  for (const visit of [1, 6]) {
    const t = chased(150, TOP_SPEED * TUCK, visit);
    run(t, { y: 1 }, 2);
    expect(gap(t)).toBeGreaterThan(150 + 20);
  }
  // Close, it's pouncing (for the drawing).
  expect(pouncing(chased(40))).toBe(true);
  expect(pouncing(chased(200))).toBe(false);
});

test("off a ramp it loses you and slows; far enough behind, it gives up and wanders off", () => {
  const g = chased(150, TOP_SPEED * TUCK);
  put(g, "ramp", g.rider.x, g.rider.y + 10);
  const off = frame(g, { y: 1 });
  expect(of(off, "launch")).toHaveLength(1);
  expect(of(off, "lose")).toEqual([{ type: "lose" }]);
  run(g, {}, 0.5);
  expect(g.chaser.lost).toBe(true);
  expect(g.chaser.speed).toBeLessThan(chaserSpeed(1) * 0.7);
  expect(pouncing(g)).toBe(false);
  fly(g);
  expect(gap(g)).toBeGreaterThan(150 + 200); // a jump buys distance
  expect(g.chaser.lost).toBe(false);
  // Fallen far enough behind (tucked straight down, here), it gives up.
  const b = chased(riderOnScreen(field) + GIVEUP_BEHIND - 20, TOP_SPEED * TUCK);
  let quit: SlopeEvent[] = [];
  for (let i = 0; i < 300 && !quit.length; i++) quit = of(frame(b, { y: 1 }), "giveup");
  expect(quit).toMatchObject([{ why: "lost" }]);
  expect(b.chaser.mode).toBe("leaving");
  frame(b, { y: 1 });
  expect(b.chaser.mode).toBe("away"); // (already out of sight)
  expect(b.chaser.next).toBe(b.metres + CHASER_GAP);
});

test("in at a hut's door, you're sheltered and it gives up; its walls are a crash", () => {
  const g = chased(200);
  const hut = put(g, "hut", g.rider.x, g.rider.y + 60);
  let sheltered = false;
  const events: SlopeEvent[] = [];
  for (let i = 0; i < 30; i++) { events.push(...frame(g)); sheltered ||= inHut(g); }
  expect(sheltered).toBe(true);
  expect(of(events, "hut")).toEqual([{ type: "hut", id: hut.id, x: hut.x, y: hut.y }]);
  expect(of(events, "giveup")).toMatchObject([{ why: "hut" }]);
  expect(of(events, "crash")).toEqual([]);
  expect(inHut(g)).toBe(false); // out the other side
  expect(["leaving", "away"]).toContain(g.chaser.mode);
  // It wanders off, out of the window, and is away.
  run(g, {}, 3);
  expect(g.chaser.mode).toBe("away");
  expect(of(run(g, {}, 2), "caught")).toEqual([]);
  // A wall: a crash, like a tree.
  const w = empty(TOP_SPEED);
  const wall = put(w, "hut", w.rider.x + DOOR / 2 + 8, w.rider.y + 60);
  const hit = run(w, {}, 0.5);
  expect(of(hit, "crash")).toMatchObject([{ kind: "hut", id: wall.id }]);
  expect(of(hit, "hut")).toEqual([]);
  // Straddling the door frame, but with your middle in the door: you're let in.
  const d = empty(TOP_SPEED);
  const edge = put(d, "hut", d.rider.x + DOOR / 2 - 3, d.rider.y + 60);
  expect(overlaps({ x: d.rider.x, y: 0, ...RIDER }, { x: edge.x - DOOR / 2 - 1, y: 0, w: 2, h: 2 })).toBe(true); // (over the frame)
  const through = run(d, {}, 0.5);
  expect(of(through, "hut")).toHaveLength(1);
  expect(of(through, "crash")).toEqual([]);
  // A warning's given up on too.
  const n = empty();
  Object.assign(n.chaser, { mode: "warning", warn: CHASER_WARN });
  put(n, "hut", n.rider.x, n.rider.y);
  expect(of(frame(n), "giveup")).toMatchObject([{ why: "hut" }]);
});

test("nothing catches you in a hut", () => {
  const g = empty();
  put(g, "hut", g.rider.x, g.rider.y);
  frame(g);
  expect(inHut(g)).toBe(true);
  Object.assign(g.chaser, { mode: "chasing", x: g.rider.x, y: g.rider.y, speed: chaserSpeed(1), visits: 1 });
  expect(of(frame(g), "caught")).toEqual([]);
  g.rider.y += 40; // out of it, and it's still on you
  g.chaser.y = g.rider.y;
  expect(of(frame(g), "caught")).toHaveLength(1);
});

test("after it gives up it comes back later, faster", () => {
  const g = empty(TOP_SPEED);
  g.rider.y = CHASER_FIRST * PX_PER_M;
  run(g, {}, CHASER_WARN + 0.2);
  expect(g.chaser.mode).toBe("chasing");
  const first = g.chaser.speed;
  put(g, "hut", g.rider.x, g.rider.y + 40);
  const quit: SlopeEvent[] = [];
  for (let i = 0; i < 300 && g.chaser.mode !== "away"; i++) quit.push(...of(frame(g), "giveup"));
  expect(quit).toMatchObject([{ why: "hut" }]);
  expect(g.chaser.mode).toBe("away");
  const back = g.chaser.next;
  expect(back).toBe(g.metres + CHASER_GAP);
  // Not before then…
  expect(of(run(g, {}, 1), "warn")).toEqual([]);
  // …and then it does, faster.
  g.rider.y = back * PX_PER_M;
  const again = run(g, {}, CHASER_WARN + 0.2);
  expect(of(again, "warn")).toHaveLength(1);
  expect(of(again, "chase")).toHaveLength(1);
  expect(g.chaser.visits).toBe(2);
  expect(g.chaser.speed).toBe(chaserSpeed(2));
  expect(g.chaser.speed).toBeGreaterThan(first);
});

test("caught ends the run, tumbling or not, and then step does nothing", () => {
  const g = chased(60, 0);
  let caught: SlopeEvent[] = [];
  for (let i = 0; i < 60 && !caught.length; i++) caught = of(frame(g), "caught");
  expect(caught).toEqual([{ type: "caught", x: g.rider.x, y: g.rider.y }]);
  expect(g.over).toBe(true);
  const { y } = g.rider, { clock, score } = g;
  expect(step(g, { x: 1, y: 1, hop: true }, 1 / 60, field)).toEqual([]);
  expect(run(g, {}, 1)).toEqual([]);
  expect([g.rider.y, g.clock, g.score]).toEqual([y, clock, score]);
  // Down in a tumble still counts.
  const t = chased(0);
  t.rider.down = CRASH_LASTS;
  expect(of(frame(t), "caught")).toHaveLength(1);
  // Not in the air, though.
  const h = chased(0);
  expect(of(frame(h, { hop: true }), "caught")).toEqual([]);
});

// ---------- Ramps and huts on the slope ----------

test("a hut turns up every 2,000 m or so, across the lane, with clear snow round it", () => {
  for (let seed = 1; seed <= 3; seed++) {
    const { all } = ski(newGame(seed, field), 9000);
    const huts = all.filter((o) => o.kind === "hut");
    expect(huts).toHaveLength(4);
    huts.forEach((h, i) => {
      expect(Math.abs(h.y - (i + 1) * HUT_EVERY * PX_PER_M)).toBeLessThan(PATCH);
      const room = { x: h.x, y: h.y, w: KINDS.hut.w, h: KINDS.hut.h + 2 * HUT_CLEAR };
      for (const o of all) if (o !== h) expect(boxesOf(o).some((b) => overlaps(room, b))).toBe(false);
    });
  }
  // (That the door's on the lane, the way through goes through it: see "there's always a way through".)
  // And ramps turn up often.
  const { all } = ski(newGame(2, field), 3000);
  expect(all.filter((o) => o.kind === "ramp").length).toBeGreaterThan(10);
});
