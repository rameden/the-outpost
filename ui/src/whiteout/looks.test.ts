// Descent's pictures: every one well formed and at least as big as what it stands for, so a look
// (the camp's own, or a decoration's from looks/) never draws a tree smaller than the tree you hit.
import { expect, test } from "vitest";
import { CAMP, CHASER_FPS, DRESSED, LOOKS, PIXEL, chaserFrame, lookFor, riderFor, sizeOf, spinFrame, type Drawing, type Look } from "./looks.ts";
import { CHASER, DOOR, KINDS, RIDER } from "./slope.ts";
import { SEASONS } from "../utils/seasons.ts";

// Every file under looks/, by its id.
const FILES = Object.fromEntries(Object.entries(import.meta.glob("./looks/*.ts", { eager: true }))
  .map(([path, mod]) => [path.replace(/^\.\/looks\/|\.ts$/g, ""), mod as Record<string, unknown>]));

const drawingsOf = (look: Look): [string, Drawing][] => [
  ...Object.entries(look.rider).map(([angle, d]) => [`rider.${angle}`, d] as [string, Drawing]),
  ["tumble", look.tumble], ["tree", look.tree], ["rock", look.rock], ["stump", look.stump], ["mogul", look.mogul],
  ["flagLeft", look.flagLeft], ["flagRight", look.flagRight], ["skier", look.skier],
  ["ramp", look.ramp], ["hut", look.hut],
  ...Object.entries(look.poses).map(([pose, d]) => [`poses.${pose}`, d] as [string, Drawing]),
  ...look.chaser.run.map((d, i) => [`chaser.run.${i}`, d] as [string, Drawing]),
  ["chaser.pounce", look.chaser.pounce], ["chaser.warn", look.chaser.warn],
  ...look.caught.map((d, i) => [`caught.${i}`, d] as [string, Drawing]),
];

const all = () => [CAMP, ...Object.values(LOOKS)];

test("every picture is even rows of letters, each in its paint", () => {
  for (const look of [CAMP, ...Object.values(LOOKS)]) {
    for (const [name, d] of drawingsOf(look)) {
      const w = d.rows[0].length;
      for (const row of d.rows) {
        expect(row.length, name).toBe(w);
        for (const ch of row) if (ch !== ".") expect(d.paint[ch], `${name}: ${ch}`).toBeTruthy();
      }
    }
  }
});

test("every picture covers its hitbox", () => {
  for (const look of [CAMP, ...Object.values(LOOKS)]) {
    for (const kind of ["tree", "rock", "stump", "mogul", "skier"] as const) {
      const { w, h } = sizeOf(look[kind]);
      expect(w, kind).toBeGreaterThanOrEqual(KINDS[kind].w);
      expect(h, kind).toBeGreaterThanOrEqual(KINDS[kind].h);
    }
    for (const flag of [look.flagLeft, look.flagRight]) expect(sizeOf(flag).h).toBeGreaterThanOrEqual(KINDS.flags.h);
    for (const d of Object.values(look.rider)) expect(Math.min(sizeOf(d).w, sizeOf(d).h)).toBeGreaterThanOrEqual(RIDER.w);
  }
  expect(sizeOf(CAMP.rock)).toEqual({ w: CAMP.rock.rows[0].length * PIXEL, h: CAMP.rock.rows.length * PIXEL });
});

test("the rider is drawn by angle, mirrored for the left", () => {
  expect(riderFor(CAMP, 0)).toEqual({ drawing: CAMP.rider.down, mirrored: false });
  expect(riderFor(CAMP, 2)).toEqual({ drawing: CAMP.rider.steep, mirrored: false });
  expect(riderFor(CAMP, -1)).toEqual({ drawing: CAMP.rider.slight, mirrored: true });
  expect(riderFor(CAMP, -3)).toEqual({ drawing: CAMP.rider.across, mirrored: true });
});

test("a decoration with no look of its own yet gets the camp's", () => {
  expect(lookFor(null)).toBe(CAMP);
  for (const { id } of SEASONS) expect(lookFor(id), id).toBe(DRESSED[id] ?? CAMP);
  expect(lookFor("winter")).not.toBe(CAMP);
});

