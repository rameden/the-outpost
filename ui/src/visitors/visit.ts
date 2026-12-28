// A decoration's visitors: now and then a little figure (Winter's elves, Halloween's spooks, New
// Year's dwarves: cousins of Barnstorm's builders, drawn the same way, a pixel at a time) walks in
// from the side of the window, along the bottom or somewhere up it, says something, does one
// small job and goes.
//
// This file is what a visit is and how one is planned, and knows nothing of the page: a cast
// (elves.ts, spooks.ts, dwarves.ts) is who comes, what they say and the jobs they do; a job is its lines, how
// long it takes, and what's in the visitor's hands and on the floor while it's done; planVisit
// rolls the dice for the next one. Visitors.tsx puts it on the page; how it moves is
// styles/visitors.css, by way of the moves in moves.ts.

export type Paint = Record<string, string>;
// A drawing: rows of letters, a letter a colour (by its paint), a dot nothing.
export interface Drawing { rows: readonly string[]; paint: Paint }

export const STAGES = ["in", "hello", "work", "done", "out"] as const;
export type Stage = (typeof STAGES)[number];

// One thing on the page: a drawing, or with no rows a plain box (w × h px, filled, perhaps with
// more parts inside it, placed from its own corner).
export interface Part extends Partial<Drawing> {
  k: string;             // its class: what the stylesheet and the tests know it by
  x: number;             // px ahead of where the visitor stands (it's drawn as if facing right)...
  y: number | string;    // ...and up from the floor
  w?: number;
  h?: number;
  fill?: string;
  a?: readonly string[]; // how it moves: CSS animations, from moves.ts
  vars?: Record<string, string>;
  kids?: readonly Part[];
}
// Something in the visitor's hands: there for the stages it names (all of them, if none), and
// moving while the work is done, if it says how.
// (A held thing is placed from the corner of the figure's own box, behind its back foot, not from where it stands.)
export interface Held extends Part { on?: readonly Stage[]; busy?: string }

// What the visitor itself does while it works: looks busy (if nothing's said), or stands still,
// hops, dances, sways, lies down, climbs, skates out and back, jumps once, or flies a lap over the page.
export type Pose = "still" | "hop" | "dance" | "sway" | "lie" | "climb" | "skate" | "jump" | "soar";

export interface Job {
  name: string;
  share?: number;                             // how often it comes up, against the others (1, if not said)
  hello: readonly string[];                   // what's said about the job before it starts...
  done: readonly string[];                    // ...and once it's done
  ms?: number;                                // how long the work takes (WORK_MS, if not said)
  travel?: { speed: number; span: number };   // the work is done on the move: px a second, over this much floor, back towards its edge
  pops?: boolean;                             // it doesn't walk in: it comes up from under the edge where it stands
  pose?: Pose;
  ground?: boolean;                           // it's done on the window's bottom edge (in Winter's drift), never up the window
  by?: readonly string[];                     // the only kinds of figure that do it, by name (any of the cast's, if not said)
  held?: (v: Visit) => readonly Held[];
  parts?: (v: Visit) => readonly Part[];      // what the job puts on the floor, from when the work starts
}

// One kind of figure: nine pixels by eleven, the last two rows its legs.
export interface Look {
  name: string;
  frames: readonly [readonly string[], readonly string[]]; // the figure, with its legs one way and the other
  paint: Paint;
  glitter?: readonly [Drawing, Drawing];      // sparkles on its clothes, turn and turn about
  floats?: boolean;                           // it has no feet to put down: it hovers
}

// Something that happened in the camp that a visitor may drop by about (camp.service.ts says them,
// as MOMENT in bus.service.ts): an expedition set out, finished, failed, or a quest's work was
// merged back in.
export const MOMENTS = ["start", "done", "failed", "merged"] as const;
export type Moment = (typeof MOMENTS)[number];
// How a cast answers one: one of these jobs (by name), and one of these lines as it turns up.
export interface Answer { jobs: readonly string[]; hello: readonly string[] }

