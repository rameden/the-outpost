// A hidden find on the page: it comes a while after the page opens, as a button with a label;
// it goes if it isn't caught; caught, it counts; and the third brings the rare visitor on.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RARES } from "../visitors/rares.ts";
import { SLEIGH } from "../visitors/sleigh.ts";
import { EVERY_MS, FINDS, FIRST_MS, caught, crossing } from "./finds.ts";
import { Finds } from "./Finds.tsx";

let hidden = false;
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const piece = () => document.querySelector<HTMLButtonElement>("button.find");

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.stubGlobal("innerWidth", 1280);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); document.body.innerHTML = ""; });

test("one comes a little after the page opens, labelled, and goes a while after it's crossed the window", () => {
  render(<Finds season="winter" effect="snow" rand={() => 0} />);
  pass(FIRST_MS[0] - 1);
  expect(piece()).toBeNull();
  pass(1);
  expect(piece()!.getAttribute("aria-label")).toBe("Catch a bright snowflake");
  expect(piece()!.className).toContain("falling");
  pass(crossing(FINDS.snow, 1280, window.innerHeight) + 59_999);
  expect(piece()).not.toBeNull();
  pass(1);
  expect(piece()).toBeNull();
  pass(EVERY_MS[0] - 1);
  expect(piece()).toBeNull();
  pass(1);
  expect(piece()).not.toBeNull();
});

test("the odd bat flies across, and none comes to a hidden tab", () => {
  hidden = true;
  render(<Finds season="halloween" effect="bats" rand={() => 0} />);
  pass(FIRST_MS[1]);
  expect(piece()).toBeNull();
  hidden = false;
  pass(20_000);
  expect(piece()!.className).toContain("across");
  expect(piece()!.getAttribute("aria-label")).toBe("Catch an orange bat");
});

test("caught, it counts; the third sends Santa's sleigh over in Winter", () => {
  const asked = vi.fn(), canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); // jsdom draws nothing
  window.addEventListener(SLEIGH, asked);
  render(<Finds season="winter" effect="snow" rand={() => 0} />);
  for (let n = 1; n <= 3; n++) {
    pass(n === 1 ? FIRST_MS[0] : EVERY_MS[0]);
    fireEvent.click(piece()!);
    expect(piece()).toBeNull();
    expect(document.querySelector(".find-note")!.textContent).toBe(`${n} of 3`);
    expect(asked).toHaveBeenCalledTimes(n === 3 ? 1 : 0);
  }
  expect(caught("winter")).toBe(0);
  expect(document.querySelector("[aria-live]")!.textContent).toContain("Here comes Santa's sleigh");
  expect(document.querySelector(".sleigh")).not.toBeNull();
  window.removeEventListener(SLEIGH, asked);
  canvas.mockRestore();
});

test("the third brings the rare visitor on in the other decorations", () => {
  render(<Finds season="autumn" effect="leaves" rand={() => 0} />);
  for (let n = 1; n <= 3; n++) {
    pass(n === 1 ? FIRST_MS[0] : EVERY_MS[0]);
    fireEvent.click(piece()!);
  }
  expect(document.querySelector("[aria-live]")!.textContent).toContain("Someone rare is coming");
  expect(document.querySelector<HTMLElement>(".visitors")!.dataset.cast).toBe(RARES.autumn.id);
});

test("a rare visitor never drops by unasked", () => {
  render(<Finds season="spring" effect="petals" rand={() => 0.99} />);
  pass(30 * 60_000);
  expect(document.querySelector(".visitors")).toBeNull();
});
