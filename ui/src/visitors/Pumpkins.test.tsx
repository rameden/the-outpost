// Halloween's pumpkins on the page: carved from the camp's count, a new one flares as it's lit,
// and none of it takes a click or is read out.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Pumpkins } from "./Pumpkins.tsx";
import { PUMPKINS } from "./pumpkins.ts";
import { driftTop } from "../stores/ground.store.ts";

const iso = (d: number, h = 12) => new Date(2026, 9, d, h).toISOString();
const row = () => document.querySelector<HTMLElement>(".decor-pumpkins")!;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 30, 18)); });
afterEach(() => { cleanup(); vi.useRealTimers(); driftTop.set(null); });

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

// How far up each of the row stands, in page px (0: where the stylesheet puts it).
const up = () => [...row().querySelectorAll<SVGElement>("svg.pumpkin")].map((s) => (s.style.translate ? -parseFloat(s.style.translate.split(" ")[1]) : 0));

test("with no drift on the page the row stands at the window's bottom; on one, each stands on the drift under it", () => {
  render(<Pumpkins finished={[]} />);
  expect(up()).toEqual(Array(PUMPKINS).fill(0));
  // A drift 30 px deep everywhere: all of them on it, a pixel in.
  act(() => driftTop.set(() => 30));
  expect(up()).toEqual(Array(PUMPKINS).fill(27));
  // One with a dip under the last of the row (27 px wide, its right side 14 px in from the window's): that one stands lower.
  const dip = window.innerWidth - 14 - 10;
  act(() => driftTop.set((x) => (Math.abs(x - dip) < 3 ? 12 : 30)));
  expect(up()).toEqual([...Array(PUMPKINS - 1).fill(27), 9]);
  // Swept bare: back down.
  act(() => driftTop.set(() => 0));
  expect(up()).toEqual(Array(PUMPKINS).fill(0));
  act(() => driftTop.set(null));
  expect(up()).toEqual(Array(PUMPKINS).fill(0));
});
