// Halloween's pumpkins on the page: carved from the camp's count, a new one flares as it's lit,
// and none of it takes a click or is read out.
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Pumpkins } from "./Pumpkins.tsx";
import { PUMPKINS } from "./pumpkins.ts";

const iso = (d: number, h = 12) => new Date(2026, 9, d, h).toISOString();
const row = () => document.querySelector<HTMLElement>(".decor-pumpkins")!;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 30, 18)); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("carves one for each expedition finished this Halloween, and is only for looks", () => {
  render(<Pumpkins finished={[iso(20), iso(25), iso(27)]} />);
  expect(row().getAttribute("aria-hidden")).toBe("true");
  expect(row().querySelectorAll("svg.pumpkin")).toHaveLength(PUMPKINS);
  expect(row().querySelectorAll("svg.carved")).toHaveLength(2);
  expect(row().querySelectorAll(".fresh")).toHaveLength(0); // already carved when the page opened
});

test("one carved while the page is open flares up", () => {
  const { rerender } = render(<Pumpkins finished={[iso(25)]} />);
  rerender(<Pumpkins finished={[iso(25), iso(30, 17)]} />);
  expect(row().querySelectorAll("svg.carved")).toHaveLength(2);
  expect([...row().querySelectorAll("svg.fresh")].map((s) => [...row().children].indexOf(s))).toEqual([1]);
});
