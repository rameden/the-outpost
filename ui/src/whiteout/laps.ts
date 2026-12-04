// Avalanche: Whiteout's second game, as rules. The page itself is the slope, under a thin haze.
// Nothing scrolls: the rider comes in at the top of the window and skis down it, and out of the
// bottom is in again at the top. That's a lap, and every lap is a little faster (PACE_*).
//
// The rider is Descent's (slope.ts's `moveRider`): the same seven angles, tuck and snowplough,
// hop, tumble, and the same air and tricks off a ramp. What's under them is the page, asked
// through a Ground (ground.ts's Piste, on the real page; a fake one in the tests) each moment
// they're on the snow and not tumbling:
//   plough   a word, an icon, a small button: flattened (the ground hides it), and its points scored.
//   solid    a picture or an avatar, a text box, a card: a crash, a tumble as in Descent. Each one can take
//            you down once a lap.
//   ramp     a heading: into the air, as off a Descent ramp, with the same tricks and bail. Each
//            one can send you up once a lap.
// In the air, off a heading or in a hop, you fly over the page and touch none of it (so a hop
// clears a solid thing as well as the words: the ground hides what it touches, so there's no
// asking it about only the tall things).
//
// The chaser is Descent's too (`warnChaser`, `moveChaser`): after lap CHASER_LAP, or sooner if you
// stand still for STILL_FOR seconds, a warning at the top edge and then in from the top, at most
// as close as Descent's ever comes in (a third of a window above you), so it never lands on you.
// Ramp air loses it, and if it falls as far behind you as it would in Descent it gives up. So it
// does when you ski in at a hut's door: a hut turns up on some laps (HUT_*), somewhere in the
// lower part of the window, and its walls crash you, as in Descent. Once it's given up it comes
// again CHASER_LAPS laps on (or when you next stand still), faster each visit. Caught is the end:
// `stepRun` does nothing more.
//
// When the rider goes out of the bottom and in at the top, a chaser that's after them goes up by
// the same, keeping its distance: it's as far behind as it was, now above the window, and comes
// back down into it. (A warning stays at the top edge; one wandering off carries on wandering.)
//
// The score is the points of what's flattened, plus LAP_POINTS a lap done, plus style (tricks,
// and the builders the canvas says you've knocked over: `knock`). The best is kept by the page.
//
// Only arithmetic here, as in slope.ts. Coordinates are screen px: x from the window's left, y from its top.

import {
  CHASER, KINDS, MAX_DT, RIDER, STOPPED, GIVEUP_BEHIND,
  atHut, fall, goInside, launch, moveChaser, moveRider, newChaser, newRider, riderBox, riderOnScreen, rollFor, warnChaser,
  type Box, type Chaser, type Field, type Input, type Rider, type SlopeEvent,
} from "./slope.ts";

// The helpers that look only at the rider and the chaser are Descent's own, and take a Run as well.
export { airHeight, airborne, chaserWarning, heading, hopHeight, inHut, pouncing, trickNow, tumbling } from "./slope.ts";
export type { Box, Field, Input } from "./slope.ts";

// ---------- The ground (ground.ts's Piste; declared here as well, so neither imports the other) ----------
export type Under =
  | { what: "plough"; points: number; x: number; y: number; color: string } // flattened, and already hidden by the ground; color for the spray
  | { what: "solid"; id: number; x: number; y: number } // a crash
  | { what: "ramp"; id: number; x: number; y: number }; // a heading: into the air
export interface Ground {
  // What the rider's box runs into right now; [] is snow, or ground you ski over.
  // Ploughs (hides) what it flattens, each thing once. ids are stable for an element while it's on the page.
  touch(box: Box): Under[];
}

// ---------- Laps ----------
export const LAP_POINTS = 100; // score for each lap done
// The pace: a share of all Descent's speeds (the rider's, and the chaser's with it), on the first
// lap, how much more each lap after, and the most it gets to.
export const PACE_FIRST = 0.8, PACE_LAP = 0.06, PACE_MOST = 1.4;
export const paceFor = (lap: number) => Math.min(PACE_MOST, PACE_FIRST + (lap - 1) * PACE_LAP);
export const BUILDER_POINTS = 150; // style for knocking a builder over

