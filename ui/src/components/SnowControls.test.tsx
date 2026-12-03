// The top bar's Clear and Melt for Winter's drift: there only while there's a drift, and asking it
// to be cleared or melted, but not while it's empty or already going.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { SnowControls } from "./SnowControls.tsx";
import { SNOW_ASKED, snow } from "../stores/snow.store.ts";

afterEach(() => { cleanup(); snow.reset(); });

test("nothing without a drift", () => {
  const { container } = render(<SnowControls />);
  expect(container.innerHTML).toBe("");
});

test("Clear and Melt ask the drift for what they say", () => {
  act(() => snow.set({ on: true, any: true }));
  render(<SnowControls />);
  const asked: string[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent<string>).detail);
  window.addEventListener(SNOW_ASKED, heard);
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  fireEvent.click(screen.getByRole("button", { name: "Melt" }));
  window.removeEventListener(SNOW_ASKED, heard);
  expect(asked).toEqual(["clear", "melt"]);
});

test("not while it's empty, or already being cleared", () => {
  act(() => snow.set({ on: true, any: false }));
  render(<SnowControls />);
  expect(screen.getByRole("button", { name: "Clear" })).toHaveProperty("disabled", true);
  act(() => snow.set({ any: true, doing: "clear" }));
  expect(screen.getByRole("button", { name: "Clearing…" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "Melt" })).toHaveProperty("disabled", true);
});
