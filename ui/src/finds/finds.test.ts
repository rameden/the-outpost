// The count of hidden finds: kept per decoration in this browser, the third brings the rare
// visitor and starts the count again, and what's kept that makes no sense counts as none.
import { afterEach, expect, test } from "vitest";
import { FINDS, KEY, SPEED, TO_CATCH, catchOne, caught, crossing } from "./finds.ts";

afterEach(() => localStorage.clear());

test("three catches bring the rare visitor, and the count starts again", () => {
  expect(TO_CATCH).toBe(3);
  expect(caught("winter")).toBe(0);
  expect(catchOne("winter")).toEqual({ count: 1, rare: false });
  expect(catchOne("winter")).toEqual({ count: 2, rare: false });
  expect(caught("winter")).toBe(2);
  expect(catchOne("winter")).toEqual({ count: 3, rare: true });
  expect(caught("winter")).toBe(0);
  expect(catchOne("winter")).toEqual({ count: 1, rare: false });
});

test("each decoration keeps its own count, in this browser", () => {
  catchOne("winter"); catchOne("winter"); catchOne("halloween");
  expect([caught("winter"), caught("halloween"), caught("spring")]).toEqual([2, 1, 0]);
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ winter: 2, halloween: 1 });
});

test("what's kept that makes no sense counts as none", () => {
  for (const bad of ["not json", "null", "[1,2]", '{"winter":-4}', '{"winter":"two"}', '{"winter":1.5}']) {
    localStorage.setItem(KEY, bad);
    expect([bad, caught("winter")]).toEqual([bad, 0]);
    expect([bad, catchOne("winter").count]).toEqual([bad, 1]);
  }
  // More than ever needed: the next one brings the visitor.
  localStorage.setItem(KEY, '{"winter":9}');
  expect(catchOne("winter")).toEqual({ count: 3, rare: true });
});

test("every falling has a find, only the bats' flies across, and it takes a while to cross", () => {
  expect(Object.keys(FINDS).sort()).toEqual(["bats", "confetti", "leaves", "petals", "pixels", "snow"]);
  expect(Object.entries(FINDS).filter(([, find]) => find.across).map(([effect]) => effect)).toEqual(["bats"]);
  expect(crossing(FINDS.snow, 1280, 800)).toBe(Math.round((920 / SPEED) * 1000));
  expect(crossing(FINDS.bats, 1280, 800)).toBe(Math.round((1400 / SPEED) * 1000));
  expect(crossing(FINDS.snow, 1280, 800)).toBeGreaterThan(25_000); // slower than the rest of the snow
});
