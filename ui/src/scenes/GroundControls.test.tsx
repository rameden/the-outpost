// The top bar's two buttons for a decoration's drift: there only while there's a drift, named as its
// pack says, asking it to be cleared or melted, but not while it's empty or already going.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { GroundControls } from "./GroundControls.tsx";
import { AUTUMN } from "./autumn/pack.ts";
import { HALLOWEEN } from "./halloween/pack.ts";
import { NEW_YEAR } from "./newyear/pack.ts";
import { SPRING } from "./spring/pack.ts";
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
  expect(asked).toEqual(["clear", "away"]);
});

test("not while it's empty, or already being cleared: they say so, and a press does nothing", () => {
  act(() => ground.set({ words: WINTER.words, any: false }));
  render(<GroundControls />);
  const asked: string[] = [];
  const heard = (ev: Event) => asked.push((ev as CustomEvent<string>).detail);
  window.addEventListener(GROUND_ASKED, heard);
  const clear = screen.getByRole("button", { name: "Clear" });
  expect(clear.getAttribute("aria-disabled")).toBe("true");
  expect(clear.dataset.state).toBe("idle");
  expect(clear.title).toBe("No snow to clear");
  fireEvent.click(clear);
  act(() => ground.set({ any: true, doing: "clear" }));
  const clearing = screen.getByRole("button", { name: "Clearing…" }), melt = screen.getByRole("button", { name: "Melt" });
  expect([clearing.getAttribute("aria-disabled"), clearing.dataset.state]).toEqual(["true", "running"]);
  expect([melt.getAttribute("aria-disabled"), melt.dataset.state]).toEqual(["true", "idle"]);
  fireEvent.click(clearing);
  fireEvent.click(melt);
  window.removeEventListener(GROUND_ASKED, heard);
  expect(asked).toEqual([]);
});

test("the one pressed keeps the keyboard's focus, and what's being done is said aloud", () => {
  act(() => ground.set({ words: WINTER.words, any: true }));
  render(<GroundControls />);
  const clear = screen.getByRole("button", { name: "Clear" });
  expect([clear.dataset.state, clear.hasAttribute("aria-disabled"), clear.hasAttribute("aria-pressed")]).toEqual(["ready", false, false]);
  expect(screen.getByRole("status").textContent).toBe("");
  clear.focus();
  fireEvent.click(clear);
  act(() => ground.set({ doing: "clear" }));
  expect(document.activeElement).toBe(clear);
  expect(screen.getByRole("status").textContent).toBe(WINTER.words.clearingTitle);
  act(() => ground.set({ any: false, doing: null }));
  expect(screen.getByRole("status").textContent).toBe("");
});

test("another pack's drift has its own words", () => {
  act(() => ground.set({ words: { ...WINTER.words, what: "confetti", clear: "Sweep", away: "Blow" }, any: true }));
  render(<GroundControls />);
  expect(screen.getByRole("group", { name: "The confetti" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sweep" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Blow" })).toBeTruthy();
});

test("with only piles left (Autumn's raked leaves), the first has nothing to clear and says so, but the second can take them", () => {
  act(() => ground.set({ words: AUTUMN.words, any: true, loose: false }));
  render(<GroundControls />);
  const rake = screen.getByRole("button", { name: "Rake" }), blow = screen.getByRole("button", { name: "Blow" });
  expect([rake.dataset.state, rake.title]).toEqual(["idle", "No leaves to rake"]);
  expect([blow.dataset.state, blow.title]).toEqual(["ready", AUTUMN.words.awayTitle]);
  act(() => ground.set({ loose: true }));
  expect([rake.dataset.state, rake.title]).toEqual(["ready", AUTUMN.words.clearTitle]);
  // Gone with the drift: the next pack's buttons go by what's in it alone.
  act(() => { ground.reset(); ground.set({ words: WINTER.words, any: true }); });
  expect(screen.getByRole("button", { name: "Clear" }).dataset.state).toBe("ready");
});

test("with nothing there the second says so in its pack's own words: only Winter's has none to melt", () => {
  render(<GroundControls />);
  const none = (words: typeof WINTER.words) => { act(() => { ground.reset(); ground.set({ words, any: false }); }); return screen.getByRole("button", { name: words.away }).title; };
  expect([WINTER, AUTUMN, HALLOWEEN, NEW_YEAR, SPRING].map((p) => none(p.words))).toEqual([
    "No snow to melt", "No leaves to blow away", "No sweets to feast on", "No confetti to blow away", "No petals to blow away",
  ]);
  // A pack that says nothing of its own gets the first's kind of line.
  expect(none({ ...WINTER.words, what: "sand", awayNone: undefined })).toBe("No sand to melt");
});