// ---------- The chaser ----------
export const CHASER_LAP = 4; // the lap it first comes on (so: after lap 3), as the rider comes in at the top
export const CHASER_LAPS = 2; // laps after it's given up before it comes again
export const STILL_FOR = 3; // seconds standing still (slower than STOPPED, and not tumbling) that bring it sooner

// ---------- Huts ----------
export const HUT_FROM = 3, HUT_LAPS = 2; // the first lap with a hut, and laps from one to the next (3, 5, 7…)
export const HUT_EDGE = 60; // px a hut keeps from the window's sides
export const HUT_HIGH = 0.5, HUT_LOW = 0.8; // where its middle can be, down the window, as a share of its height

// ---------- The run ----------
export type Hut = {
  id: number; // -lap: its own, never a ground id
  x: number; y: number; // its middle (the door's in the middle of its top and bottom, DOOR across)
  passed: boolean; // you've been in at its door
  hit: boolean; // you've crashed into a wall: it's done with for this lap
};
export type Run = {
  seed: number; clock: number;
  rider: Rider; // its x and y on the screen
  chaser: Chaser; // in screen px; its `next` is the lap it next comes on
  over: boolean; // caught: the run's over, and stepRun does nothing more
  lap: number; // from 1
  pace: number; // this lap's share of the speeds (paceFor(lap))
  hit: number[]; // the ids that have taken you down or up this lap (each only once a lap)
  hut: Hut | null; // this lap's hut, if it has one
  still: number; // seconds stood still
  flattened: number; // pieces
  points: number; // what they were worth
  style: number; // tricks and builders
  score: number; // points + LAP_POINTS a lap done + style
  best: number; beaten: boolean; // the best score (as passed in, then raised as you beat it); beaten this run
};
// What just happened, for the drawing. Descent's shapes where they fit (a hut's wall is a `crash`
// with kind "hut", as in Descent), and Avalanche's own.
export type LapEvent =
  | Extract<SlopeEvent, {
    type: "up" | "hop" | "step" | "trick" | "land" | "bail" | "launch" | "lose" | "warn" | "chase" | "hut" | "giveup" | "caught" | "best" | "crash";
  }>
  | { type: "plough"; points: number; x: number; y: number; color: string }
  | { type: "smash"; id: number; x: number; y: number } // crashed into something solid (a tumble follows)
  | { type: "lap"; lap: number } // out of the bottom and in again at the top
  | { type: "knock"; x: number; y: number; points: number }; // from knock

// This lap's hut, if it has one: rolled from the run's seed and the lap, kept off the sides, in
// the lower part of the window.
export function hutFor(seed: number, lap: number, field: Field): Hut | null {
  if (lap < HUT_FROM || (lap - HUT_FROM) % HUT_LAPS !== 0) return null;
  const rand = rollFor(seed, lap), half = KINDS.hut.w / 2;
  const lo = HUT_EDGE + half, hi = field.width - HUT_EDGE - half;
  const x = hi < lo ? field.width / 2 : lo + rand() * (hi - lo);
  const y = field.height * (HUT_HIGH + rand() * (HUT_LOW - HUT_HIGH));
  return { id: -lap, x, y, passed: false, hit: false };
}

// A new run: the rider just in at the top, in the middle. `best`: the best score so far, kept by the page.
export function newRun(seed: number, field: Field, best = 0): Run {
  seed >>>= 0;
  return {
    seed, clock: 0,
    rider: newRider(field.width / 2, RIDER.h / 2),
    chaser: newChaser(field.width / 2, CHASER_LAP),
    over: false,
    lap: 1, pace: paceFor(1), hit: [], hut: hutFor(seed, 1, field), still: 0,
    flattened: 0, points: 0, style: 0, score: 0, best, beaten: false,
  };
}

