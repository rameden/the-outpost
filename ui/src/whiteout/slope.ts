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
//   ramp       a snow kicker: ride onto it and you're in the air (a hop goes over it instead).
//   hut        a shelter, laid on the lane every HUT_EVERY metres: in through its door, or crash
//              into its walls.
// Patches get busier the further you go, but each one keeps a lane clear down through it, so
// there is always a way through (the lane is never drawn: it's only what the slope is laid round).
// Ramps are often laid at the lane's edge, half in it, so there's one to take and still room by.
// A hut sits across the lane with its door where the lane runs: the way through is in at the door.
//
// A crash is a tumble of about a second, sliding to a standstill; then you're back up, facing
// straight down. What you hit is marked, so it can't take you down twice.
//
// Off a ramp you're in the air for longer the faster you were going, holding the angle and speed
// you took off with, over everything (nothing on the slope touches you until you land). In the
// air the arrows are tricks, each started by a press (holding one on doesn't start another):
// ← → a spin that way, ↑ a flip, ↓ a grab, one at a time, each taking its own while. A finished
// trick is worth points, the second and later in one jump a little more; they're added to style
// when you land. Land while one's still under way and it's a bail: a crash, and the points are lost.
//
// The chaser comes after CHASER_FIRST metres: a few seconds' warning, then in from the top edge
// behind you, steering straight for you. It's faster than you are weaving (any angle off straight
// down, or straight down without a tuck) and slower than a tuck straight down, so that's the only
// way to pull away on the snow. It loses you while you're in the air off a ramp, and slows; if it
// falls far enough behind (GIVEUP_BEHIND above the window) it gives up. So does it when you go in
// at a hut's door. Either way it wanders off, and comes back CHASER_GAP metres on, faster each
// visit (but never as fast as a straight tuck). If it touches you on the snow and out of a hut,
// you're caught (tumbling counts): the run is over, and `step` does nothing more.
//
// The score is metres travelled plus style (flags and tricks). The best is kept in the game;
// saving it is the page's job. Each thing on the slope is a row in KINDS and, if it does something
// of its own, an Effect.
//
// Only arithmetic here, as in egg/sortie.ts: Descent.tsx draws it and reads the keys.
//
// Avalanche (laps.ts) is played by the same rider and the same chaser, so those parts are exported
// for it: `moveRider` (steering and speed, the hop, a tumble, the air and its tricks, landing or
// bailing), `fall`, `launch` (off a ramp, or a heading), `atHut` and `goInside` (a hut's door and
// walls), and `warnChaser`, `moveChaser` and `giveUp` (the chaser, in whatever frame the caller's y
// is in, at the caller's pace). `newRider`, `newChaser` and `rollFor` start them off. The helpers
// that only look at the rider and the chaser (`airborne`, `airHeight`, `trickNow`, `inHut`,
// `chaserWarning`, `pouncing`…) take anything with a `rider` (and a `chaser`), a Game or a Run.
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
export const TUCK_STEER = 1.4; // ↓: and how much longer each steering step takes
export const PLOUGH = 0.3; // ↑: the speed it holds you to, times
// How quickly speed eases toward where the angle wants it, in seconds (a time constant: about a
// third of the way there is left after one): picking up, slowing down, and slowing under a snowplough.
export const EASE_UP = 0.6, EASE_DOWN = 0.25, EASE_PLOUGH = 0.18;
export const STOPPED = 4; // px/s: slower than this counts as standing still (for stepping across)
export const STEER_DELAY = 0.14; // seconds a held arrow waits before it starts repeating
export const STEER_REPEAT = 0.08; // …and then between steps
export const STEP_ACROSS = 10; // px one step across moves you, stopped and sideways
export const HOP_LASTS = 0.45; // seconds in the air
export const HOP_COOL = 0.9; // seconds from one hop's take-off before the next can go
export const CRASH_LASTS = 1; // seconds of tumble
export const MOGUL_SLOW = 0.6; // what a mogul leaves of your speed
export const WOBBLE_SLOW = 0.8, WOBBLE_LASTS = 0.35; // a clipped flag pole: what it leaves of your speed, and how long you wobble (for the drawing)
export const FLAG_POINTS = 50; // style for going between a pair of flags
export const MARK_EVERY = 100; // metres between the marks called out as you pass them
export const MAX_DT = 0.05; // the longest moment step takes in one go (after the tab's been away), so nothing is skipped over

