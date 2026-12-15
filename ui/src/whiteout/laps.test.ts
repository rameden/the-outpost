// Avalanche's rules: laps and their pace, ploughing, crashing and launching off what's on the page
// (a fake Ground here), the air, the chaser and the huts, knocking builders over, and the seed.
import { expect, test } from "vitest";
import {
  BUILDER_POINTS, CHASER_LAP, CHASER_LAPS, HUT_EDGE, HUT_FROM, HUT_HIGH, HUT_LAPS, HUT_LOW, LAP_POINTS, PACE_FIRST, PACE_LAP, PACE_MOST,
  STILL_FOR, airborne, chaserWarning, hutFor, inHut, knock, newRun, paceFor, stepRun,
  type Box, type Field, type Ground, type Input, type LapEvent, type Run, type Under,
} from "./laps.ts";
import { ANGLES, CHASER, DOOR, GLIDE, KINDS, RIDER, TOP_SPEED, TRICKS, TUCK, airFor, chaserSpeed, overlaps, riderOnScreen, seeded } from "./slope.ts";

const field: Field = { width: 700, height: 900 };
const still: Input = { x: 0, y: 0, hop: false };

// A page for the rider to ski down: boxes that plough (once each, then they're gone), crash, or launch.
type Thing = Box & { under: Under; gone?: boolean };
class Page implements Ground {
  things: Thing[] = [];
  touches = 0;
  touch(box: Box): Under[] {
    this.touches++;
    const out: Under[] = [];
    for (const t of this.things) {
      if (t.gone || !overlaps(box, t)) continue;
      if (t.under.what === "plough") t.gone = true;
      out.push(t.under);
    }
    return out;
  }
  plough(x: number, y: number, points = 10, w = 30, h = 12) {
    this.things.push({ x, y, w, h, under: { what: "plough", points, x, y, color: "#123" } });
  }
  solid(id: number, x: number, y: number, w = 60, h = 40) {
    this.things.push({ x, y, w, h, under: { what: "solid", id, x, y } });
  }
  ramp(id: number, x: number, y: number, w = 200, h = 20) {
    this.things.push({ x, y, w, h, under: { what: "ramp", id, x, y } });
  }
}

const go = (run: Run, page: Ground, input: Partial<Input>, seconds: number, f = field): LapEvent[] => {
  const events: LapEvent[] = [];
  for (let i = 0, n = Math.max(1, Math.round(seconds * 60)); i < n; i++) events.push(...stepRun(run, { ...still, ...input }, 1 / 60, f, page));
  return events;
};
const frame = (run: Run, page: Ground, input: Partial<Input> = {}) => go(run, page, input, 1 / 60);
const of = <T extends LapEvent["type"]>(events: LapEvent[], type: T) => events.filter((e): e is Extract<LapEvent, { type: T }> => e.type === type);
// Frames until `done`, at most `seconds`.
const until = (run: Run, page: Ground, done: (e: LapEvent[]) => boolean, input: Partial<Input> = {}, seconds = 30) => {
  const events: LapEvent[] = [];
  for (let i = 0; i < seconds * 60; i++) {
    const e = frame(run, page, input);
    events.push(...e);
    if (done(e)) break;
  }
  return events;
};
// A run already going at its pace, somewhere down the window.
const moving = (y = 100, speed = TOP_SPEED * PACE_FIRST) => {
  const run = newRun(1, field);
  Object.assign(run.rider, { y, speed });
  return run;
};
const gap = (run: Run) => Math.hypot(run.rider.x - run.chaser.x, run.rider.y - run.chaser.y);

// ---------- Laps ----------

test("the rider comes in at the top and skis down the window; out of the bottom is in at the top, a lap", () => {
  const run = newRun(1, field), page = new Page();
  expect(run.rider).toMatchObject({ x: field.width / 2, y: RIDER.h / 2, speed: 0 });
  expect(run.lap).toBe(1);
  let lowest = 0;
  const events = until(run, page, (e) => { if (!e.length) lowest = Math.max(lowest, run.rider.y); return of(e, "lap").length > 0; });
  expect(of(events, "lap")).toEqual([{ type: "lap", lap: 2 }]);
  expect(lowest).toBeGreaterThan(field.height); // (all the way down, until all of the rider's out of the bottom)
  // Just in again at the top, at the same place across.
  expect(run.rider.y).toBeLessThan(0);
  expect(run.rider.y).toBeGreaterThan(-RIDER.h);
  expect(run.rider.x).toBe(field.width / 2);
  expect(run.lap).toBe(2);
  expect(run.score).toBe(LAP_POINTS);
  // And on round again.
  until(run, page, (e) => of(e, "lap").length > 0);
  expect(run.lap).toBe(3);
  expect(run.score).toBe(2 * LAP_POINTS);
});

