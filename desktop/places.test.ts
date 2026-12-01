import { test } from "node:test";
import assert from "node:assert/strict";
import { SMALLEST, placeFor, readPlaces } from "./places.ts";

const LAPTOP = { x: 0, y: 25, width: 1512, height: 920 };
const BESIDE = { x: 1512, y: 0, width: 2560, height: 1440 }; // a second screen to the right
const FRESH = { width: 1400, height: 900 };

test("readPlaces: what was written comes back, and anything else is nothing remembered", () => {
  const kept = { chart: { x: 10, y: 40, width: 1100, height: 800 }, outposts: { "4747": { x: 200, y: 60, width: 1400, height: 900, maximized: true } } };
  assert.deepEqual(readPlaces(JSON.stringify(kept)), kept);
  assert.deepEqual(readPlaces(""), { outposts: {} });
  assert.deepEqual(readPlaces("{ cut sho"), { outposts: {} });
  assert.deepEqual(readPlaces("null"), { outposts: {} });
  assert.deepEqual(readPlaces(JSON.stringify({ chart: { x: "10", y: 0, width: 5, height: 5 }, outposts: { mae: { x: 0, y: 0, width: 9, height: 9 }, "4748": { x: 1.4, y: 2.6, width: 800, height: 600, maximized: "yes" }, "4749": null } })),
    { outposts: { "4748": { x: 1, y: 3, width: 800, height: 600 } } });
});

test("placeFor: as it was left while its title bar is on a screen, else the size alone", () => {
  assert.deepEqual(placeFor(undefined, [LAPTOP], FRESH), FRESH);
  assert.deepEqual(placeFor({ x: 100, y: 80, width: 1200, height: 700 }, [LAPTOP], FRESH), { x: 100, y: 80, width: 1200, height: 700 });
  // Left on a second screen that's still there, and on one that has gone.
  const there = { x: 1800, y: 200, width: 1600, height: 1000 };
  assert.deepEqual(placeFor(there, [LAPTOP, BESIDE], FRESH), there);
  assert.deepEqual(placeFor(there, [LAPTOP], FRESH), { width: 1600, height: 1000 });
  // Mostly off the side is fine while enough of the title bar is left to take hold of; a sliver isn't.
  assert.deepEqual(placeFor({ x: 1300, y: 300, width: 900, height: 600 }, [LAPTOP], FRESH), { x: 1300, y: 300, width: 900, height: 600 });
  assert.deepEqual(placeFor({ x: 1480, y: 300, width: 900, height: 600 }, [LAPTOP], FRESH), { width: 900, height: 600 });
  // Above the top or below the bottom, the title bar can't be reached.
  assert.deepEqual(placeFor({ x: 100, y: -400, width: 900, height: 600 }, [LAPTOP], FRESH), { width: 900, height: 600 });
  assert.deepEqual(placeFor({ x: 100, y: 940, width: 900, height: 600 }, [LAPTOP], FRESH), { width: 900, height: 600 });
  assert.deepEqual(placeFor({ x: 100, y: 80, width: 900, height: 600 }, [], FRESH), { width: 900, height: 600 });
});

test("placeFor: never smaller than a window can be used at, and maximized stays so", () => {
  assert.deepEqual(placeFor({ x: 100, y: 80, width: 40, height: 20 }, [LAPTOP], FRESH), { x: 100, y: 80, ...SMALLEST });
  assert.deepEqual(placeFor({ x: 0, y: 25, width: 1512, height: 920, maximized: true }, [LAPTOP], FRESH), { x: 0, y: 25, width: 1512, height: 920, maximized: true });
  assert.deepEqual(placeFor({ x: 5000, y: 25, width: 1512, height: 920, maximized: true }, [LAPTOP], FRESH), { width: 1512, height: 920, maximized: true });
});