const tally = (run: Run) => { run.score = run.points + LAP_POINTS * (run.lap - 1) + run.style; };

// ---------- One moment ----------
// Changes `run`, and answers what happened in it. `ground` is what's under the rider. Once the
// run's over (caught), it does nothing.
export function stepRun(run: Run, input: Input, dt: number, field: Field, ground: Ground): LapEvent[] {
  if (run.over) return [];
  const events: LapEvent[] = [];
  const r = run.rider, c = run.chaser;
  dt = Math.min(dt, MAX_DT);
  run.clock += dt;
  run.style += moveRider(r, input, dt, field, events, run.pace);
  run.still = r.speed < STOPPED && r.down === 0 ? run.still + dt : 0;

  // Out of the bottom (all of the rider) is in again at the top (just out of sight above it).
  if (r.y - RIDER.h / 2 >= field.height) {
    const by = field.height + RIDER.h;
    r.y -= by;
    if (c.mode === "chasing") c.y -= by; // keeping its distance
    run.lap++;
    run.pace = paceFor(run.lap);
    run.hit = [];
    run.hut = hutFor(run.seed, run.lap, field);
    events.push({ type: "lap", lap: run.lap });
  }

  // What's under you: on the snow and up, the hut (whose walls a hop doesn't clear, as in Descent),
  // and then, on the snow and out of the hut, the page.
  r.inside = 0;
  if (r.down === 0 && r.air === 0) {
    const hut = run.hut, at = hut && !hut.hit ? atHut(riderBox(r), hut) : null;
    if (hut && at === "door") goInside(r, c, hut, events);
    else if (hut && at === "wall") {
      hut.hit = true;
      fall(r);
      events.push({ type: "crash", kind: "hut", id: hut.id, x: hut.x, y: hut.y });
    } else if (r.hop === 0) touch(run, ground, events);
  }
  tally(run);

  // The chaser.
  const third = riderOnScreen(field); // Descent's rider is always this far below the window's top
  if (c.mode === "away") {
    if (run.lap >= c.next || run.still >= STILL_FOR) warnChaser(c, r, 0, events);
  } else {
    const frame = {
      top: 0,
      comeIn: Math.min(-CHASER.h / 2, r.y - third - CHASER.h / 2), // the top edge, or as far above you as in Descent if that's further
      giveUp: r.y - third - GIVEUP_BEHIND, // as far behind you as Descent's
      width: field.width, pace: run.pace,
    };
    const after = moveChaser(c, r, dt, frame, events);
    if (after === "gone") {
      c.next = run.lap + CHASER_LAPS;
      run.still = 0;
    }
    if (after === "caught") run.over = true;
  }

  if (run.score > run.best) {
    if (!run.beaten && run.best > 0) events.push({ type: "best" });
    run.beaten = true;
    run.best = run.score;
  }
  return events;
}

// The page under the rider's box: everything flattened scores; the first solid thing or heading
// not already used this lap takes you down or up, and anything else solid or a heading under you
// that moment is let be.
function touch(run: Run, ground: Ground, events: LapEvent[]) {
  const r = run.rider;
  let taken = false;
  for (const u of ground.touch(riderBox(r))) {
    if (u.what === "plough") {
      run.flattened++;
      run.points += u.points;
      events.push({ type: "plough", points: u.points, x: u.x, y: u.y, color: u.color });
      continue;
    }
    if (taken || run.hit.includes(u.id)) continue;
    run.hit.push(u.id);
    taken = true;
    if (u.what === "solid") {
      fall(r);
      events.push({ type: "smash", id: u.id, x: u.x, y: u.y });
    } else launch(r, run.chaser, u.id, u.x, u.y, events);
  }
}

// The canvas says the rider's knocked a builder over at (x, y): style, and the event for its shout.
// (Once the run's over it's worth nothing.)
export function knock(run: Run, x: number, y: number): Extract<LapEvent, { type: "knock" }> {
  const points = run.over ? 0 : BUILDER_POINTS;
  run.style += points;
  tally(run);
  return { type: "knock", x, y, points };
}
