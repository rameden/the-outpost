// Descent's pictures: every one well formed and at least as big as what it stands for, so a look
// (the camp's own now, one per decoration later) never draws a tree smaller than the tree you hit.
import { expect, test } from "vitest";
import { CAMP, LOOKS, PIXEL, lookFor, riderFor, sizeOf, type Drawing, type Look } from "./looks.ts";
import { KINDS, RIDER } from "./slope.ts";

const drawingsOf = (look: Look): [string, Drawing][] => [
  ...Object.entries(look.rider).map(([angle, d]) => [`rider.${angle}`, d] as [string, Drawing]),
  ["tumble", look.tumble], ["tree", look.tree], ["rock", look.rock], ["stump", look.stump], ["mogul", look.mogul],
  ["flagLeft", look.flagLeft], ["flagRight", look.flagRight], ["skier", look.skier],
];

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
  expect(lookFor("winter")).toBe(LOOKS.winter ?? CAMP);
});
