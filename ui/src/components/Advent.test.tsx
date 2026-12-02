// Winter's advent calendar on the page: only for looks, each thing beside the part it sits on,
// and today's sparkle once a day.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ADVENT } from "../utils/advent.ts";
import { ART, Advent, SEEN_KEY } from "./Advent.tsx";

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON() {} }) as DOMRect;

beforeEach(() => {
  localStorage.clear();
  // A page with the message box and the top bar, and no terminal or notes rails.
  document.body.innerHTML = '<header class="top"></header><form class="composer-box"></form>';
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.matches("header.top")) return rect(0, 0, 1000, 50);
    if (this.matches(".composer-box")) return rect(300, 600, 600, 100);
    return rect(0, 0, 0, 0);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = ""; });

const shown = (c: HTMLElement) => [...c.querySelectorAll(".advent-item")].map((e) => e.className.split(" ")[1].slice(2));

test("every day in the list has a drawing", () => {
  expect(ADVENT.filter((a) => !ART[a.id]).map((a) => a.id)).toEqual([]);
});

test("on 12/01 the wreath sits on the message box's top-right corner, and takes no part in the page", () => {
  const { container } = render(<Advent now={new Date(2026, 11, 1, 9)} />, { container: document.body.appendChild(document.createElement("div")) });
  const layer = container.querySelector(".advent")!;
  expect(layer.getAttribute("aria-hidden")).toBe("true");
  expect(shown(container)).toEqual(["wreath"]);
  const wreath = container.querySelector<HTMLElement>(".a-wreath")!;
  expect([wreath.style.left, wreath.style.top]).toEqual(["866px", "588px"]);
});

test("later on, only the things whose part is on the page are drawn", () => {
  const { container } = render(<Advent now={new Date(2026, 11, 24, 9)} />, { container: document.body.appendChild(document.createElement("div")) });
  const ids = shown(container);
  expect(ids).toContain("holly");
  expect(ids).toContain("drift");
  expect(ids).not.toContain("candycane"); // on the terminal's rail, which this page hasn't got
  expect(ids.every((id) => ["header.top", ".composer-box"].includes(ADVENT.find((a) => a.id === id)!.place.at))).toBe(true);
});

test("nothing at all outside the season", () => {
  const { container } = render(<Advent now={new Date(2026, 6, 4)} />);
  expect(container.querySelector(".advent")).toBeNull();
});

test("today's thing sparkles the first time it's seen that day, and not again on a reload", () => {
  vi.useFakeTimers();
  const now = new Date(2026, 11, 1, 9);
  const first = render(<Advent now={now} />, { container: document.body.appendChild(document.createElement("div")) });
  expect(first.container.querySelector(".a-wreath .advent-sparkle")).not.toBeNull();
  expect(localStorage.getItem(SEEN_KEY)).toBe("2026-12-01");
  act(() => { vi.advanceTimersByTime(7000); });
  expect(first.container.querySelector(".advent-sparkle")).toBeNull();
  first.unmount();
  const again = render(<Advent now={now} />, { container: document.body.appendChild(document.createElement("div")) });
  expect(again.container.querySelector(".a-wreath")).not.toBeNull();
  expect(again.container.querySelector(".advent-sparkle")).toBeNull();
});
