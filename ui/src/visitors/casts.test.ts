// The casts (Winter's elves, Halloween's spooks, New Year's dwarves, Spring's bunnies, Autumn's critters, the arcade's sprites): enough to do and say that a visit doesn't
// feel like the last one, drawings with no slips in them, and visits that fit the window.
import { expect, test } from "vitest";
import { BUNNIES } from "./bunnies.ts";
import { CRITTERS } from "./critters.ts";
import { DWARVES, year } from "./dwarves.ts";
import { ELVES } from "./elves.ts";
import { SPOOKS } from "./spooks.ts";
import { SPRITES } from "./sprites.ts";
import { RARES } from "./rares.ts";
import { SLEIGH } from "./sleigh.ts";
import { SEASONS } from "../utils/seasons.ts";
import { MOMENTS, STAGES, lasts, planVisit, type Cast, type Part, type Visit } from "./visit.ts";

const CASTS = [ELVES, SPOOKS, DWARVES, BUNNIES, CRITTERS, SPRITES];
// With the rare visitors, who come for three hidden finds (rares.ts): smaller casts, drawn the same way.
const ALL = [...CASTS, ...Object.values(RARES)];
// A run of numbers from 0 to 1 that's the same every time (the multiplier spreads small seeds out).
const seeded = (seed: number) => { let n = (seed * 2654435761) % 2147483647 || 1; return () => (n = (n * 48271) % 2147483647) / 2147483647; };
const visits = (cast: Cast, n: number, width = 1280) => Array.from({ length: n }, (_, i) => planVisit(cast, width, seeded(i + 1)));
const lines = (cast: Cast) => [...cast.greetings, ...cast.jobs.flatMap((job) => [...job.hello, ...job.done])];
// Everything a job draws: what's on the floor and what's in its hands, and what's inside those.
const drawn = (cast: Cast, v: Visit): Part[] => {
  const all = (parts: readonly Part[]): Part[] => parts.flatMap((part) => [part, ...all(part.kids ?? [])]);
  return all([...(v.job.parts?.(v) ?? []), ...(v.job.held?.(v) ?? [])]);
};

test("each has at least twenty-five jobs, each its own, and a few hundred lines with none said twice", () => {
  for (const cast of CASTS) {
    expect(cast.jobs.length).toBeGreaterThanOrEqual(25);
    expect(new Set(cast.jobs.map((job) => job.name)).size).toBe(cast.jobs.length);
    expect(cast.greetings.length).toBeGreaterThanOrEqual(60);
    for (const job of cast.jobs) expect([job.name, job.hello.length >= 3, job.done.length >= 4]).toEqual([job.name, true, true]);
    const said = lines(cast);
    expect(said.length).toBeGreaterThanOrEqual(280);
    expect(said.filter((line, i) => said.indexOf(line) !== i)).toEqual([]);
    // Short enough for a bubble on one line, and never empty.
    expect(said.filter((line) => line.length < 3 || line.length > 38)).toEqual([]);
  }
  // Every job does something of its own to look at: a thing on the floor, in its hands, or a way of moving.
  for (const cast of CASTS) for (const job of cast.jobs) expect([job.name, !!(job.parts || job.held || job.pose || job.travel)]).toEqual([job.name, true]);
});

test("each figure is nine by eleven, its two frames differ only in the legs, and a dwarf's jacket sparkles", () => {
  for (const cast of ALL) {
    expect(cast.looks.length).toBeGreaterThanOrEqual(1);
    expect(new Set(cast.looks.map((look) => look.name)).size).toBe(cast.looks.length);
    for (const look of cast.looks) {
      const who = `${cast.id}/${look.name}`;
      const [a, b] = look.frames;
      expect([who, a.length, b.length, ...new Set([...a, ...b].map((row) => row.length))]).toEqual([who, 11, 11, 9]);
      expect([who, a.slice(0, 9)]).toEqual([who, b.slice(0, 9)]);
      expect([who, a.slice(9)]).not.toEqual([who, b.slice(9)]);
      for (const letter of new Set([...a, ...b].join("").replaceAll(".", ""))) expect([who, letter, !!look.paint[letter]]).toEqual([who, letter, true]);
      // What's on its clothes (a dwarf's sequins, the candle in a pumpkin) is two drawings its own size, not the same.
      if (!look.glitter) continue;
      const [one, two] = look.glitter;
      for (const glint of [one, two]) {
        expect([who, glint.rows.length, ...new Set(glint.rows.map((row) => row.length))]).toEqual([who, 11, 9]);
        expect([who, [...new Set(glint.rows.join("").replaceAll(".", ""))].filter((letter) => !glint.paint[letter])]).toEqual([who, []]);
      }
      expect([who, one.rows, one.paint]).not.toEqual([who, two.rows, two.paint]);
    }
  }
  expect(ELVES.looks.map((look) => [look.name, !!look.glitter])).toEqual([["elf", false]]);
  expect(DWARVES.looks.map((look) => [look.name, !!look.glitter])).toEqual([["dwarf", true]]);
  expect(DWARVES.looks[0].frames[0][4]).toBe(".SKKSKKS."); // sunglasses
});

