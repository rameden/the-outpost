// Descent: Whiteout's skiing game, as rules. You ski down an endless slope under the haze. The
// rider stays put about a third of the way down the window and the slope scrolls up past them;
// they move across it freely, kept inside the window's edges.
//
// Steering is a step at a time, through seven angles: fully sideways left, three in between,
// straight down, three more, fully sideways right. Straight down is fastest and sideways is
// stopped, so the angle is the throttle as well as the wheel: you turn across the slope to slow
// down. Stopped and sideways, pushing further that way steps you across the snow a little at a
// time. ↓ tucks (a higher top speed, but the turns come more slowly) and ↑ snowploughs (brakes).
// Space is a short hop, which clears the small things on the snow: a rock or a stump.
//
// The slope is laid out ahead of you in patches, each rolled from the run's seed, and dropped
// once it's behind. What's on it (KINDS, below):
//   tree       crash.
//   rock       crash, unless you hop it.
//   stump      crash, unless you hop it.
//   mogul      a bump: it slows you, but you stay up.
//   flags      a pair of slalom poles: between them is a bonus; clip a pole and you wobble.
//   skier      someone else out on the slope, drifting slowly from side to side: crash.
// Patches get busier the further you go, but each one keeps a lane clear down through it, so
// there is always a way through (the lane is never drawn: it's only what the slope is laid round).
//
// A crash is a tumble of about a second, sliding to a standstill; then you're back up, facing
// straight down. What you hit is marked, so it can't take you down twice.
//
// The score is metres travelled plus style (the flags, for now). The best is kept in the game;
// saving it is the page's job. Ramps, air and tricks, the chaser and the huts come in part 2:
// each new thing on the slope is a row in KINDS and, if it does something new, a new Effect.
//
// Only arithmetic here, as in egg/sortie.ts: Descent.tsx draws it and reads the keys.
//
// Coordinates are px: x across the window from its left edge, y down the slope from where the
// run started (so the rider's y is how far they've come). PX_PER_M turns that into metres.

export type Field = { width: number; height: number }; // the window the game is played in, px
export type Box = { x: number; y: number; w: number; h: number }; // a hitbox: its middle, and its size, px

// ---------- The rider ----------
export const PX_PER_M = 10; // px of slope to a metre
export const RIDER_AT = 1 / 3; // where the rider sits, as a share of the window's height from the top
export const RIDER = { w: 12, h: 12 }; // the rider's hitbox, px (smaller than they're drawn, so a near miss is a miss)
export const ANGLES = 3; // steps from straight down to fully sideways, either way (so seven angles: -3 to 3)
export const ANGLE_STEP = Math.PI / 6; // the turn in one step: 30°, so ±3 is a right angle to the fall line
export const TOP_SPEED = 380; // px/s, straight down, not tucked
// The speed each angle settles at, as a share of TOP_SPEED: by steps from straight down (0) to sideways (3).
export const GLIDE = [1, 0.8, 0.45, 0];
export const TUCK = 1.3; // ↓: the top speed it lets you reach, times
export const TUCK_STEER = 1.75; // ↓: and how much longer each steering step takes
export const PLOUGH = 0.3; // ↑: the speed it holds you to, times
// How quickly speed eases toward where the angle wants it, in seconds (a time constant: about a
// third of the way there is left after one): picking up, slowing down, and slowing under a snowplough.
export const EASE_UP = 0.9, EASE_DOWN = 0.35, EASE_PLOUGH = 0.22;
export const STOPPED = 4; // px/s: slower than this counts as standing still (for stepping across)
export const STEER_DELAY = 0.2; // seconds a held arrow waits before it starts repeating
export const STEER_REPEAT = 0.11; // …and then between steps
export const STEP_ACROSS = 10; // px one step across moves you, stopped and sideways
export const HOP_LASTS = 0.45; // seconds in the air
export const HOP_COOL = 0.9; // seconds from one hop's take-off before the next can go
export const CRASH_LASTS = 1; // seconds of tumble
export const MOGUL_SLOW = 0.6; // what a mogul leaves of your speed
export const WOBBLE_SLOW = 0.8, WOBBLE_LASTS = 0.35; // a clipped flag pole: what it leaves of your speed, and how long you wobble (for the drawing)
export const FLAG_POINTS = 50; // style for going between a pair of flags
export const MARK_EVERY = 100; // metres between the marks called out as you pass them
export const MAX_DT = 0.05; // the longest moment step takes in one go (after the tab's been away), so nothing is skipped over