// ---------- Air and tricks ----------
// Seconds in the air off a ramp at TOP_SPEED (it goes with speed: a tuck flies further, a crawl
// barely leaves the snow), and the least and most it can be.
export const RAMP_AIR = 1.1, AIR_LEAST = 0.35, AIR_MOST = 1.6;
export const airFor = (speed: number) => clamp((RAMP_AIR * speed) / TOP_SPEED, AIR_LEAST, AIR_MOST);
export type Trick = "spin" | "flip" | "grab";
// Each trick: how long it takes, in seconds, and the points it's worth.
export const TRICKS: Record<Trick, { lasts: number; points: number }> = {
  grab: { lasts: 0.35, points: 75 }, // ↓
  spin: { lasts: 0.5, points: 100 }, // ← →, a full turn
  flip: { lasts: 0.7, points: 200 }, // ↑, all the way over
};
export const COMBO = 0.25; // each trick after the first in one jump is worth this much more again, times (the second ×1.25, the third ×1.5…)

// ---------- The chaser ----------
export const CHASER = { w: 28, h: 24 }; // its hitbox, px
export const CHASER_FIRST = 1500; // metres before it first comes
export const CHASER_WARN = 3; // seconds of warning at the top edge before it comes in
export const CHASER_GAP = 500; // metres after it's given up before it comes again
// Its speed, as a share of TOP_SPEED: on its first visit, how much more on each one after, and the
// most it ever gets to (always under a straight tuck's TUCK, so a tuck straight down still pulls away).
export const CHASE_SPEED = 1.1, CHASE_FASTER = 0.05, CHASE_MOST = TUCK * 0.95;
export const chaserSpeed = (visit: number) => TOP_SPEED * Math.min(CHASE_MOST, CHASE_SPEED + Math.max(0, visit - 1) * CHASE_FASTER);
export const CHASER_LOST = 0.4; // the share of TOP_SPEED it slows to while you're in the air and it's lost you
export const CHASER_EASE = 0.5; // seconds: how quickly its speed eases to where it's going (a time constant, as EASE_UP)
export const GIVEUP_BEHIND = 300; // px above the window's top edge it can fall before it gives up
export const CHASER_WANDER = 70; // px/s it wanders off at, toward the nearer side, once it's given up
export const POUNCE = 70; // px from you, middle to middle, it's close enough to leap (for the drawing)

// ---------- Huts ----------
export const HUT_EVERY = 2000; // metres between huts (the first is at this many, too)
export const DOOR = 24; // px: the door, in the middle of the hut's box, across
export const HUT_CLEAR = 60; // px kept free of anything else above and below a hut, to line up the door