test("Halloween has five kinds of figure, they all come, and a job that's one's own is only ever done by that one", () => {
  expect(SPOOKS.looks.map((look) => look.name)).toEqual(["jack", "ghost", "witch", "bones", "count"]);
  // Only the ghost has no feet to put down.
  expect(SPOOKS.looks.filter((look) => look.floats).map((look) => look.name)).toEqual(["ghost"]);
  const came = visits(SPOOKS, 600);
  expect(new Set(came.map((v) => v.look.name)).size).toBe(5);
  const own = SPOOKS.jobs.filter((job) => job.by);
  expect(own.map((job) => job.by)).toEqual([["jack"], ["ghost"], ["witch"], ["bones"], ["count"]]);
  for (const v of came) if (v.job.by) expect([v.job.name, v.job.by.includes(v.look.name)]).toEqual([v.job.name, true]);
  for (const job of own) for (const seed of [1, 2, 3, 4]) expect(planVisit(SPOOKS, 1280, seeded(seed), new Set(), job).look.name).toBe(job.by![0]);
  // (A name nobody answers to would be done by anyone, so there are none.)
  for (const job of own) expect(job.by!.every((name) => SPOOKS.looks.some((look) => look.name === name))).toBe(true);
  // The others have the one kind each, and no job kept for it.
  for (const cast of [ELVES, DWARVES]) expect([cast.looks.length, cast.jobs.filter((job) => job.by).length]).toEqual([1, 0]);
});

test("every drawing is a rectangle of letters its paint knows, and every part says where it goes", () => {
  for (const cast of ALL) {
    for (const job of cast.jobs) {
      for (const seed of [1, 2, 3]) {
        const v = planVisit(cast, 1280, seeded(seed), new Set(), job);
        for (const part of drawn(cast, v)) {
          const where = `${cast.id}/${job.name}/${part.k}`;
          expect([where, typeof part.x, part.y !== undefined]).toEqual([where, "number", true]);
          if (!part.rows) { expect([where, !!part.kids || (!!part.w && !!part.h) || part.k.startsWith("wipe-")]).toEqual([where, true]); continue; } // a box holds things, or has a size (the stylesheet's, for a wipe)
          expect([where, new Set(part.rows.map((row) => row.length)).size]).toEqual([where, 1]);
          const unknown = [...new Set(part.rows.join("").replaceAll(".", ""))].filter((letter) => !part.paint?.[letter]);
          expect([where, unknown]).toEqual([where, []]);
        }
      }
    }
  }
});

test("every job comes up, in a visit that fits the window, whatever its width", () => {
  for (const cast of ALL) {
    expect(new Set(visits(cast, 1500).map((v) => v.job.name)).size).toBe(cast.jobs.length);
    for (const width of [320, 390, 768, 1280, 2560]) {
      for (const v of visits(cast, 200, width)) {
        const off = v.side < 0 ? v.start < 0 : v.start > width;
        expect([v.job.name, off, v.x >= 0 && v.x <= width, v.to >= 0 && v.to <= width]).toEqual([v.job.name, true, true, true]);
        expect(v.job.hello.includes(v.hello) || cast.greetings.includes(v.hello)).toBe(true);
        expect(v.job.done).toContain(v.done);
        expect([v.a, v.b].every((roll) => roll >= 0 && roll < 1)).toBe(true);
        // Work done on the move ends nearer the edge it came from; the rest stay where they stopped.
        if (v.job.travel) expect(Math.sign(v.to - v.x)).toBe(v.side); else expect(v.to).toBe(v.x);
        for (const stage of STAGES) expect(lasts(v, stage)).toBeGreaterThan(0);
      }
    }
  }
});

test("the next one does and says something else, unless a job is asked for by name", () => {
  for (const cast of CASTS) {
    const all = cast.jobs.map((job) => job.name);
    const lately = new Set([...all.slice(1), ...cast.greetings.slice(1), ...cast.jobs[0].hello.slice(1), ...cast.jobs[0].done.slice(1)]);
    for (let seed = 1; seed <= 40; seed++) {
      const v = planVisit(cast, 1280, seeded(seed), lately);
      expect(v.job.name).toBe(all[0]); // the only one not done lately
      expect([cast.greetings[0], cast.jobs[0].hello[0]]).toContain(v.hello);
      expect(v.done).toBe(cast.jobs[0].done[0]);
    }
    // Everything done lately: any of them, then, rather than nobody.
    expect(all).toContain(planVisit(cast, 1280, seeded(7), new Set(all)).job.name);
    expect(planVisit(cast, 1280, seeded(7), new Set(all), cast.jobs[3]).job).toBe(cast.jobs[3]);
  }
});

