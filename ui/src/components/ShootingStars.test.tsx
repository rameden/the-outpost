// Shooting stars over Today's crew: each pull request that merged since you last looked crosses once, one
// at a time, and a press opens it. What's been seen is kept in the browser.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GAP_MS, KEEP, MOST, ShootingStars, pathOf, unseen, type MergedPull } from "./ShootingStars.tsx";

// The page's motion setting: less motion matches "(prefers-reduced-motion: reduce)".
const motion = (less: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: less && q.includes("reduce"), addEventListener() {}, removeEventListener() {} }));
const hidden = (is: boolean) => { vi.spyOn(document, "hidden", "get").mockReturnValue(is); act(() => { document.dispatchEvent(new Event("visibilitychange")); }); };

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); motion(false); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

const css = readFileSync(join(__dirname, "..", "styles", "shooting-stars.css"), "utf8");
const pull = (n: number): MergedPull => ({ title: `#${n} Pull request ${n}`, url: `https://github.com/acme/web/pull/${n}` });
const kept = (): string[] => JSON.parse(localStorage.getItem("camp-stars-seen") ?? "[]");
const wait = (ms = GAP_MS) => act(() => { vi.advanceTimersByTime(ms); });
const star = (c: HTMLElement) => c.querySelector<HTMLAnchorElement>("a.shooting-star");
// (jsdom's styles know the animation property only by its WebKit name, so React listens for that event's name here)
const cross = (c: HTMLElement) => { const el = star(c)!; fireEvent.animationEnd(el); if (el.isConnected) fireEvent(el, new Event("webkitAnimationEnd", { bubbles: true })); };

test("which ones are still to cross: not the ones seen, each once, and only those with a web address", () => {
  const list = [pull(1), pull(2), pull(1), { title: "#3 Odd", url: "javascript:alert(1)" }, { title: "#4 Plain", url: "http://example.com/4" }];
  expect(unseen(list, [])).toEqual([pull(1), pull(2)]);
  expect(unseen(list, [pull(1).url])).toEqual([pull(2)]);
  expect(unseen([], [pull(1).url])).toEqual([]);
});

test("each has a path of its own, the same every time, that stays inside the sky", () => {
  for (const n of [1, 2, 3, 57, 1062]) {
    const p = pathOf(pull(n).url);
    expect(p).toEqual(pathOf(pull(n).url));
    expect(p.top).toBeGreaterThanOrEqual(4); expect(p.top).toBeLessThanOrEqual(34);
    expect(p.tilt).toBeGreaterThanOrEqual(3); expect(p.tilt).toBeLessThanOrEqual(8);
    expect(p.secs).toBeGreaterThanOrEqual(3.2); expect(p.secs).toBeLessThanOrEqual(4);
  }
  expect(new Set([1, 2, 3, 4, 5, 6].map((n) => JSON.stringify(pathOf(pull(n).url)))).size).toBeGreaterThan(1);
});

test("they cross one at a time, each a link to its pull request, and one that has crossed isn't sent again", () => {
  const { container, unmount } = render(<ShootingStars merged={[pull(1), pull(2)]} />);
  expect(star(container)).toBeNull(); // a quiet moment first
  wait();
  const first = star(container)!;
  expect([first.getAttribute("href"), first.target, first.rel]).toEqual([pull(1).url, "_blank", "noopener noreferrer"]);
  expect(first.textContent).toBe("Merged: #1 Pull request 1"); // what it says under the pointer
  expect(container.querySelectorAll("a").length).toBe(1);
  expect(kept()).toEqual([]); // not seen until it has crossed
  cross(container);
  expect(star(container)).toBeNull();
  expect(kept()).toEqual([pull(1).url]);
  wait();
  expect(star(container)!.getAttribute("href")).toBe(pull(2).url);
  cross(container);
  wait(GAP_MS * 3);
  expect(star(container)).toBeNull(); // the sky is calm again
  unmount();
  // The next time on Today: nothing, until another merges.
  const again = render(<ShootingStars merged={[pull(1), pull(2)]} />);
  wait();
  expect(star(again.container)).toBeNull();
  again.rerender(<ShootingStars merged={[pull(3), pull(1), pull(2)]} />);
  wait();
  expect(star(again.container)!.getAttribute("href")).toBe(pull(3).url);
});