export interface Cast {
  id: string;
  event: string;                              // the window event that asks for one now (its detail: a job's name, or nothing)
  looks: readonly Look[];                     // the kinds of figure that come: one, or several to pick from
  greetings: readonly string[];               // what one says as it turns up, more often than not
  jobs: readonly Job[];
  on?: Partial<Record<Moment, Answer>>;       // the moments it drops by for, and what it does about them
  pokes?: readonly string[];                  // what one says when you click it (the third click sends it off)
}

export interface Visit {
  job: Job;
  look: Look;    // which of the cast's figures came
  side: -1 | 1;  // the edge it comes in from, and leaves by: -1 the left, 1 the right
  start: number; // where it starts and ends, just off that edge (all of these are px from the window's left)
  x: number;     // where it stops to say hello
  to: number;    // where the job leaves it: x, unless it worked its way back towards its edge
  width: number; // the window's, when it came: what it says opens towards the middle of it
  rise: number;  // how far up the window it walks (0 the bottom, 1 as high as leaves room for its job above it)
  hello: string;
  done: string;
  a: number;     // two rolls of the dice (0 to 1) for a job with a choice to make: which paper, which toy
  b: number;
  dx: number;    // a throw: how far ahead of it it lands, and how far up (dy is negative)
  dy: number;
  straight?: boolean; // it was sent for: it goes straight to work, with no hello first
}

export const WALK = 95;           // px a second
const OFF = 40;                   // px off the edge it starts from
const SAY = { hello: 2400, done: 2000 };
export const WORK_MS = 3600;
const HALF = 14;                  // half a figure's width (px), to either side of where it stands
const POP = 450, GONE = 1600;     // popping up from below the edge; and the least a leaving takes, so what was made has time to go
const BOTTOM = 0.25;              // how many walk along the bottom of the window, the rest somewhere up it

// How often they come, from never to all the time: the first a little after the page opens, and
// then one every so often after the last has gone (ms, at the least and the most).
export interface Pace { name: string; first: readonly [number, number]; every: readonly [number, number] }
export const VISIT_PACES: readonly (Pace | null)[] = [
  null,
  { name: "Rarely", first: [60_000, 180_000], every: [240_000, 600_000] },
  { name: "Now and then", first: [20_000, 50_000], every: [90_000, 240_000] },
  { name: "Often", first: [8_000, 20_000], every: [30_000, 90_000] },
  { name: "All the time", first: [3_000, 8_000], every: [8_000, 25_000] },
];
export const PACE = 3; // unless you choose another

const lerp = (range: readonly [number, number], t: number) => range[0] + (range[1] - range[0]) * t;
export const pick = <T,>(from: readonly T[], roll: number): T => from[Math.min(from.length - 1, Math.floor(roll * from.length))];

// Who turns up next in a window this wide. lately: the names of the jobs done and the lines said
// a little while back, so the next one does and says something else (while there's anything else
// left). only: the job asked for by name.
// answer: the moment it came about, which picks the job (if only doesn't) and what's said first.
export function planVisit(cast: Cast, width: number, rand: () => number = Math.random, lately: ReadonlySet<string> = new Set(), only?: Job, answer?: Answer): Visit {
  const fresh = <T,>(all: readonly T[], name: (one: T) => string) => { const left = all.filter((one) => !lately.has(name(one))); return left.length ? left : all; };
  const asked = answer ? cast.jobs.filter((j) => answer.jobs.includes(j.name)) : [];
  const jobs = asked.length ? fresh(asked, (j) => j.name) : fresh(cast.jobs, (j) => j.name);
  let roll = rand() * jobs.reduce((sum, j) => sum + (j.share ?? 1), 0);
  const job = only ?? jobs.find((j) => (roll -= j.share ?? 1) < 0) ?? jobs[jobs.length - 1];
  const side = rand() < 0.5 ? -1 : 1;
  const inward = -side;
  const edge = side < 0 ? 0 : width;
  // It stops anywhere from a little way in from its edge to well across the window, leaving room
  // ahead of it for what its job puts down.
  const depth = lerp([110, Math.max(140, width - 240)], rand());
  const to = Math.round(edge + inward * depth);
  const by = cast.looks.filter((look) => job.by?.includes(look.name));
  const say = (lines: readonly string[]) => pick(fresh(lines, (line) => line), rand());
  return {
    job, side, to,
    start: edge - inward * OFF,
    // Work done on the move starts further in and comes back out.
    x: job.travel ? Math.round(to + inward * Math.min(job.travel.span, Math.max(60, width - depth - 60))) : to,
    hello: answer ? say(answer.hello) : say(rand() < 0.6 ? cast.greetings : job.hello),
    done: say(job.done),
    a: rand(),
    b: rand(),
    dx: Math.round(lerp([110, 190], rand())),
    dy: -Math.round(lerp([120, 210], rand())),
    look: pick(by.length ? by : cast.looks, rand()),
    width,
    // Now and then along the bottom, as it used to; more often somewhere up the window.
    rise: job.ground || rand() < BOTTOM ? 0 : rand(),
  };
}

