// What each decoration can hang under the top bar.
import { expect, test } from "vitest";
import { GARLANDS, garlandFor } from "./garlands.ts";
import { SEASONS } from "./seasons.ts";
import { LOOKS } from "../components/Garlands.tsx";

test("every decoration has its choices, each one drawn somewhere, and wears one of its own until you choose", () => {
  expect(Object.keys(GARLANDS).sort()).toEqual(SEASONS.map((s) => s.id).sort());
  for (const [season, { options, fallback }] of Object.entries(GARLANDS)) {
    const ids = options.map((o) => o.id);
    expect([season, new Set(ids).size, ids.includes(fallback)]).toEqual([season, ids.length, true]);
    for (const id of ids) expect([season, id, id in LOOKS || ["lights", "marquee", "garland"].includes(id)]).toEqual([season, id, true]);
  }
  // The ones that had lights before keep them until you choose; the arcade keeps its marquee.
  expect(Object.fromEntries(Object.entries(GARLANDS).map(([k, g]) => [k, g.fallback]))).toEqual({ spring: "bunting", autumn: "leaves", halloween: "lights", winter: "lights", newyear: "lights", arcade: "marquee" });
});

test("a choice that isn't the decoration's own falls back to its own", () => {
  expect(garlandFor("winter", "icicles")).toBe("icicles");
  expect(garlandFor("winter", "bunting")).toBe("lights");
  expect(garlandFor("spring", null)).toBe("bunting");
  expect(garlandFor("nope", "lights")).toBeNull();
});
