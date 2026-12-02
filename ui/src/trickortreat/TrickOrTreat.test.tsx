// The trick-or-treat button: there only at Halloween, answered once in a while, and for anyone who
// has asked for less motion, a line in place of the trick or the burst.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setSeason } from "../stores/themes.store.ts";
import { GAP_MS, TRICK_MS } from "./tricks.ts";
import { TrickOrTreat } from "./TrickOrTreat.tsx";

const root = document.documentElement;
// The page's motion setting: less motion matches "(prefers-reduced-motion: reduce)".
const motion = (less: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: less && q.includes("reduce"), addEventListener() {}, removeEventListener() {} }));

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  localStorage.clear(); delete root.dataset.season; delete root.dataset.trick;
});

test("it's there only while the Halloween decoration is on", () => {
  const { container } = render(<TrickOrTreat />);
  expect(container.innerHTML).toBe("");
  act(() => setSeason("winter"));
  expect(container.innerHTML).toBe("");
  act(() => setSeason("halloween"));
  expect(screen.getByRole("button", { name: "Trick or treat" })).toBeTruthy();
  act(() => setSeason(""));
  expect(container.innerHTML).toBe("");
});

test("a trick plays on the page, says who did it, and undoes itself", () => {
  motion(false);
  vi.spyOn(Math, "random").mockReturnValue(0.1); // a trick
  act(() => setSeason("halloween"));
  render(<TrickOrTreat />);
  fireEvent.click(screen.getByRole("button", { name: "Trick or treat" }));
  expect(root.dataset.trick).toBeTruthy();
  expect(screen.getByRole("status").textContent).toMatch(/^Trick! The .+\. Just for a moment\.$/);
  act(() => { vi.advanceTimersByTime(TRICK_MS); });
  expect(root.dataset.trick).toBeUndefined();
});

test("a treat throws a burst of pieces, which are gone again in a moment", () => {
  motion(false);
  vi.spyOn(Math, "random").mockReturnValue(0.9); // a treat
  act(() => setSeason("halloween"));
  const { container } = render(<TrickOrTreat />);
  fireEvent.click(screen.getByRole("button", { name: "Trick or treat" }));
  expect(container.querySelectorAll(".tot-piece").length).toBeGreaterThan(0);
  expect(root.dataset.trick).toBeUndefined();
  expect(screen.getByRole("status").textContent).toMatch(/^Treat! /);
  act(() => { vi.advanceTimersByTime(1500); });
  expect(container.querySelector(".tot-burst")).toBeNull();
});

test("a second knock straight after the first isn't answered, and one after the gap is", () => {
  motion(false);
  vi.spyOn(Math, "random").mockReturnValue(0.9);
  act(() => setSeason("halloween"));
  render(<TrickOrTreat />);
  const door = screen.getByRole("button", { name: "Trick or treat" });
  fireEvent.click(door);
  const first = screen.getByRole("status").textContent;
  expect(door.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(door);
  expect(screen.getByRole("status").textContent).toBe(first);
  act(() => { vi.advanceTimersByTime(GAP_MS); });
  expect(door.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(door);
  expect(screen.getByRole("status").textContent).not.toBe(first); // (never the same one twice running)
});

test("with less motion asked for, the line says what would have happened, and nothing moves", () => {
  motion(true);
  vi.spyOn(Math, "random").mockReturnValue(0.1);
  act(() => setSeason("halloween"));
  const { container } = render(<TrickOrTreat />);
  fireEvent.click(screen.getByRole("button", { name: "Trick or treat" }));
  expect(root.dataset.trick).toBeUndefined();
  expect(screen.getByRole("status").textContent).toMatch(/^Trick! The .+ would have .+, just for a moment\.$/);
  vi.spyOn(Math, "random").mockReturnValue(0.9);
  act(() => { vi.advanceTimersByTime(GAP_MS); });
  fireEvent.click(screen.getByRole("button", { name: "Trick or treat" }));
  expect(container.querySelector(".tot-burst")).toBeNull();
  expect(screen.getByRole("status").textContent).toMatch(/^Treat! /);
});

test("leaving the page takes a trick off at once", () => {
  motion(false);
  vi.spyOn(Math, "random").mockReturnValue(0.1);
  act(() => setSeason("halloween"));
  const { unmount } = render(<TrickOrTreat />);
  fireEvent.click(screen.getByRole("button", { name: "Trick or treat" }));
  expect(root.dataset.trick).toBeTruthy();
  unmount();
  expect(root.dataset.trick).toBeUndefined();
});