test("it's for the pointer only: the sky is hidden from a screen reader and its link is out of the tab order", () => {
  const { container } = render(<ShootingStars merged={[pull(1)]} />);
  wait();
  expect(container.querySelector(".sky-shoot")!.getAttribute("aria-hidden")).toBe("true");
  expect(star(container)!.tabIndex).toBe(-1);
});

test("pressing one counts as seeing it, and the next follows", () => {
  const { container } = render(<ShootingStars merged={[pull(1), pull(2)]} />);
  wait();
  star(container)!.addEventListener("click", (e) => e.preventDefault()); // (nowhere to go in a test)
  fireEvent.click(star(container)!);
  expect(star(container)).toBeNull();
  expect(kept()).toEqual([pull(1).url]);
  wait();
  expect(star(container)!.getAttribute("href")).toBe(pull(2).url);
});

test("one cut short by leaving Today comes back", () => {
  const { container, unmount } = render(<ShootingStars merged={[pull(1)]} />);
  wait();
  expect(star(container)).not.toBeNull();
  unmount();
  expect(kept()).toEqual([]);
  const again = render(<ShootingStars merged={[pull(1)]} />);
  wait();
  expect(star(again.container)!.getAttribute("href")).toBe(pull(1).url);
});

test("a page you can't see sends none, and one in the sky as it's hidden crosses again when you're back", () => {
  const { container } = render(<ShootingStars merged={[pull(1)]} />);
  wait();
  expect(star(container)).not.toBeNull();
  hidden(true);
  expect(star(container)).toBeNull();
  wait(GAP_MS * 3);
  expect(star(container)).toBeNull();
  expect(kept()).toEqual([]);
  hidden(false);
  wait();
  expect(star(container)!.getAttribute("href")).toBe(pull(1).url);
});

test(`at most ${MOST} cross in one stay, and the rest come the next time`, () => {
  const many = Array.from({ length: MOST + 2 }, (_, i) => pull(i + 1));
  const { container, unmount } = render(<ShootingStars merged={many} />);
  for (let i = 0; i < MOST; i++) { wait(); cross(container); }
  wait(GAP_MS * 3);
  expect(star(container)).toBeNull();
  expect(kept().length).toBe(MOST);
  unmount();
  const again = render(<ShootingStars merged={many} />);
  wait();
  expect(star(again.container)!.getAttribute("href")).toBe(pull(MOST + 1).url);
});

test("only the newest addresses are remembered, so what's kept stays small", () => {
  localStorage.setItem("camp-stars-seen", JSON.stringify(Array.from({ length: KEEP }, (_, i) => `https://github.com/acme/old/pull/${i}`)));
  const { container } = render(<ShootingStars merged={[pull(1)]} />);
  wait(); cross(container);
  expect(kept().length).toBe(KEEP);
  expect(kept().at(-1)).toBe(pull(1).url);
  expect(kept()[0]).toBe("https://github.com/acme/old/pull/1");
});

test("what's kept that isn't a list of addresses is read as nothing seen", () => {
  localStorage.setItem("camp-stars-seen", "{oops");
  const { container } = render(<ShootingStars merged={[pull(1)]} />);
  wait();
  expect(star(container)).not.toBeNull();
});

test("with less motion asked for, nothing crosses and nothing is marked seen", () => {
  motion(true);
  const { container } = render(<ShootingStars merged={[pull(1)]} />);
  wait(GAP_MS * 3);
  expect(container.innerHTML).toBe("");
  expect(kept()).toEqual([]);
  // (and the stylesheet hides the layer too, for a setting changed while one is crossing)
  expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.sky-shoot \{ display: none; \} \}/);
});

test("only the star takes the pointer, and it stops under it", () => {
  expect(css).toMatch(/\.sky-shoot \{[^}]*pointer-events: none;/);
  expect(css).toMatch(/\.shooting-star \{[^}]*pointer-events: auto;/);
  expect(css).toMatch(/\.shooting-star:hover \{ animation-play-state: paused; \}/);
  expect(css).toMatch(/\.shooting-star-name \{ display: none;/);
  expect(css).toMatch(/\.shooting-star:hover \.shooting-star-name \{ display: block; \}/);
});