test("each decoration has a file under looks/, exporting one Look or null named for its id", () => {
  expect(Object.keys(FILES).sort()).toEqual(SEASONS.map((s) => s.id).sort());
  for (const { id } of SEASONS) {
    const exported = Object.entries(FILES[id]);
    expect(exported.map(([name]) => name), id).toEqual([id.toUpperCase()]);
    const look = exported[0][1];
    expect(look, id).toBe(DRESSED[id]);
    if (look === null) { expect(LOOKS[id], id).toBeUndefined(); continue; }
    // a Look: everything the camp's has, and nothing it hasn't
    expect(Object.keys(look as Look).sort(), id).toEqual(Object.keys(CAMP).sort());
    expect(LOOKS[id], id).toBe(look);
  }
});

test("what falls through the haze, if anything, falls", () => {
  for (const look of all()) {
    if (!look.fall) continue;
    expect(look.fall.count).toBeGreaterThan(0);
    expect(look.fall.count).toBeLessThanOrEqual(200);
    expect(look.fall.speed).toBeGreaterThan(0);
    expect(look.fall.sway).toBeGreaterThanOrEqual(0);
    expect(look.fall.colors.length).toBeGreaterThan(0);
  }
});

test("the chase's pictures cover their hitboxes", () => {
  for (const look of all()) {
    for (const [name, d, box] of [["ramp", look.ramp, KINDS.ramp], ["hut", look.hut, KINDS.hut], ["pounce", look.chaser.pounce, CHASER]] as const) {
      expect(sizeOf(d).w, name).toBeGreaterThanOrEqual(box.w);
      expect(sizeOf(d).h, name).toBeGreaterThanOrEqual(box.h);
    }
    expect(look.chaser.run.length).toBeGreaterThanOrEqual(2);
    expect(look.chaser.run.length).toBeLessThanOrEqual(4);
    for (const d of look.chaser.run) {
      expect(sizeOf(d).w).toBeGreaterThanOrEqual(CHASER.w);
      expect(sizeOf(d).h).toBeGreaterThanOrEqual(CHASER.h);
    }
    expect(look.caught.length).toBeGreaterThanOrEqual(2);
    expect(look.caught.length).toBeLessThanOrEqual(4);
    // the rider's air poses are the rider's size, as the rest of their pictures are
    for (const d of Object.values(look.poses)) expect(Math.min(sizeOf(d).w, sizeOf(d).h)).toBeGreaterThanOrEqual(RIDER.w);
    for (const word of Object.values(look.words)) expect(word.trim()).not.toBe("");
  }
});

test("the hut's door is the middle DOOR px of its bottom row, a run of one letter", () => {
  for (const look of all()) {
    // exactly the hut's width, so the walls you see are the walls you hit
    expect(sizeOf(look.hut).w).toBe(KINDS.hut.w);
    const bottom = look.hut.rows[look.hut.rows.length - 1];
    const wide = DOOR / PIXEL;
    const from = (bottom.length - wide) / 2;
    expect(Number.isInteger(from)).toBe(true);
    const door = bottom[from];
    expect(door).not.toBe(".");
    expect(bottom.slice(from, from + wide)).toBe(door.repeat(wide));
    expect(bottom[from - 1]).not.toBe(door);
    expect(bottom[from + wide]).not.toBe(door);
  }
});

test("the chaser runs through its frames in turn, and pounces when it's close", () => {
  const { run, pounce } = CAMP.chaser;
  const frames = [0, 1, 2, 3, 4, 5].map((i) => chaserFrame(CAMP, (i + 0.5) / CHASER_FPS, false));
  expect(frames).toEqual([0, 1, 2, 3, 4, 5].map((i) => run[i % run.length]));
  expect(new Set(frames).size).toBe(new Set(run).size);
  expect(chaserFrame(CAMP, 0.3, true)).toBe(pounce);
  expect(run).toContain(chaserFrame(CAMP, -0.3, false));
});

test("a spin goes down, across, back, across the other way, and the other way round for dir -1", () => {
  const { down, across } = CAMP.rider;
  const { back } = CAMP.poses;
  const at = (dir: number) => [0, 0.25, 0.5, 0.75, 1].map((p) => spinFrame(CAMP, p, dir));
  expect(at(1)).toEqual([
    { drawing: down, mirrored: false }, { drawing: across, mirrored: false }, { drawing: back, mirrored: false },
    { drawing: across, mirrored: true }, { drawing: down, mirrored: false },
  ]);
  expect(at(-1)).toEqual([
    { drawing: down, mirrored: false }, { drawing: across, mirrored: true }, { drawing: back, mirrored: false },
    { drawing: across, mirrored: false }, { drawing: down, mirrored: false },
  ]);
  expect(spinFrame(CAMP, 0.3, 1)).toEqual({ drawing: across, mirrored: false }); // to the nearest quarter
});