test("every lap is a little faster, up to a most", () => {
  expect(paceFor(1)).toBe(PACE_FIRST);
  expect(paceFor(2)).toBeCloseTo(PACE_FIRST + PACE_LAP, 9);
  expect(paceFor(1000)).toBe(PACE_MOST);
  // The speed straight down settles at TOP_SPEED times the lap's pace (on a tall window, so it can settle within a lap).
  const tall: Field = { width: 700, height: 20000 };
  const run = newRun(1, tall), page = new Page();
  go(run, page, {}, 5, tall);
  expect(run.lap).toBe(1);
  expect(run.rider.speed).toBeCloseTo(TOP_SPEED * PACE_FIRST, 0);
  run.lap = 9;
  run.rider.y = tall.height + RIDER.h / 2;
  expect(of(go(run, page, {}, 1 / 60, tall), "lap")).toEqual([{ type: "lap", lap: 10 }]);
  go(run, page, {}, 5, tall);
  expect(run.pace).toBeCloseTo(paceFor(10), 9);
  expect(run.rider.speed).toBeCloseTo(TOP_SPEED * paceFor(10), 0);
  // The angles, the tuck and the rest are Descent's, at the pace.
  run.rider.angle = 2;
  go(run, page, {}, 5, tall);
  expect(run.rider.speed).toBeCloseTo(TOP_SPEED * GLIDE[2] * paceFor(10), 0);
  run.rider.angle = 0;
  go(run, page, { y: 1 }, 5, tall);
  expect(run.lap).toBe(10);
  expect(run.rider.speed).toBeCloseTo(TOP_SPEED * TUCK * paceFor(10), 0);
});

// ---------- The page ----------

test("ploughing through words scores each once, and counts them flattened", () => {
  const run = moving(), page = new Page();
  const x = run.rider.x;
  page.plough(x, 300, 10);
  page.plough(x + 8, 302, 25); // two at once
  page.plough(x, 500, 5);
  page.plough(x + 200, 400, 1000); // not on the way
  const events = until(run, page, (e) => of(e, "lap").length > 0);
  expect(of(events, "plough").map((e) => e.points)).toEqual([10, 25, 5]);
  expect(of(events, "plough")[0]).toMatchObject({ x, y: 300, color: "#123" });
  expect(run.flattened).toBe(3);
  expect(run.points).toBe(40);
  expect(run.score).toBe(40 + LAP_POINTS);
  // Ploughing doesn't slow you or knock you down.
  expect(of(events, "smash")).toEqual([]);
  expect(run.rider.down).toBe(0);
});

test("something solid is a crash, and each one takes you down once a lap", () => {
  const run = moving(), page = new Page();
  page.solid(7, run.rider.x, 300, 60, 200); // tall: you're still on it when you get up
  const events = until(run, page, (e) => of(e, "up").length > 0);
  expect(of(events, "smash")).toEqual([{ type: "smash", id: 7, x: run.rider.x, y: 300 }]);
  expect(run.rider.speed).toBe(0);
  // Up on top of it, and skiing on through: it doesn't take you down again this lap.
  const more = until(run, page, (e) => of(e, "lap").length > 0);
  expect(of(more, "smash")).toEqual([]);
  // The next lap it's there again.
  const next = until(run, page, (e) => of(e, "smash").length > 0);
  expect(of(next, "smash")).toHaveLength(1);
  expect(run.lap).toBe(2);
  // Nothing on the page is touched while you're tumbling.
  const before = page.touches;
  go(run, page, {}, 0.5);
  expect(run.rider.down).toBeGreaterThan(0);
  expect(page.touches).toBe(before);
});