// ---------- What's on the slope ----------
export type Kind = "tree" | "rock" | "stump" | "mogul" | "flags" | "skier" | "ramp" | "hut";
// What touching one does: a ramp's air is "launch", a hut's door "shelter" (its walls crash).
export type Effect = "crash" | "bump" | "wobble" | "launch" | "shelter";
// Each kind's hitbox (w, h, px: the same whatever look it's drawn in), what hitting it does, and
// whether a hop clears it. (For flags, the box is one pole's; a pair stands GATE apart.)
export const KINDS: Record<Kind, { w: number; h: number; hit: Effect; low: boolean }> = {
  tree: { w: 18, h: 22, hit: "crash", low: false }, // the trunk and lowest boughs: the drawing's wider
  rock: { w: 20, h: 12, hit: "crash", low: true },
  stump: { w: 14, h: 10, hit: "crash", low: true },
  mogul: { w: 30, h: 12, hit: "bump", low: true }, // (a hop goes over it, too)
  flags: { w: 4, h: 16, hit: "wobble", low: false },
  skier: { w: 12, h: 14, hit: "crash", low: false },
  ramp: { w: 40, h: 14, hit: "launch", low: true }, // (hop it, and you don't take off)
  hut: { w: 72, h: 28, hit: "shelter", low: false }, // the door's DOOR wide in the middle; the rest is wall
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
export const RAMPS_ON_LANE = 0.6; // the chance a ramp is laid at the lane's edge, half in it (so it's there to take)

// What a patch is made of: how likely each kind is (against the others), and at most how many a
// patch. (Huts aren't rolled: they're laid every HUT_EVERY metres.)
const MIX = (metres: number): { kind: Kind; weight: number; most: number }[] => [
  { kind: "tree", weight: 5, most: Infinity },
  { kind: "rock", weight: 2, most: Infinity },
  { kind: "stump", weight: 1.5, most: Infinity },
  { kind: "mogul", weight: 2, most: Infinity },
  { kind: "flags", weight: 1, most: 1 },
  { kind: "skier", weight: metres >= SKIERS_FROM ? 1 : 0, most: 2 },
  { kind: "ramp", weight: 1, most: 1 },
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
  heldY: number; // ↑ or ↓ held last moment (-1, 0, 1): in the air, a trick starts only on a fresh press
  air: number; airLasts: number; // seconds left in the air off a ramp, and how long that jump is in all
  trick: Trick | null; trickDir: number; trickLeft: number; // the trick under way (its way round, -1 or 1), and seconds left of it
  tricks: Trick[]; airPoints: number; // the tricks finished this jump, and what they're worth so far
  inside: number; // the id of the hut you're going through, or 0
};
export type Chaser = {
  // away: not about (it comes at `next` metres). warning: about to come in at the top, `warn`
  // seconds from now. chasing: after you. leaving: it's given up, and is wandering off.
  mode: "away" | "warning" | "chasing" | "leaving";
  x: number; y: number; // its middle, on the slope (while warning: just above the window's top edge, where it'll come in)
  speed: number; // px/s
  warn: number; // seconds left of the warning
  next: number; // metres at which it next comes, while away
  visits: number; // how many times it's come (counting this one)
  lost: boolean; // chasing, but you're in the air and it's lost you
};
export type Game = {
  seed: number; clock: number;
  rider: Rider;
  chaser: Chaser;
  over: boolean; // caught: the run's over, and step does nothing more
  things: Obstacle[]; // what's on the slope from just above the window to a patch or so below it
  laid: number; lane: number; nextId: number; // patches laid so far, where the clear lane ended, the next thing's id
  metres: number; style: number; score: number; // score is metres plus style
  best: number; beaten: boolean; // the best score (as passed in, then raised as you beat it); beaten this run
  nextMark: number; // the next mark to call out, metres
};
// What the keys say this moment. x: ← -1, → 1. y: ↑ -1 (snowplough), ↓ 1 (tuck). hop: Space, only on the frame it goes down.
// In the air off a ramp the same keys are tricks: x a spin, y -1 a flip, y 1 a grab (the rider
// remembers what was held, so holding a key doesn't start another).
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
  | { type: "best" } // just beat the best score passed in
  | { type: "launch"; id: number; x: number; y: number; air: number } // off a ramp: air is the seconds it'll last
  | { type: "trick"; trick: Trick; dir: number; points: number } // a trick finished in the air
  | { type: "land"; x: number; y: number; tricks: Trick[]; points: number } // a clean landing: the tricks' points added to style
  | { type: "bail"; trick: Trick; x: number; y: number } // landed mid-trick: a crash (a tumble follows, as after "crash")
  | { type: "warn"; x: number } // the chaser's coming, in from the top at about this x
  | { type: "chase"; x: number; y: number } // it's come in at the top
  | { type: "lose" } // you've taken off while it's chasing: it's lost you, and slows
  | { type: "hut"; id: number; x: number; y: number } // in through a hut's door
  | { type: "giveup"; why: "hut" | "lost"; x: number; y: number } // it's given up, and wanders off
  | { type: "caught"; x: number; y: number }; // the run's over
// The events the shared pieces give: the rider's own, and the chaser's (with a take-off, which loses it, and a hut).
export type RiderEvent = Extract<SlopeEvent, { type: "up" | "hop" | "step" | "trick" | "land" | "bail" }>;
export type ChaseEvent = Extract<SlopeEvent, { type: "launch" | "lose" | "warn" | "chase" | "hut" | "giveup" | "caught" }>;
// Where the shared pieces put their events: a list of the game's own (SlopeEvent[], or Avalanche's LapEvent[]).
export type Out<E> = { push(...events: E[]): unknown };
// What the helpers below need: a Game, or anything else with a rider (and a chaser), such as Avalanche's Run.
type Riding = { rider: Rider };
type Chased = { rider: Rider; chaser: Chaser };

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
// Each patch (or, in Avalanche, each lap) has its own roll, from the run's seed and its number.
export const rollFor = (seed: number, n: number) => seeded((seed ^ Math.imul(n + 1, 0x9e3779b1)) >>> 0);

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const patchTop = (i: number) => START_CLEAR + i * PATCH;

// A rider at (x, y), standing still and facing straight down.
export function newRider(x: number, y: number): Rider {
  return {
    x, y, angle: 0, speed: 0, held: 0, steerIn: 0, hop: 0, hopCool: 0, down: 0, slide: 0, wobble: 0,
    heldY: 0, air: 0, airLasts: 0, trick: null, trickDir: 1, trickLeft: 0, tricks: [], airPoints: 0, inside: 0,
  };
}
// A chaser that isn't about yet: it comes at `next` (Descent's metres; Avalanche's lap).
export const newChaser = (x: number, next: number): Chaser => ({ mode: "away", x, y: 0, speed: 0, warn: 0, next, visits: 0, lost: false });

// A new run. `best`: the best score so far, kept by the page.
export function newGame(seed: number, field: Field, best = 0): Game {
  const g: Game = {
    seed: seed >>> 0, clock: 0,
    rider: newRider(field.width / 2, 0),
    chaser: newChaser(field.width / 2, CHASER_FIRST),
    over: false,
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
// In the air: a hop, or off a ramp.
export const airborne = (g: Riding) => g.rider.hop > 0 || g.rider.air > 0;
export const tumbling = (g: Riding) => g.rider.down > 0;
// How high the hop is right now, 0 (on the snow) to 1 (the top of it): for the drawing.
export const hopHeight = (g: Riding) => (g.rider.hop > 0 ? Math.sin(Math.PI * (1 - g.rider.hop / HOP_LASTS)) : 0);
// How high off the snow right now, hop or ramp, 0 to 1 (the top of it): for the drawing.
export const airHeight = (g: Riding) => (g.rider.air > 0 ? Math.sin(Math.PI * (1 - g.rider.air / g.rider.airLasts)) : hopHeight(g));
// The trick under way, if there is one: its way round (-1 or 1; 1 for a flip or a grab) and how far through it, 0 to 1.
export function trickNow(g: Riding): { trick: Trick; dir: number; progress: number } | null {
  const r = g.rider;
  return r.trick ? { trick: r.trick, dir: r.trickDir, progress: 1 - r.trickLeft / TRICKS[r.trick].lasts } : null;
}
// Going through a hut's door: nothing can catch you.
export const inHut = (g: Riding) => g.rider.inside !== 0;
// How far through the chaser's warning, 0 to 1 (0 when it isn't warning).
export const chaserWarning = (g: Chased) => (g.chaser.mode === "warning" ? 1 - g.chaser.warn / CHASER_WARN : 0);
// Close enough to leap: for the drawing's pounce.
export const pouncing = (g: Chased) =>
  g.chaser.mode === "chasing" && !g.chaser.lost && Math.hypot(g.rider.x - g.chaser.x, g.rider.y - g.chaser.y) < POUNCE;
export const chaserBox = (c: Chaser): Box => ({ x: c.x, y: c.y, ...CHASER });
// Which way the rider's facing, in radians from straight down (negative: to the left).
export const heading = (g: Riding) => g.rider.angle * ANGLE_STEP;
export const riderBox = (r: Rider): Box => ({ x: r.x, y: r.y, ...RIDER });
// The boxes a thing can be hit on, where it is now: one, or a pair of flags' two poles.
export function boxesOf(o: Obstacle): Box[] {
  const { w, h } = KINDS[o.kind];
  if (o.kind === "flags") return [{ x: o.x - GATE / 2, y: o.y, w, h }, { x: o.x + GATE / 2, y: o.y, w, h }];
  return [{ x: o.x, y: o.y, w, h }];
}
export const overlaps = (a: Box, b: Box) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;
// A hut's walls, as what the rider's box crashes into: either side of the door, each pulled in
// by half the rider's width, so the rider's box touches one only once their middle is past the
// door's edge. (A rider straddling the door frame is let in: it's their middle that counts.)
export function hutWalls(o: { x: number; y: number }): Box[] {
  const { w, h } = KINDS.hut, inner = DOOR / 2 + RIDER.w / 2, ww = w / 2 - inner;
  return [-1, 1].map((side) => ({ x: o.x + side * (inner + ww / 2), y: o.y, w: ww, h }));
}
// Where a box is against a hut standing at `at`: in its doorway, into a wall, or not at it at all.
export function atHut(me: Box, at: { x: number; y: number }): "door" | "wall" | null {
  if (!overlaps(me, { x: at.x, y: at.y, w: KINDS.hut.w, h: KINDS.hut.h })) return null;
  return hutWalls(at).some((b) => overlaps(me, b)) ? "wall" : "door";
}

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
  if (kind === "mogul" || kind === "ramp") return []; // a ramp only puts you in the air: it can stand in the lane
  if (kind === "flags") return boxesOf(newObstacle(kind, x, y));
  if (kind === "hut") return hutWalls(newObstacle(kind, x, y));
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

// Whether patch i has a hut: the one each HUT_EVERY metres falls in.
export function hutIn(i: number): boolean {
  const top = patchTop(i), every = HUT_EVERY * PX_PER_M;
  return Math.ceil(top / every) * every < top + PATCH;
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
  // A hut, if this patch has one: first, across the lane halfway down, with clear snow above and
  // below it (everything else is laid round that).
  if (hutIn(i)) {
    const { w: hw, h: hh } = KINDS.hut, y = top + PATCH / 2;
    const x = w < hw ? w / 2 : clamp(laneAt(y), hw / 2, w - hw / 2);
    placed.push({ o: newObstacle("hut", x, y, g.nextId++), room: { x, y, w: hw, h: hh + 2 * HUT_CLEAR } });
  }
  for (let n = 0; n < want; n++) {
    const kind = pick(rand, mix.filter((m) => m.weight > 0 && (count.get(m.kind) ?? 0) < m.most));
    const half = roomOf(kind);
    if (w < 2 * half.w) continue;
    for (let t = 0; t < TRIES; t++) {
      // Kept inside the patch, top to bottom, so the lane it's laid round is a straight line across it.
      const y = top + half.h + rand() * (PATCH - 2 * half.h);
      // A pair of flags on the lane straddles it; a ramp on the lane stands at one of its edges, half in it.
      const x =
        kind === "flags" && rand() < GATES_ON_LANE ? laneAt(y)
        : kind === "ramp" && rand() < RAMPS_ON_LANE ? laneAt(y) + (rand() < 0.5 ? -1 : 1) * (LANE / 2)
        : half.w + rand() * (w - 2 * half.w);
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
// Changes `g`, and answers what happened in it. Once the run's over (caught), it does nothing.
export function step(g: Game, input: Input, dt: number, field: Field): SlopeEvent[] {
  if (g.over) return [];
  const events: SlopeEvent[] = [];
  const r = g.rider;
  dt = Math.min(dt, MAX_DT);
  g.clock += dt;
  g.style += moveRider(r, input, dt, field, events);

  layOut(g, field);
  // Other skiers drift back and forth (one who's been knocked over stays down).
  for (const o of g.things) {
    if (o.kind !== "skier" || o.hit) continue;
    o.x += o.dir * SKIER_DRIFT * dt;
    if (Math.abs(o.x - o.home) >= SKIER_ROAM) { o.x = o.home + Math.sign(o.x - o.home) * SKIER_ROAM; o.dir = -o.dir; }
  }
  r.inside = 0;
  if (r.down === 0 && r.air === 0) collide(g, events);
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
  chase(g, dt, field, events);
  if (g.score > g.best) {
    if (!g.beaten && g.best > 0) events.push({ type: "best" });
    g.beaten = true;
    g.best = g.score;
  }
  return events;
}

// ---------- The rider, one moment (Avalanche's too) ----------
// Moves the rider on by `dt` (already no more than MAX_DT): a tumble, the air off a ramp (tricks,
// and landing or bailing), or on the snow (steering, speed, the hop). `pace` is a share of every
// speed the angle sets (Descent's is always 1; Avalanche's grows a lap at a time). Answers the
// style a clean landing has just earned, for the caller to add (0 otherwise). Nothing here hits
// anything: that's the caller's, with `fall` and `launch`.
export function moveRider(r: Rider, input: Input, dt: number, field: Field, out: Out<RiderEvent>, pace = 1): number {
  r.hopCool = Math.max(0, r.hopCool - dt);
  r.wobble = Math.max(0, r.wobble - dt);
  const dir = Math.sign(input.x), updown = Math.sign(input.y);

  if (r.down > 0) {
    // Tumbling: sliding on the way you were going, slowing to a stop. No steering, and nothing
    // else can hit you while you're already down.
    r.down -= dt;
    r.speed = Math.max(0, r.speed - r.slide * dt);
    move(r, dt, field);
    // (An arrow held through the tumble waits its delay once you're up, rather than turning you at once.)
    r.held = dir;
    r.heldY = updown;
    r.steerIn = STEER_DELAY;
    if (r.down <= 0) {
      // Up facing straight down, from a standstill: pointed the way the run goes, so one tap
      // either way steers round whatever's next, with a moment to pick before the speed builds.
      // (Sideways would leave you stepping across; keeping your speed would put you straight into the next thing.)
      Object.assign(r, { down: 0, slide: 0, angle: 0, speed: 0 });
      out.push({ type: "up", x: r.x, y: r.y });
    }
    return 0;
  }
  if (r.air > 0) {
    // In the air off a ramp: the angle and speed you took off with, and the arrows are tricks.
    if (r.trick) {
      r.trickLeft -= dt;
      if (r.trickLeft <= 0) {
        const points = Math.round(TRICKS[r.trick].points * (1 + COMBO * r.tricks.length));
        r.tricks.push(r.trick);
        r.airPoints += points;
        out.push({ type: "trick", trick: r.trick, dir: r.trickDir, points });
        Object.assign(r, { trick: null, trickDir: 1, trickLeft: 0 });
      }
    }
    // A trick starts on a press, one at a time: ← → spin, ↑ flip, ↓ grab.
    if (!r.trick) {
      const t: Trick | null = dir !== 0 && dir !== r.held ? "spin" : updown !== 0 && updown !== r.heldY ? (updown < 0 ? "flip" : "grab") : null;
      if (t) Object.assign(r, { trick: t, trickDir: t === "spin" ? dir : 1, trickLeft: TRICKS[t].lasts });
    }
    r.held = dir;
    r.heldY = updown;
    r.steerIn = STEER_DELAY; // (as after a tumble: an arrow held as you land waits its delay)
    move(r, dt, field);
    r.air = Math.max(0, r.air - dt);
    return r.air === 0 ? land(r, out) : 0;
  }
  const tuck = updown > 0, plough = updown < 0;
  // Steering: a press steps at once; held, it steps again after STEER_DELAY, then every STEER_REPEAT.
  // Past fully sideways there's nowhere left to turn: stopped, that steps you across instead.
  r.steerIn -= dt;
  if (dir !== 0 && (dir !== r.held || r.steerIn <= 0)) {
    r.steerIn = (dir !== r.held ? STEER_DELAY : STEER_REPEAT) * (tuck ? TUCK_STEER : 1);
    if (r.angle !== dir * ANGLES) r.angle += dir;
    else if (r.speed < STOPPED) {
      r.x += dir * STEP_ACROSS;
      out.push({ type: "step", dir });
    }
  }
  r.held = dir;
  r.heldY = updown;
  // Speed eases toward what the angle (and tuck or snowplough) sets, at the pace.
  const target = TOP_SPEED * GLIDE[Math.abs(r.angle)] * (tuck ? TUCK : 1) * (plough ? PLOUGH : 1) * pace;
  const ease = target > r.speed ? EASE_UP : plough ? EASE_PLOUGH : EASE_DOWN;
  r.speed += (target - r.speed) * (1 - Math.exp(-dt / ease));
  if (Math.abs(target - r.speed) < 0.5) r.speed = target;
  // The hop.
  r.hop = Math.max(0, r.hop - dt);
  if (input.hop && r.hop === 0 && r.hopCool === 0) {
    r.hop = HOP_LASTS;
    r.hopCool = HOP_COOL;
    out.push({ type: "hop", x: r.x, y: r.y });
  }
  move(r, dt, field);
  return 0;
}

function move(r: Rider, dt: number, field: Field) {
  const th = r.angle * ANGLE_STEP;
  r.x = clamp(r.x + Math.sin(th) * r.speed * dt, RIDER.w / 2, field.width - RIDER.w / 2);
  r.y += Math.cos(th) * r.speed * dt;
}

// Down from a ramp's air: clean, and the tricks score (answered, for the style); mid-trick, a bail.
function land(r: Rider, out: Out<RiderEvent>): number {
  let points = 0;
  if (r.trick) {
    out.push({ type: "bail", trick: r.trick, x: r.x, y: r.y });
    fall(r);
  } else {
    points = r.airPoints;
    out.push({ type: "land", x: r.x, y: r.y, tricks: [...r.tricks], points });
  }
  Object.assign(r, { air: 0, trick: null, trickDir: 1, trickLeft: 0, tricks: [], airPoints: 0 });
  return points;
}

// Down in a tumble, from the speed you were going.
export function fall(r: Rider) {
  r.down = CRASH_LASTS;
  r.slide = r.speed / CRASH_LASTS;
  r.hop = 0;
  r.wobble = 0;
}

// Off a ramp (or, in Avalanche, a heading: `id` and where it is are for the drawing): in the air
// for as long as the speed says, and if the chaser's after you, it's lost you.
export function launch(r: Rider, c: Chaser, id: number, x: number, y: number, out: Out<ChaseEvent>) {
  const air = airFor(r.speed);
  Object.assign(r, { air, airLasts: air, hop: 0, trick: null, trickDir: 1, trickLeft: 0, tricks: [], airPoints: 0 });
  out.push({ type: "launch", id, x, y, air });
  if (c.mode === "chasing") out.push({ type: "lose" });
}

// In at a hut's door: sheltered while you're going through, and (the first time) the chaser gives up on you.
export function goInside(r: Rider, c: Chaser, hut: { id: number; x: number; y: number; passed: boolean }, out: Out<ChaseEvent>) {
  r.inside = hut.id;
  if (hut.passed) return;
  hut.passed = true;
  out.push({ type: "hut", id: hut.id, x: hut.x, y: hut.y });
  if (c.mode === "chasing" || c.mode === "warning") giveUp(c, "hut", out);
}

// What the rider's run into this moment. The first thing that takes them down (or up, off a ramp) ends it.
function collide(g: Game, events: SlopeEvent[]) {
  const r = g.rider, me = riderBox(r), air = r.hop > 0;
  for (const o of g.things) {
    const k = KINDS[o.kind];
    if (o.hit || (air && k.low)) continue;
    if (!boxesOf(o).some((b) => overlaps(me, b))) continue;
    if (k.hit === "shelter" && atHut(me, o) === "door") {
      goInside(r, g.chaser, o, events);
      continue;
    }
    o.hit = true;
    if (k.hit === "crash" || k.hit === "shelter") {
      fall(r);
      events.push({ type: "crash", kind: o.kind, id: o.id, x: o.x, y: o.y });
      return;
    }
    if (k.hit === "launch") {
      launch(r, g.chaser, o.id, o.x, o.y, events);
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

// ---------- The chaser, one moment ----------
function chase(g: Game, dt: number, field: Field, events: SlopeEvent[]) {
  const c = g.chaser, r = g.rider;
  const top = r.y - riderOnScreen(field); // the window's top edge, on the slope
  if (c.mode === "away") {
    if (g.metres >= c.next) warnChaser(c, r, top, events);
    return;
  }
  const after = moveChaser(c, r, dt, { top, comeIn: top - CHASER.h / 2, giveUp: top - GIVEUP_BEHIND, width: field.width, pace: 1 }, events);
  if (after === "gone") c.next = g.metres + CHASER_GAP;
  if (after === "caught") g.over = true;
}

// Coming: a warning at the window's top edge (`top`, in the frame the rider's y is in), about where
// the rider is across.
export function warnChaser(c: Chaser, r: Rider, top: number, out: Out<ChaseEvent>) {
  Object.assign(c, { mode: "warning", warn: CHASER_WARN, x: r.x, y: top - CHASER.h / 2, speed: 0, lost: false });
  c.visits++;
  out.push({ type: "warn", x: c.x });
}

// Where the chaser's played out this moment, all in the frame the rider's y is in: the window's
// top edge; the y it comes in at once the warning's run out (its middle); the line it gives up
// past, falling behind (its bottom edge above it); the window's width; and the pace its speeds are times.
export type ChaseFrame = { top: number; comeIn: number; giveUp: number; width: number; pace: number };

// One moment of a chaser that's about (warning, chasing or leaving; an "away" one is left as it
// is). Answers "gone" when it's wandered out of the window and is away again (the caller says
// when it next comes, in `next`), "caught" when it's got the rider (the caller ends the run), or null.
export function moveChaser(c: Chaser, r: Rider, dt: number, f: ChaseFrame, out: Out<ChaseEvent>): "gone" | "caught" | null {
  if (c.mode === "away") return null;
  if (c.mode === "warning") {
    c.y = f.top - CHASER.h / 2; // just out of sight, keeping up with the window
    c.warn = Math.max(0, c.warn - dt);
    if (c.warn > 0) return null;
    Object.assign(c, { mode: "chasing", y: f.comeIn, speed: chaserSpeed(c.visits) * f.pace });
    out.push({ type: "chase", x: c.x, y: c.y });
    return null;
  }
  if (c.mode === "leaving") {
    // Wandering off to the nearer side, until it's out of the window (above it, or off a side).
    c.x += (c.x < f.width / 2 ? -1 : 1) * CHASER_WANDER * dt;
    if (c.y + CHASER.h / 2 <= f.top || c.x + CHASER.w / 2 <= 0 || c.x - CHASER.w / 2 >= f.width) {
      Object.assign(c, { mode: "away", speed: 0 });
      return "gone";
    }
    return null;
  }
  // Chasing: straight for you, at its speed, or, while you're in the air off a ramp, it's lost
  // you: it slows and carries on down the hill.
  c.lost = r.air > 0;
  const want = (c.lost ? TOP_SPEED * CHASER_LOST : chaserSpeed(c.visits)) * f.pace;
  c.speed += (want - c.speed) * (1 - Math.exp(-dt / CHASER_EASE));
  const dx = r.x - c.x, dy = r.y - c.y, d = Math.hypot(dx, dy), go = c.speed * dt;
  if (c.lost) c.y += go;
  else if (d > 0) {
    const k = Math.min(go, d) / d; // (never past you)
    c.x += dx * k;
    c.y += dy * k;
  }
  if (c.y + CHASER.h / 2 < f.giveUp) {
    giveUp(c, "lost", out);
    return null;
  }
  if (r.hop === 0 && r.air === 0 && r.inside === 0 && overlaps(chaserBox(c), riderBox(r))) {
    out.push({ type: "caught", x: r.x, y: r.y });
    return "caught";
  }
  return null;
}

// It's given up on you, and wanders off.
export function giveUp(c: Chaser, why: "hut" | "lost", out: Out<ChaseEvent>) {
  Object.assign(c, { mode: "leaving", lost: false, warn: 0 });
  out.push({ type: "giveup", why, x: c.x, y: c.y });
}
