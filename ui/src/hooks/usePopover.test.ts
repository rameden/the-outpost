// A panel that opens from its button's left edge stays inside a narrow window.
import { afterEach, expect, test, vi } from "vitest";
import { inWindow } from "./usePopover.ts";

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

// A panel at these edges, in a window this wide.
function panel(left: number, right: number, wide: number) {
  const el = document.createElement("div");
  document.body.append(el);
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(wide);
  vi.spyOn(el, "offsetLeft", "get").mockReturnValue(left);
  vi.spyOn(el, "offsetWidth", "get").mockReturnValue(right - left);
  return el;
}

test("a panel that would run off the right edge is slid back inside", () => {
  const el = panel(64, 386, 375); // the model picker on a phone
  inWindow(el);
  expect(el.style.left).toBe("-23px"); // 386 - (375 - 12)
});

test("it's never slid past the left edge, and one that fits is left alone", () => {
  const tight = panel(20, 400, 375);
  inWindow(tight);
  expect(tight.style.left).toBe("-8px"); // as far as the left edge allows
  const fits = panel(64, 300, 375);
  fits.style.left = "-40px"; // (from a narrower window before)
  inWindow(fits);
  expect(fits.style.left).toBe("");
  inWindow(null);
});
