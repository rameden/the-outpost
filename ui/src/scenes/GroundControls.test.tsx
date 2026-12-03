// The top bar's two buttons for a decoration's drift: there only while there's a drift, named as its
// pack says, asking it to be cleared or melted, but not while it's empty or already going.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { GroundControls } from "./GroundControls.tsx";
import { WINTER } from "./winter/pack.ts";
import { GROUND_ASKED, ground } from "../stores/ground.store.ts";

afterEach(() => { cleanup(); ground.reset(); });

test("nothing without a drift", () => {
  const { container } = render(<GroundControls />);
  expect(container.innerHTML).toBe("");
});

test("Clear and Melt ask the drift for what they say", () => {
  act(() => ground.set({ words: WINTER.words, any: true }));
  render(<GroundControls />);
  const asked: string[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent<string>).detail);
  window.addEventListener(GROUND_ASKED, heard);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  fireEvent.click(screen.getByRole("button", { name: "Melt" }));
  window.removeEventListener(GROUND_ASKED, heard);
  expect(asked).toEqual(["clear", "melt"]);
});

test("not while it's empty, or already being cleared", () => {
  act(() => ground.set({ words: WINTER.words, any: false }));
  render(<GroundControls />);
  expect(screen.getByRole("button", { name: "Clear" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Clear" }).title).toBe("No snow to clear");
  act(() => ground.set({ any: true, doing: "clear" }));
  expect(screen.getByRole("button", { name: "Clearing…" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Melt" })).toHaveProperty("disabled", true);
});

test("another pack's drift has its own words", () => {
  act(() => ground.set({ words: { ...WINTER.words, what: "confetti", clear: "Sweep", melt: "Blow" }, any: true }));
  render(<GroundControls />);
  expect(screen.getByRole("group", { name: "The confetti" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sweep" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Blow" })).toBeTruthy();
});