test("a heading launches you into Descent's air; tricks score on a clean landing", () => {
  const run = moving(), page = new Page();
  page.ramp(3, run.rider.x, 200);
  const events = until(run, page, (e) => of(e, "launch").length > 0);
  const [up] = of(events, "launch");
  expect(up).toMatchObject({ id: 3, x: run.rider.x, y: 200 });
  expect(up.air).toBeCloseTo(airFor(run.rider.speed), 5);
  expect(airborne(run)).toBe(true);
  // No tricks: a clean landing worth nothing.
  const landed = until(run, page, (e) => of(e, "land").length + of(e, "bail").length > 0, {}, 5);
  expect(of(landed, "land")).toMatchObject([{ tricks: [], points: 0 }]);

  const t = moving(), p2 = new Page();
  p2.ramp(4, t.rider.x, 200);
  until(t, p2, (e) => of(e, "launch").length > 0);
  // Press → for a spin, then let go: it finishes well before landing.
  const out: LapEvent[] = [];
  for (let n = 0; airborne(t) && n < 600; n++) out.push(...frame(t, p2, n < 2 ? { x: 1 } : {}));
  expect(of(out, "trick")).toEqual([{ type: "trick", trick: "spin", dir: 1, points: TRICKS.spin.points }]);
  expect(of(out, "land")).toMatchObject([{ tricks: ["spin"], points: TRICKS.spin.points }]);
  expect(t.style).toBe(TRICKS.spin.points);
  expect(t.score).toBe(TRICKS.spin.points);
  // The same heading doesn't send you up twice in a lap.
  t.rider.x = 350;
  t.rider.y = 200;
  expect(of(frame(t, p2), "launch")).toEqual([]);
});

test("landing mid-trick bails: a crash, and the trick's lost", () => {
  const run = moving(100, TOP_SPEED * 0.4), page = new Page(); // slow: a short jump
  page.ramp(5, run.rider.x, 120);
  until(run, page, (e) => of(e, "launch").length > 0);
  expect(run.rider.airLasts).toBeLessThan(TRICKS.flip.lasts + 0.2);
  const out: LapEvent[] = [];
  // A flip started near the end of the jump.
  for (let n = 0; airborne(run) && n < 600; n++) out.push(...frame(run, page, run.rider.air < TRICKS.flip.lasts / 2 && run.rider.air > 0.05 ? { y: -1 } : {}));
  expect(of(out, "bail")).toMatchObject([{ trick: "flip" }]);
  expect(of(out, "land")).toEqual([]);
  expect(run.rider.down).toBeGreaterThan(0);
  expect(run.style).toBe(0);
});

test("nothing on the page is touched in the air, off a heading or in a hop", () => {
  const run = moving(), page = new Page();
  page.ramp(1, run.rider.x, 150);
  until(run, page, (e) => of(e, "launch").length > 0);
  // Words and a solid thing right under the flight.
  const y0 = run.rider.y;
  for (let y = y0 + 20; y < y0 + 200; y += 20) page.plough(run.rider.x, y);
  page.solid(9, run.rider.x, y0 + 120);
  const before = page.touches;
  const out: LapEvent[] = [];
  for (let n = 0; airborne(run) && n < 600; n++) out.push(...frame(run, page));
  expect(run.rider.y - y0).toBeGreaterThan(200);
  expect(page.touches).toBe(before + 1); // only on the moment it landed
  expect(of(out, "plough")).toEqual([]);
  expect(of(out, "smash")).toEqual([]);
  expect(run.flattened).toBe(0);
  // A hop goes over too.
  const h = moving(), hp = new Page();
  hp.solid(2, h.rider.x, h.rider.y + 40, 60, 10);
  hp.plough(h.rider.x, h.rider.y + 30);
  const touches = hp.touches;
  frame(h, hp, { hop: true });
  for (let n = 0; airborne(h) && n < 60; n++) frame(h, hp);
  expect(hp.touches).toBe(touches + 1); // (only on the moment it landed, past them)
  expect(h.rider.down).toBe(0);
  expect(h.flattened).toBe(0);
});

// ---------- The chaser ----------