// ---------- What's on the slope ----------
export type Kind = "tree" | "rock" | "stump" | "mogul" | "flags" | "skier";
// What touching one does. (Part 2 adds more: a ramp's air, a hut's shelter.)
export type Effect = "crash" | "bump" | "wobble";
// Each kind's hitbox (w, h, px: the same whatever look it's drawn in), what hitting it does, and
// whether a hop clears it. (For flags, the box is one pole's; a pair stands GATE apart.)
export const KINDS: Record<Kind, { w: number; h: number; hit: Effect; low: boolean }> = {
  tree: { w: 18, h: 22, hit: "crash", low: false }, // the trunk and lowest boughs: the drawing's wider
  rock: { w: 20, h: 12, hit: "crash", low: true },
  stump: { w: 14, h: 10, hit: "crash", low: true },
  mogul: { w: 30, h: 12, hit: "bump", low: true }, // (a hop goes over it, too)
  flags: { w: 4, h: 16, hit: "wobble", low: false },
  skier: { w: 12, h: 14, hit: "crash", low: false },
};
export const GATE = 110; // px between a pair of flags' poles, middle to middle
export const SKIER_DRIFT = 35; // px/s another skier drifts across
export const SKIER_ROAM = 70; // px either side of where they started that they'll drift to before turning back

// ---------- Laying out the slope ----------
export const PATCH = 600; // px of slope a patch covers (60 m)
export const START_CLEAR = 450; // px of empty snow before the first patch, to get going on
export const BEHIND = 80; // px above the window's top edge that things are kept, before they're dropped
// The lane each patch keeps clear: how wide it is, and how far across it can wander in one patch
// (at most 240 px across in 600 down: shallower than one step off straight down, so it can always be followed).
export const LANE = 90, LANE_SWAY = 240;
export const LANE_EDGE = 20; // px the lane keeps from the window's edges
// How busy the slope is: things per patch for each 1000 px of window width, at the start, one
// more every `grows` metres, and at most `most`. (Fewer may land, if there's no room for them.)
export const DENSITY = { start: 8, grows: 100, most: 30 };
export const densityAt = (metres: number) => Math.min(DENSITY.most, DENSITY.start + Math.max(0, metres) / DENSITY.grows);
export const SPACING = 8; // px kept between things, so each reads as its own
export const TRIES = 10; // places tried for each thing before it's left out
export const GATES_ON_LANE = 0.6; // the chance a pair of flags straddles the lane (so it's there to take)
export const SKIERS_FROM = 300; // metres before other skiers turn up

// What a patch is made of: how likely each kind is (against the others), and at most how many a patch.
const MIX = (metres: number): { kind: Kind; weight: number; most: number }[] => [
  { kind: "tree", weight: 5, most: Infinity },
  { kind: "rock", weight: 2, most: Infinity },
  { kind: "stump", weight: 1.5, most: Infinity },
  { kind: "mogul", weight: 2, most: Infinity },
  { kind: "flags", weight: 1, most: 1 },
  { kind: "skier", weight: metres >= SKIERS_FROM ? 1 : 0, most: 2 },
];

// ---------- The game ----------
export type Obstacle = {
  id: number; kind: Kind;
  x: number; y: number; // its middle (a pair of flags: the middle of the gap)
  hit: boolean; // it's been hit, and can't be again
  passed: boolean; // flags: you've gone by them, and been scored
  home: number; dir: number; // a skier: where they started across, and which way they're drifting (-1, 1)
};
export type Rider = {
  x: number; y: number;
  angle: number; // -3 (sideways left) to 3 (sideways right); 0 is straight down
  speed: number; // px/s, along the way they're facing
  held: number; steerIn: number; // the arrow held last moment (-1, 0, 1), and seconds before it steps again
  hop: number; hopCool: number; // seconds left in the air, and before the next hop
  down: number; slide: number; // seconds left of a tumble, and how fast it's slowing them (px/s²)
  wobble: number; // seconds left of a wobble
};
export type Game = {
  seed: number; clock: number;
  rider: Rider;
  things: Obstacle[]; // what's on the slope from just above the window to a patch or so below it
  laid: number; lane: number; nextId: number; // patches laid so far, where the clear lane ended, the next thing's id
  metres: number; style: number; score: number; // score is metres plus style
  best: number; beaten: boolean; // the best score (as passed in, then raised as you beat it); beaten this run
  nextMark: number; // the next mark to call out, metres
};
// What the keys say this moment. x: ← -1, → 1. y: ↑ -1 (snowplough), ↓ 1 (tuck). hop: Space, only on the frame it goes down.
export type Input = { x: number; y: number; hop: boolean };
// What just happened, for the drawing to make something of. Positions are on the slope (px), as everywhere here.
export type SlopeEvent =
  | { type: "crash"; kind: Kind; id: number; x: number; y: number }
  | { type: "up"; x: number; y: number } // back on their feet after a crash
  | { type: "hop"; x: number; y: number }
  | { type: "bump"; id: number; x: number; y: number } // went over a mogul
  | { type: "wobble"; id: number; x: number; y: number } // clipped a flag pole
  | { type: "flags"; passed: boolean; id: number; x: number; y: number; points: number } // went by a pair: between them, or not
  | { type: "step"; dir: number } // stepped across, stopped and sideways
  | { type: "mark"; metres: number } // passed another MARK_EVERY metres
  | { type: "best" }; // just beat the best score passed in