test("a visit's stages last as long as the walking, the talking and the job take", () => {
  const stand = planVisit(ELVES, 1280, () => 0, new Set(), ELVES.jobs.find((job) => job.name === "tree"));
  expect([stand.side, stand.start, stand.x, stand.to]).toEqual([-1, -40, 110, 110]);
  expect(STAGES.map((stage) => lasts(stand, stage))).toEqual([1579, 2400, stand.job.ms, 2000, 1600]);
  const sweep = planVisit(DWARVES, 1280, () => 0, new Set(), DWARVES.jobs.find((job) => job.name === "sweep"));
  expect([sweep.x, sweep.to]).toEqual([300, 110]);
  expect(lasts(sweep, "work")).toBe(Math.round((190 / sweep.job.travel!.speed) * 1000));
  const pops = planVisit(DWARVES, 1280, () => 0, new Set(), DWARVES.jobs.find((job) => job.name === "streamer"));
  expect([lasts(pops, "in"), lasts(pops, "out")]).toEqual([450, 1600]);
});

test("the year a dwarf sees in is the next one from July on, and this one until then", () => {
  expect([year(new Date(2026, 11, 1)), year(new Date(2026, 11, 31)), year(new Date(2027, 0, 1)), year(new Date(2027, 5, 30)), year(new Date(2027, 6, 1))]).toEqual(["2027", "2027", "2027", "2027", "2028"]);
});

test("each drops by for all four moments, with jobs it has and lines that fit a bubble, and says something when clicked", () => {
  for (const cast of CASTS) {
    expect([cast.id, Object.keys(cast.on ?? {}).sort()]).toEqual([cast.id, [...MOMENTS].sort()]);
    for (const [moment, answer] of Object.entries(cast.on ?? {})) {
      expect([cast.id, moment, answer.jobs.filter((name) => !cast.jobs.some((job) => job.name === name))]).toEqual([cast.id, moment, []]);
      expect(answer.hello.length).toBeGreaterThanOrEqual(3);
      expect(answer.hello.filter((line) => line.length < 3 || line.length > 38)).toEqual([]);
    }
    expect(cast.pokes?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect((cast.pokes ?? []).filter((line) => line.length < 3 || line.length > 38)).toEqual([]);
  }
});

test("a visit about a moment does one of that moment's jobs and opens with one of its lines", () => {
  for (const cast of CASTS) {
    const answer = cast.on!.done!;
    for (let i = 1; i <= 20; i++) {
      const v = planVisit(cast, 1280, seeded(i), new Set(), undefined, answer);
      expect(answer.jobs).toContain(v.job.name);
      expect(answer.hello).toContain(v.hello);
    }
  }
});

test("each decoration but Winter (its sleigh: sleigh.ts) has a rare visitor of its own: one figure, a few jobs and lines, who never comes unasked", () => {
  expect(Object.keys(RARES).sort()).toEqual(SEASONS.map((s) => s.id).filter((id) => id !== "winter").sort());
  expect(Object.values(RARES).map((cast) => cast.looks[0].name)).toEqual(["cat", "time", "hare", "owl", "champ"]);
  const ids = [...CASTS, ...Object.values(RARES)].map((cast) => cast.id), events = [...CASTS, ...Object.values(RARES)].map((cast) => cast.event);
  expect([new Set(ids).size, new Set([...events, SLEIGH]).size]).toEqual([ids.length, events.length + 1]);
  for (const cast of Object.values(RARES)) {
    expect([cast.id, cast.looks.length, cast.on]).toEqual([cast.id, 1, undefined]);
    expect(cast.jobs.length).toBeGreaterThanOrEqual(5);
    expect(new Set(cast.jobs.map((job) => job.name)).size).toBe(cast.jobs.length);
    expect(cast.greetings.length).toBeGreaterThanOrEqual(6);
    for (const job of cast.jobs) expect([job.name, job.hello.length >= 3, job.done.length >= 4, !!(job.parts || job.held || job.pose || job.travel)]).toEqual([job.name, true, true, true]);
    const said = [...lines(cast), ...(cast.pokes ?? [])];
    expect(said.filter((line, i) => said.indexOf(line) !== i)).toEqual([]);
    expect(said.filter((line) => line.length < 3 || line.length > 38)).toEqual([]);
    expect(cast.pokes?.length ?? 0).toBeGreaterThanOrEqual(4);
  }
});