// The same visit, sent to work a stretch it was asked to: from x (where it stops and starts) back
// to to, coming in from the edge nearer to (so it works back towards that edge, as travel does),
// and straight to work: whoever asked is waiting for it.
export function placeVisit(v: Visit, x: number, to: number): Visit {
  const side = to < x ? -1 : 1;
  return { ...v, side, x: Math.round(x), to: Math.round(to), start: side < 0 ? -OFF : v.width + OFF, straight: true };
}

// The same visit, stopped and worked clear of what stands on the window's bottom edge (the
// Composer: each of blocked is its left and right), where it would be in front of it. Only one
// walking the bottom is moved, and only when it's in the way; with no room anywhere else it stays.
export function keepOff(v: Visit, blocked: readonly (readonly [number, number])[], rand: () => number): Visit {
  const free = (x: number, to: number) => blocked.every(([left, right]) => Math.max(x, to) + HALF <= left || Math.min(x, to) - HALF >= right);
  if (v.rise > 0 || free(v.x, v.to)) return v;
  const places: Pick<Visit, "side" | "start" | "x" | "to">[] = [];
  for (const side of [-1, 1] as const) {
    const edge = side < 0 ? 0 : v.width;
    for (let depth = 110; depth <= Math.max(140, v.width - 240); depth += 10) {
      const to = Math.round(edge - side * depth);
      // Work done on the move needs its whole stretch clear: half of it will do, if all of it won't fit.
      const span = v.job.travel ? Math.min(v.job.travel.span, Math.max(60, v.width - depth - 60)) : 0;
      const x = [span, span / 2].map((far) => Math.round(to - side * far)).find((at) => free(at, to));
      if (x !== undefined) places.push({ side, to, x, start: edge + side * OFF });
    }
  }
  return places.length ? { ...v, ...pick(places, rand()) } : v;
}

// The same visit, sent off before its work has started: it turns back from where it stopped, with
// nothing of the job to leave behind (what the work puts on the floor, or in its hands, never came to be).
export function turnBack(v: Visit): Visit {
  const { held } = v.job;
  return { ...v, to: v.x, job: { ...v.job, parts: undefined, held: held && ((of) => held(of).filter((thing) => !thing.on || thing.on.includes("hello") || !thing.on.includes("out"))) } };
}

// How long a stage of a visit lasts, in ms.
export function lasts(v: Visit, stage: Stage): number {
  const walk = (a: number, b: number, speed = WALK) => Math.round((Math.abs(a - b) / speed) * 1000);
  if (stage === "hello" || stage === "done") return SAY[stage];
  if (stage === "work") return v.job.travel ? walk(v.x, v.to, v.job.travel.speed) : v.job.ms ?? WORK_MS;
  if (v.job.pops) return stage === "in" ? POP : GONE; // up from under the edge, and back down
  return stage === "in" ? walk(v.start, v.x) : Math.max(GONE, walk(v.to, v.start));
}