// A seeded random number generator (mulberry32, as egg/sortie.ts has: a copy, so neither game
// reaches into the other's folder). The same seed always rolls the same numbers.
export type Roll = () => number;
export function seeded(seed: number): Roll {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Each patch has its own roll, from the run's seed and the patch's number.
const rollFor = (seed: number, patch: number) => seeded((seed ^ Math.imul(patch + 1, 0x9e3779b1)) >>> 0);

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const patchTop = (i: number) => START_CLEAR + i * PATCH;

// A new run. `best`: the best score so far, kept by the page.
export function newGame(seed: number, field: Field, best = 0): Game {
  const g: Game = {
    seed: seed >>> 0, clock: 0,
    rider: { x: field.width / 2, y: 0, angle: 0, speed: 0, held: 0, steerIn: 0, hop: 0, hopCool: 0, down: 0, slide: 0, wobble: 0 },
    things: [], laid: 0, lane: field.width / 2, nextId: 1,
    metres: 0, style: 0, score: 0, best, beaten: false, nextMark: MARK_EVERY,
  };
  layOut(g, field);
  return g;
}

// A thing on the slope (the slope lays its own; this is for tests, and for whatever part 2 puts down by hand).
export function newObstacle(kind: Kind, x: number, y: number, id = 0): Obstacle {
  return { id, kind, x, y, hit: false, passed: false, home: x, dir: 1 };
}

// ---------- Where things are ----------
// The rider's y on the screen (it never changes), and where a y on the slope is on the screen.
export const riderOnScreen = (field: Field) => field.height * RIDER_AT;
export const toScreen = (g: Game, y: number, field: Field) => y - g.rider.y + riderOnScreen(field);
export const airborne = (g: Game) => g.rider.hop > 0;
export const tumbling = (g: Game) => g.rider.down > 0;
// How high the hop is right now, 0 (on the snow) to 1 (the top of it): for the drawing.
export const hopHeight = (g: Game) => (g.rider.hop > 0 ? Math.sin(Math.PI * (1 - g.rider.hop / HOP_LASTS)) : 0);
// Which way the rider's facing, in radians from straight down (negative: to the left).
export const heading = (g: Game) => g.rider.angle * ANGLE_STEP;
export const riderBox = (r: Rider): Box => ({ x: r.x, y: r.y, ...RIDER });
// The boxes a thing can be hit on, where it is now: one, or a pair of flags' two poles.
export function boxesOf(o: Obstacle): Box[] {
  const { w, h } = KINDS[o.kind];
  if (o.kind === "flags") return [{ x: o.x - GATE / 2, y: o.y, w, h }, { x: o.x + GATE / 2, y: o.y, w, h }];
  return [{ x: o.x, y: o.y, w, h }];
}
export const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

// Half the room a kind takes up at most, across and down: a pair of flags the whole gate, a skier
// everywhere they drift. (Nothing else is put inside it.)
function roomOf(kind: Kind): { w: number; h: number } {
  const { w, h } = KINDS[kind];
  if (kind === "flags") return { w: GATE / 2 + w / 2, h: h / 2 };
  if (kind === "skier") return { w: SKIER_ROAM + w / 2, h: h / 2 };
  return { w: w / 2, h: h / 2 };
}
// The parts of a thing that can take you down, anywhere they'll ever be: these stay out of the
// lane. (Moguls only slow you, and a flag pole only wobbles you, but the poles stay out of it too,
// so a pair across the lane is one to go through, not round.)
function blockersOf(kind: Kind, x: number, y: number): Box[] {
  const { w, h } = KINDS[kind];
  if (kind === "mogul") return [];
  if (kind === "flags") return boxesOf(newObstacle(kind, x, y));
  if (kind === "skier") return [{ x, y, w: 2 * SKIER_ROAM + w, h }];
  return [{ x, y, w, h }];
}

// ---------- Laying out the slope ----------
// Lays patches down to a patch below the window's bottom edge, and drops what's gone off its top.
export function layOut(g: Game, field: Field) {
  const below = g.rider.y + field.height * (1 - RIDER_AT) + PATCH;
  while (patchTop(g.laid) < below) layPatch(g, field);
  const above = g.rider.y - riderOnScreen(field) - BEHIND;
  if (g.things.some((o) => o.y + roomOf(o.kind).h < above)) g.things = g.things.filter((o) => o.y + roomOf(o.kind).h >= above);
}

function pick(rand: Roll, mix: { kind: Kind; weight: number }[]): Kind {
  const total = mix.reduce((n, m) => n + m.weight, 0);
  let r = rand() * total;
  for (const m of mix) if ((r -= m.weight) < 0) return m.kind;
  return mix[0].kind;
}

function layPatch(g: Game, field: Field) {
  const i = g.laid++, rand = rollFor(g.seed, i), top = patchTop(i), w = field.width;
  // The lane: straight from where the last patch's ended to somewhere a little across.
  const keep = (x: number) => (w < LANE + 2 * LANE_EDGE ? w / 2 : clamp(x, LANE / 2 + LANE_EDGE, w - LANE / 2 - LANE_EDGE));
  const x0 = keep(g.lane), x1 = keep(x0 + (rand() * 2 - 1) * LANE_SWAY);
  g.lane = x1;
  const laneAt = (y: number) => x0 + ((x1 - x0) * (y - top)) / PATCH;
  const inLane = (b: Box) => {
    const a = laneAt(b.y - b.h / 2), z = laneAt(b.y + b.h / 2);
    return b.x + b.w / 2 > Math.min(a, z) - LANE / 2 && b.x - b.w / 2 < Math.max(a, z) + LANE / 2;
  };
  const metres = top / PX_PER_M;
  const want = Math.round((densityAt(metres) * w) / 1000);
  const mix = MIX(metres), count = new Map<Kind, number>();
  const placed: { o: Obstacle; room: Box }[] = [];
  for (let n = 0; n < want; n++) {
    const kind = pick(rand, mix.filter((m) => m.weight > 0 && (count.get(m.kind) ?? 0) < m.most));
    const half = roomOf(kind);
    if (w < 2 * half.w) continue;
    for (let t = 0; t < TRIES; t++) {
      // Kept inside the patch, top to bottom, so the lane it's laid round is a straight line across it.
      const y = top + half.h + rand() * (PATCH - 2 * half.h);
      const x = kind === "flags" && rand() < GATES_ON_LANE ? laneAt(y) : half.w + rand() * (w - 2 * half.w);
      const room: Box = { x, y, w: 2 * half.w, h: 2 * half.h };
      if (x - half.w < 0 || x + half.w > w) continue;
      if (blockersOf(kind, x, y).some(inLane)) continue;
      const apart: Box = { ...room, w: room.w + 2 * SPACING, h: room.h + 2 * SPACING };
      if (placed.some((p) => overlaps(apart, p.room))) continue;
      const o = newObstacle(kind, x, y, g.nextId++);
      o.dir = rand() < 0.5 ? -1 : 1;
      placed.push({ o, room });
      count.set(kind, (count.get(kind) ?? 0) + 1);
      break;
    }
  }
  g.things.push(...placed.map((p) => p.o));
}

// ---------- One moment ----------
// Changes `g`, and answers what happened in it.
export function step(g: Game, input: Input, dt: number, field: Field): SlopeEvent[] {
  const events: SlopeEvent[] = [];
  const r = g.rider;
  dt = Math.min(dt, MAX_DT);
  g.clock += dt;
  r.hopCool = Math.max(0, r.hopCool - dt);
  r.wobble = Math.max(0, r.wobble - dt);
  const dir = Math.sign(input.x);

  if (r.down > 0) {
    // Tumbling: sliding on the way you were going, slowing to a stop. No steering, and nothing
    // else can hit you while you're already down.
    r.down -= dt;
    r.speed = Math.max(0, r.speed - r.slide * dt);
    move(r, dt, field);
    // (An arrow held through the tumble waits its delay once you're up, rather than turning you at once.)
    r.held = dir;
    r.steerIn = STEER_DELAY;
    if (r.down <= 0) {
      // Up facing straight down, from a standstill: pointed the way the run goes, so one tap
      // either way steers round whatever's next, with a moment to pick before the speed builds.
      // (Sideways would leave you stepping across; keeping your speed would put you straight into the next thing.)
      Object.assign(r, { down: 0, slide: 0, angle: 0, speed: 0 });
      events.push({ type: "up", x: r.x, y: r.y });
    }
  } else {
    const tuck = input.y > 0, plough = input.y < 0;
    // Steering: a press steps at once; held, it steps again after STEER_DELAY, then every STEER_REPEAT.
    // Past fully sideways there's nowhere left to turn: stopped, that steps you across instead.
    r.steerIn -= dt;
    if (dir !== 0 && (dir !== r.held || r.steerIn <= 0)) {
      r.steerIn = (dir !== r.held ? STEER_DELAY : STEER_REPEAT) * (tuck ? TUCK_STEER : 1);
      if (r.angle !== dir * ANGLES) r.angle += dir;
      else if (r.speed < STOPPED) {
        r.x += dir * STEP_ACROSS;
        events.push({ type: "step", dir });
      }
    }
    r.held = dir;
    // Speed eases toward what the angle (and tuck or snowplough) sets.
    const target = TOP_SPEED * GLIDE[Math.abs(r.angle)] * (tuck ? TUCK : 1) * (plough ? PLOUGH : 1);
    const ease = target > r.speed ? EASE_UP : plough ? EASE_PLOUGH : EASE_DOWN;
    r.speed += (target - r.speed) * (1 - Math.exp(-dt / ease));
    if (Math.abs(target - r.speed) < 0.5) r.speed = target;
    // The hop.
    r.hop = Math.max(0, r.hop - dt);
    if (input.hop && r.hop === 0 && r.hopCool === 0) {
      r.hop = HOP_LASTS;
      r.hopCool = HOP_COOL;
      events.push({ type: "hop", x: r.x, y: r.y });
    }
    move(r, dt, field);
  }

  layOut(g, field);
  // Other skiers drift back and forth (one who's been knocked over stays down).
  for (const o of g.things) {
    if (o.kind !== "skier" || o.hit) continue;
    o.x += o.dir * SKIER_DRIFT * dt;
    if (Math.abs(o.x - o.home) >= SKIER_ROAM) { o.x = o.home + Math.sign(o.x - o.home) * SKIER_ROAM; o.dir = -o.dir; }
  }
  if (r.down === 0) collide(g, events);
  // Flags: scored as you go by them, between the poles or not.
  for (const o of g.things) {
    if (o.kind !== "flags" || o.passed || r.y < o.y) continue;
    o.passed = true;
    const between = !o.hit && r.down === 0 && Math.abs(r.x - o.x) < GATE / 2 - KINDS.flags.w / 2;
    if (between) g.style += FLAG_POINTS;
    events.push({ type: "flags", passed: between, id: o.id, x: o.x, y: o.y, points: between ? FLAG_POINTS : 0 });
  }
  // The score.
  g.metres = Math.max(0, Math.floor(r.y / PX_PER_M));
  g.score = g.metres + g.style;
  while (g.metres >= g.nextMark) {
    events.push({ type: "mark", metres: g.nextMark });
    g.nextMark += MARK_EVERY;
  }
  if (g.score > g.best) {
    if (!g.beaten && g.best > 0) events.push({ type: "best" });
    g.beaten = true;
    g.best = g.score;
  }
  return events;
}

function move(r: Rider, dt: number, field: Field) {
  const th = r.angle * ANGLE_STEP;
  r.x = clamp(r.x + Math.sin(th) * r.speed * dt, RIDER.w / 2, field.width - RIDER.w / 2);
  r.y += Math.cos(th) * r.speed * dt;
}

// What the rider's run into this moment. The first thing that takes them down ends it.
function collide(g: Game, events: SlopeEvent[]) {
  const r = g.rider, me = riderBox(r), air = r.hop > 0;
  for (const o of g.things) {
    const k = KINDS[o.kind];
    if (o.hit || (air && k.low)) continue;
    if (!boxesOf(o).some((b) => overlaps(me, b))) continue;
    o.hit = true;
    if (k.hit === "crash") {
      r.down = CRASH_LASTS;
      r.slide = r.speed / CRASH_LASTS;
      r.hop = 0;
      r.wobble = 0;
      events.push({ type: "crash", kind: o.kind, id: o.id, x: o.x, y: o.y });
      return;
    }
    if (k.hit === "bump") {
      r.speed *= MOGUL_SLOW;
      events.push({ type: "bump", id: o.id, x: o.x, y: o.y });
    } else {
      r.speed *= WOBBLE_SLOW;
      r.wobble = WOBBLE_LASTS;
      events.push({ type: "wobble", id: o.id, x: o.x, y: o.y });
    }
  }
}