test("the chaser comes after lap 3: a warning at the top edge, then in from the top", () => {
  const run = newRun(1, field), page = new Page();
  const events = until(run, page, () => run.lap > CHASER_LAP - 1 && run.chaser.mode !== "away", {}, 60);
  expect(of(events, "warn")).toHaveLength(1);
  expect(run.lap).toBe(CHASER_LAP);
  expect(run.chaser.mode).toBe("warning");
  expect(run.chaser.y).toBe(-CHASER.h / 2);
  expect(chaserWarning(run)).toBeLessThan(0.05);
  // In, from no closer than Descent's: the top edge, or a third of a window above you.
  const came = until(run, page, (e) => of(e, "chase").length > 0, {}, 10);
  const [c] = of(came, "chase");
  expect(c.y).toBeLessThanOrEqual(-CHASER.h / 2);
  expect(run.rider.y - c.y).toBeGreaterThanOrEqual(riderOnScreen(field) + CHASER.h / 2 - 1e-6);
  expect(run.chaser.speed).toBeCloseTo(chaserSpeed(1) * run.pace, 6);
});

test("standing still brings it sooner", () => {
  const run = moving(300), page = new Page();
  run.rider.angle = ANGLES; // sideways: stopped
  const events = go(run, page, { x: 0 }, STILL_FOR - 0.5);
  expect(of(events, "warn")).toEqual([]);
  const more = go(run, page, {}, 2);
  expect(of(more, "warn")).toHaveLength(1);
  expect(run.lap).toBe(1);
});

test("a chaser after you keeps its distance when you go round the bottom and in at the top", () => {
  const run = moving(field.height - 5, TOP_SPEED);
  Object.assign(run.chaser, { mode: "chasing", x: run.rider.x, y: run.rider.y - 400, speed: 0, visits: 1 });
  const dy = run.rider.y - run.chaser.y;
  const events = until(run, new Page(), (e) => of(e, "lap").length > 0);
  expect(of(events, "lap")).toHaveLength(1);
  expect(run.chaser.y).toBeLessThan(0);
  expect(Math.abs(run.rider.y - run.chaser.y - dy)).toBeLessThan(30); // (it closed in a little, that moment)
});

test("ramp air loses it, and if it falls far enough behind it gives up, and comes back laps later", () => {
  const run = moving(100, TOP_SPEED), page = new Page();
  run.lap = 5;
  run.pace = paceFor(5);
  Object.assign(run.chaser, { mode: "chasing", x: run.rider.x, y: run.rider.y - 500, speed: chaserSpeed(1) * run.pace, visits: 1 });
  page.ramp(1, run.rider.x, 140);
  const events = until(run, page, (e) => of(e, "giveup").length > 0, { y: 1 }, 10);
  expect(events.map((e) => e.type)).toContain("lose");
  expect(of(events, "giveup")).toMatchObject([{ why: "lost" }]);
  expect(of(events, "caught")).toEqual([]);
  // It wanders off, then it's away, until CHASER_LAPS laps on.
  until(run, page, () => run.chaser.mode === "away", {}, 10);
  expect(run.chaser.next).toBe(run.lap + CHASER_LAPS);
});

test("in at a hut's door, the chaser gives up; its walls crash you", () => {
  const hut = { id: -3, x: 350, y: 500, passed: false, hit: false };
  const run = moving(400, TOP_SPEED), page = new Page();
  run.hut = { ...hut };
  Object.assign(run.chaser, { mode: "chasing", x: run.rider.x, y: run.rider.y - 200, speed: chaserSpeed(1), visits: 1 });
  page.solid(1, hut.x, hut.y, 20, 20); // the page under the hut isn't touched while you're in it
  let sheltered = false;
  const events = until(run, page, (e) => { sheltered ||= inHut(run); return of(e, "lap").length > 0; });
  expect(sheltered).toBe(true);
  expect(of(events, "hut")).toEqual([{ type: "hut", id: -3, x: hut.x, y: hut.y }]);
  expect(of(events, "giveup")).toMatchObject([{ why: "hut" }]);
  expect(of(events, "smash")).toEqual([]);
  // A wall: in off the door's edge.
  const w = moving(400, TOP_SPEED);
  w.hut = { ...hut };
  w.rider.x = hut.x + DOOR / 2 + 10;
  const hit = until(w, new Page(), (e) => of(e, "crash").length > 0);
  expect(of(hit, "crash")).toEqual([{ type: "crash", kind: "hut", id: -3, x: hut.x, y: hut.y }]);
  expect(w.hut!.hit).toBe(true);
});

