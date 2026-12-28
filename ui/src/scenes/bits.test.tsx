// What a scene's visitors say: which way the bubble opens, that it keeps off the Composer's box, off
// a passing visitor's bubble and off the scene's other bubbles, and that all of it is settled once a line.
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
  put("pc-composer", 150, 400, 50, 150);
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

const all = () => [...document.querySelectorAll(".scene-say")].map((el) => ({ at: yOf(el), opens: el.querySelector(".scene-bubble")!.classList.contains("left") ? "right" : "left" }));

test("a second line that would land on one of the scene's already up opens the other way, or goes up over it", () => {
  // Room the other way: it opens that way, at its own height.
  const { rerender } = render(<><Bubble key="a" x={100} y={60} text="Over, under!" /></>);
  rerender(<><Bubble key="a" x={100} y={60} text="Over, under!" /><Bubble key="b" x={70} y={60} text="Mind the ribbon!" /></>);
  expect(all()).toEqual([{ at: 60, opens: "right" }, { at: 60, opens: "left" }]);
  cleanup();
  // None either way (it's told which way to open): up over it, a little apart.
  render(<><Bubble x={100} y={60} text="Over, under!" /><Bubble x={130} y={60} text="Mind the ribbon!" towards="right" /></>);
  expect(all()).toEqual([{ at: 60, opens: "right" }, { at: 88, opens: "right" }]);
  cleanup();
  // Far enough apart, each stays where it is.
  render(<><Bubble x={100} y={60} text="Over, under!" /><Bubble x={400} y={60} text="Mind the ribbon!" /></>);
  expect(all().map((b) => b.at)).toEqual([60, 60]);
});

test("a line that's ended is nothing to keep off: the next one in its place stays down", () => {
  const { rerender } = render(<><Bubble key="a" x={100} y={60} text="Over, under!" /></>);
  rerender(<><Bubble key="b" x={100} y={60} text="Mind the ribbon!" /></>);
  expect(all()).toEqual([{ at: 60, opens: "right" }]);
  // (And the same bubble with new words isn't in its own way.)
  rerender(<><Bubble key="b" x={100} y={60} text="Perfect plait!" /></>);
  expect(all()).toEqual([{ at: 60, opens: "right" }]);
});

test("the way it opens is settled once a line: it doesn't flip as its speaker crosses the window's middle", () => {
  const mid = window.innerWidth / 2;
  const { rerender } = render(<Bubble x={mid - 40} y={60} text="Coming through!" />);
  expect(all()).toEqual([{ at: 60, opens: "right" }]);
  for (const x of [mid - 10, mid + 10, mid + 200]) {
    rerender(<Bubble x={x} y={60} text="Coming through!" />);
    expect(all()).toEqual([{ at: 60, opens: "right" }]);
  }
  // The next line is settled afresh, where the speaker is by then.
  rerender(<Bubble x={mid + 200} y={60} text="Made it." />);
  expect(all()).toEqual([{ at: 60, opens: "left" }]);
});

test("one that went up over a passer-by's bubble stays up for the line, and the page is read once a line", () => {
  const passer = put("visitor-bubble left", 20, 300, 55, 79);
  const reads = vi.spyOn(document, "querySelectorAll");
  const { rerender } = render(<Bubble x={100} y={60} text="Perfect plait!" />);
  expect(at()).toBe(83);
  expect(reads).toHaveBeenCalledTimes(1);
  passer.remove();
  for (const x of [103, 106, 109]) rerender(<Bubble x={x} y={62} text="Perfect plait!" />);
  expect(at()).toBe(85); // (still that much over where it would have been)
  expect(reads).toHaveBeenCalledTimes(1);
  rerender(<Bubble x={109} y={62} text="Right, next." />);
  expect(at()).toBe(62);
  expect(reads).toHaveBeenCalledTimes(2);
});
