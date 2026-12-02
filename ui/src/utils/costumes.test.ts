// Which costume the crew wear for which decoration, and that each one keeps theirs.
import { expect, test } from "vitest";
import { COLOURS, COSTUMES, costumeFor } from "./costumes.ts";
import { SEASONS } from "./seasons.ts";

const CREW = ["Quartermaster", "Scout", "Scribe", "Artificer", "Warden", "Test Pilot", "Mae", "Pip"];

test("each decoration dresses the crew in its own costume", () => {
  const worn = (season: (typeof SEASONS)[number]["id"]) => new Set(CREW.map((n) => costumeFor(season, n)!.kind));
  expect([...worn("winter")]).toEqual(["santa"]);
  expect([...worn("newyear")]).toEqual(["party"]);
  expect([...worn("spring")]).toEqual(["flowers"]);
  expect([...worn("autumn")]).toEqual(["beanie"]);
  expect([...worn("arcade")]).toEqual(["headset"]);
  // Halloween's are a witch hat, a mask and little horns, shared out among the crew.
  expect(worn("halloween").size).toBeGreaterThan(1);
  for (const k of worn("halloween")) expect(["witch", "mask", "horns"]).toContain(k);
});

test("every decoration has a costume", () => {
  for (const s of SEASONS) expect(COSTUMES[s.id].length).toBeGreaterThan(0);
});

test("with no decoration on, nobody dresses up", () => {
  expect(costumeFor(null, "Scout")).toBeNull();
  expect(costumeFor(undefined, "Scout")).toBeNull();
});

test("a crew member keeps the same costume and colour, and the crew don't all match", () => {
  expect(costumeFor("halloween", "Scout")).toEqual(costumeFor("halloween", "Scout"));
  const colours = new Set(CREW.map((n) => costumeFor("winter", n)!.colour));
  expect(colours.size).toBeGreaterThan(1);
  for (const n of CREW) expect(COLOURS.santa).toContain(costumeFor("winter", n)!.colour);
});