test("huts turn up every other lap from lap 3, in the lower part of the window and off its sides", () => {
  for (let lap = 1; lap < 12; lap++) {
    const h = hutFor(42, lap, field);
    expect(h !== null).toBe(lap >= HUT_FROM && (lap - HUT_FROM) % HUT_LAPS === 0);
    if (!h) continue;
    expect(h.x - KINDS.hut.w / 2).toBeGreaterThanOrEqual(HUT_EDGE);
    expect(h.x + KINDS.hut.w / 2).toBeLessThanOrEqual(field.width - HUT_EDGE);
    expect(h.y).toBeGreaterThanOrEqual(field.height * HUT_HIGH);
    expect(h.y).toBeLessThanOrEqual(field.height * HUT_LOW);
  }
  expect(hutFor(42, 3, field)).toEqual(hutFor(42, 3, field));
  expect(hutFor(42, 3, field)).not.toEqual(hutFor(43, 3, field));
  // A run gets its lap's hut as it comes in at the top.
  const run = newRun(42, field);
  run.lap = HUT_FROM - 1;
  until(run, new Page(), (e) => of(e, "lap").length > 0);
  expect(run.hut).toEqual(hutFor(42, HUT_FROM, field));
});

test("caught ends the run, and nothing more happens", () => {
  const run = moving(400, 0), page = new Page();
  Object.assign(run.chaser, { mode: "chasing", x: run.rider.x, y: run.rider.y - 30, speed: chaserSpeed(1), visits: 1 });
  const events = until(run, page, (e) => of(e, "caught").length > 0, {}, 2);
  expect(of(events, "caught")).toHaveLength(1);
  expect(run.over).toBe(true);
  const was = structuredClone(run);
  expect(go(run, page, { x: 1 }, 1)).toEqual([]);
  expect(run).toEqual(was);
});

// ---------- The score ----------

test("knocking a builder over is style, and its own event", () => {
  const run = newRun(1, field);
  expect(knock(run, 10, 20)).toEqual({ type: "knock", x: 10, y: 20, points: BUILDER_POINTS });
  expect(run.style).toBe(BUILDER_POINTS);
  expect(run.score).toBe(BUILDER_POINTS);
  run.over = true;
  expect(knock(run, 0, 0).points).toBe(0);
  expect(run.style).toBe(BUILDER_POINTS);
});

test("beating the best says so, once", () => {
  const run = newRun(1, field, 150), page = new Page();
  expect(of(go(run, page, {}, 0.5), "best")).toEqual([]);
  knock(run, 0, 0);
  knock(run, 0, 0);
  expect(of(frame(run, page), "best")).toHaveLength(1);
  expect(run.beaten).toBe(true);
  expect(run.best).toBe(run.score);
  knock(run, 0, 0);
  expect(of(frame(run, page), "best")).toEqual([]);
  expect(run.best).toBe(run.score);
});

test("the same seed and the same keys make the same run", () => {
  const play = (seed: number) => {
    const run = newRun(seed, field), page = new Page(), keys = seeded(99), all: LapEvent[] = [];
    const rand = seeded(7);
    for (let i = 0; i < 40; i++) page.plough(50 + rand() * 600, rand() * 900, 1 + Math.floor(rand() * 20));
    for (let i = 0; i < 6; i++) page.solid(i + 1, 50 + rand() * 600, rand() * 900, 40, 30);
    for (let i = 0; i < 3; i++) page.ramp(i + 10, 50 + rand() * 600, rand() * 900, 120, 20);
    let input = still;
    for (let i = 0; i < 60 * 40 && !run.over; i++) {
      if (i % 20 === 0) input = { x: Math.floor(keys() * 3) - 1, y: keys() < 0.2 ? 1 : 0, hop: keys() < 0.05 };
      all.push(...stepRun(run, input, 1 / 60, field, page));
    }
    return { run, all };
  };
  const a = play(5), b = play(5);
  expect(a.run).toEqual(b.run);
  expect(a.all).toEqual(b.all);
  expect(a.run.lap).toBeGreaterThan(1);
  expect(a.run.flattened).toBeGreaterThan(0);
});
