// What a scene's visitors say: which way the bubble opens, and that it keeps off the Composer's box
// and off a passing visitor's bubble.
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Bubble } from "./bits.tsx";
import { yOf } from "./bits.fixtures.ts";

afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

const H = window.innerHeight;
// Something on the page, `left` to `right` px from the window's left, `bottom` to `top` px up from its bottom.
function put(className: string, left: number, right: number, bottom: number, top: number) {
  const el = document.createElement("div");
  el.className = className;
  document.body.append(el);
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({ left, right, top: H - top, bottom: H - bottom, width: right - left, height: top - bottom } as DOMRect);
  return el;
}
const said = () => document.querySelector(".scene-bubble")!;
const at = () => yOf(document.querySelector(".scene-say")!);

test("it opens towards the window's middle, where nothing's in the way", () => {
  render(<Bubble x={100} y={60} text="Over, under!" />);
  expect(said().classList.contains("left")).toBe(true); // (its tail on the left: it opens right)
  expect(at()).toBe(60);
});

test("it opens the other way rather than come over the Composer's box", () => {
  put("composer-box", 150, 400, 50, 150);
  render(<Bubble x={100} y={60} text="Over, under!" />);
  expect(said().classList.contains("right")).toBe(true);
  expect(at()).toBe(60);
});

test("it opens the other way rather than come over a passing visitor's bubble", () => {
  put("visitor-bubble left", 120, 260, 55, 79);
  render(<Bubble x={100} y={60} text="Perfect plait!" />);
  expect(said().classList.contains("right")).toBe(true);
  expect(at()).toBe(60);
});

test("with a passer-by's bubble both ways, it goes up over it, a little apart", () => {
  put("visitor-bubble left", 20, 300, 55, 79);
  render(<Bubble x={100} y={60} text="Perfect plait!" />);
  expect(at()).toBe(83);
});

test("another scene bubble isn't a passer-by's: the scene times its own lines", () => {
  put("visitor-bubble scene-bubble left", 20, 300, 55, 79);
  render(<Bubble x={100} y={60} text="Perfect plait!" />);
  expect(at()).toBe(60);
});
