// Winter's settled snow on the page: deeper later in the season, kept below the Composer's box,
// and only for looks.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Snowdrift } from "./Snowdrift.tsx";
import { ELVES } from "../visitors/elves.ts";
import { planVisit } from "../visitors/visit.ts";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

const on = (y: number, m: number, d: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(y, m - 1, d, 12)); };
const drift = () => document.querySelector<SVGSVGElement>(".snow-drift")!;

test("a dusting on the first of December, deeper by Twelfth Night", () => {
  on(2026, 12, 1);
  render(<Snowdrift />);
  expect(drift().dataset.rows).toBe("1");
  cleanup();
  on(2027, 1, 6);
  render(<Snowdrift />);
  expect(drift().dataset.rows).toBe("8");
  expect(drift().getAttribute("height")).toBe("24");
});

test("it takes no clicks and screen readers skip it, and the top bar gets a cap", () => {
  document.body.innerHTML = `<header class="top"></header>`;
  on(2026, 12, 20);
  render(<Snowdrift />);
  expect(drift().getAttribute("aria-hidden")).toBe("true");
  expect(document.querySelector("header.top .snow-cap")).not.toBeNull();
});

test("over the Composer's box it comes no higher than the box's bottom", () => {
  on(2027, 1, 6);
  const box = document.createElement("form");
  box.className = "composer-box";
  document.body.append(box);
  vi.spyOn(box, "getBoundingClientRect").mockReturnValue({ left: 300, right: 600, top: window.innerHeight - 120, bottom: window.innerHeight - 10, width: 300, height: 110 } as DOMRect);
  render(<Snowdrift />);
  // Each column is "M{x} {y}h3v{tall}h-3z": find the tallest under the box.
  const columns = [...drift().querySelector(".snow-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, , tall]) => ({ x: +x, tall: +tall }));
  const under = columns.filter((c) => c.x >= 300 && c.x < 600);
  expect(under.length).toBeGreaterThan(0);
  expect(Math.max(...under.map((c) => c.tall))).toBeLessThanOrEqual(9);
  expect(Math.max(...columns.map((c) => c.tall))).toBeGreaterThan(9);
});

test("over a rail along the bottom it settles on the rail, never over it", () => {
  on(2027, 1, 6);
  const rail = document.createElement("button");
  rail.className = "zone-rail";
  document.body.append(rail);
  const h = window.innerHeight;
  vi.spyOn(rail, "getBoundingClientRect").mockReturnValue({ left: 0, right: 600, top: h - 29, bottom: h, width: 600, height: 29 } as DOMRect);
  render(<Snowdrift />);
  const tall = +drift().getAttribute("height")!;
  expect(tall).toBe(24 + 29);
  // Each column is "M{x} {y}h3v{tall}h-3z": over the rail, none reaches lower than its top.
  const columns = [...drift().querySelector(".snow-body")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h3v(\d+)/g)].map(([, x, y, t]) => ({ x: +x, foot: +y + +t }));
  expect(columns.filter((c) => c.x < 600).every((c) => c.foot === tall - 29)).toBe(true);
  expect(columns.filter((c) => c.x >= 600).every((c) => c.foot === tall)).toBe(true);
});

test("the elves shovel it and build with it along the bottom of the window", () => {
  for (const name of ["shovel", "snowbank"]) {
    const job = ELVES.jobs.find((j) => j.name === name)!;
    expect(job).toBeDefined();
    for (let i = 0; i < 5; i++) expect(planVisit(ELVES, 1280, Math.random, new Set(), job).rise).toBe(0);
  }
});
