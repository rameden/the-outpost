// Whiteout on the page: the haze and the bar, the keys, pausing into the pill and back, landing,
// Reset, the best score kept in this browser, and its row in the top bar's ··· menu.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { Header } from "../components/Header.tsx";
import type { CampState } from "../types/camp.ts";
import { BEST } from "./Descent.tsx";
import { HAZE } from "./games.ts";
import { Whiteout } from "./Whiteout.tsx";

// The frames are run by hand: each call to run() is that many frames, 50 ms apart.
let frames = new Map<number, FrameRequestCallback>(), nextFrame = 0, clock = 0;
beforeEach(() => {
  frames = new Map(); clock = performance.now();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});
const run = (n: number) => act(() => {
  for (let i = 0; i < n; i++) {
    const due = [...frames.values()];
    frames.clear();
    clock += 50;
    due.forEach((cb) => cb(clock));
  }
});
const press = (key: string, type: "keyDown" | "keyUp" = "keyDown") => fireEvent[type](document.activeElement ?? document.body, { key });
const stat = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
// Down the slope tucked, for a second and a quarter: inside the clear snow a run starts on (START_CLEAR),
// whatever the seed. A quarter of a second more and a pair of flags on the first patch can be in the way.
const ski = () => { press("ArrowDown"); run(25); press("ArrowDown", "keyUp"); };

test("it starts with the haze over the page, its bar, and the keyboard to itself", () => {
  render(<><input aria-label="box" autoFocus /><Whiteout onClose={() => {}} /></>);
  expect(document.activeElement).toBe(document.body); // the keyboard is taken from the text box
  const haze = document.querySelector<HTMLElement>(".whiteout-haze")!;
  expect(haze.style.opacity).toBe(String(HAZE.descent));
  const bar = screen.getByRole("region", { name: "Whiteout" });
  expect(bar.className).toBe("game-bar");
  expect(screen.getByRole("button", { name: "Descent" }).getAttribute("aria-pressed")).toBe("true");
  expect([...bar.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Metres", "Style", "Score", "Best"]);
  expect([stat("Metres"), stat("Score"), stat("Best")]).toEqual(["0 m", "0", "0"]);
  expect(bar.querySelector(".game-keys")?.textContent).toContain("snowplough");
  // Its keys never reach the page (false: the default was prevented); any other key does.
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "]) { expect(press(key)).toBe(false); expect(press(key, "keyUp")).toBe(false); }
  expect(press("x")).toBe(true);
});

test("the bar counts the metres, the style and the score as you go", () => {
  render(<Whiteout onClose={() => {}} />);
  ski();
  const metres = Number(stat("Metres")!.replace(" m", ""));
  expect(metres).toBeGreaterThan(10);
  expect(stat("Style")).toBe("0");
  expect(stat("Score")).toBe(String(metres)); // metres plus style
  expect(stat("Best")).toBe(String(metres)); // the first run's best is this one
});

test("pausing gives the page back to a pill in the corner, and resuming carries on from there", () => {
  const onClose = vi.fn();
  render(<><input aria-label="box" /><Whiteout onClose={onClose} /></>);
  ski();
  const before = stat("Metres");
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  // No bar, no haze: a pill in the corner, saying where the run had got to.
  expect(document.querySelector(".game-bar")).toBeNull();
  expect(document.querySelector(".whiteout")?.className).toContain("paused");
  expect(screen.getByRole("region", { name: "Whiteout, paused" }).textContent).toContain(`Paused · Descent · ${before}`);
  // Nothing moves, and the keyboard is the page's again: arrows, space, P, Esc, all of it.
  run(10);
  screen.getByLabelText("box").focus();
  for (const key of ["ArrowDown", " ", "p", "Escape"]) expect(press(key)).toBe(true);
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(stat("Metres")).toBe(before); // the same run, where it was
  expect(document.activeElement).toBe(document.body); // the keys are the game's again
  expect(press("ArrowDown")).toBe(false);
  // P pauses too.
  expect(press("p")).toBe(false);
  expect(screen.getByRole("region", { name: "Whiteout, paused" })).toBeTruthy();
  // And from the pill, Land ends it.
  fireEvent.click(screen.getByRole("button", { name: "Land" }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("Esc lands, and so does Land", () => {
  const onClose = vi.fn();
  const { unmount } = render(<Whiteout onClose={onClose} />);
  expect(press("Escape")).toBe(false);
  expect(onClose).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Land" }));
  expect(onClose).toHaveBeenCalledTimes(2);
  unmount();
  expect(press("ArrowDown")).toBe(true); // and the keys are given back
  expect(press("Escape")).toBe(true);
});

test("Reset starts a new run from the top", () => {
  render(<Whiteout onClose={() => {}} />);
  ski();
  expect(stat("Metres")).not.toBe("0 m");
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  expect([stat("Metres"), stat("Style"), stat("Score")]).toEqual(["0 m", "0", "0"]);
  expect(stat("Best")).not.toBe("0"); // the best stays
});

test("the best score is kept in this browser, from one game to the next", () => {
  localStorage.setItem(BEST, "7");
  const { unmount } = render(<Whiteout onClose={() => {}} />);
  expect(stat("Best")).toBe("7");
  ski();
  const score = stat("Score")!;
  expect(Number(score)).toBeGreaterThan(7);
  expect(stat("Best")).toBe(score);
  expect(screen.getByRole("status").textContent).toBe("New best");
  fireEvent.click(screen.getByRole("button", { name: "Pause" })); // (pausing writes it down)
  expect(localStorage.getItem(BEST)).toBe(score);
  unmount();
  render(<Whiteout onClose={() => {}} />);
  expect(stat("Best")).toBe(score);
});

test("whoever shows the game can keep the pause themselves, as the app does for its top bar", () => {
  const onPause = vi.fn(), onResume = vi.fn();
  const { rerender } = render(<Whiteout onClose={() => {}} paused={false} onPause={onPause} onResume={onResume} />);
  press("p");
  expect(onPause).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("region", { name: "Whiteout, paused" })).toBeNull(); // not until it's told so
  rerender(<Whiteout onClose={() => {}} paused onPause={onPause} onResume={onResume} />);
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(onResume).toHaveBeenCalledTimes(1);
});

test("its row in the top bar's ··· menu starts it, then is its play and pause", () => {
  const S = { characters: [], quests: [], queued: [], parallel: 3, limits: [], skills: [], spend: { today: 0, week: 0, total: 0 }, runtime: "api", login: null } as unknown as CampState;
  const toggle = vi.fn();
  const more = () => screen.getByRole("button", { name: "More" });
  const row = (name: string) => { fireEvent.click(more()); return screen.getByRole("menuitemcheckbox", { name }); };
  const header = (whiteout?: "on" | "paused") => <Header S={S} store={createFeedStore()} conn="live" refresh={() => {}} onBarnstorm={() => {}} onWhiteout={toggle} whiteout={whiteout} />;
  const { rerender } = render(header());
  fireEvent.click(row("Whiteout"));
  expect(screen.queryByRole("menuitemcheckbox", { name: "Barnstorm" })).toBeNull(); // (the menu closed)
  expect(toggle).toHaveBeenCalledTimes(1);
  rerender(header("on"));
  expect(more().classList.contains("on")).toBe(true); // lit while the game is up
  const pause = row("Pause Whiteout");
  expect(pause.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("menuitemcheckbox", { name: "Barnstorm" })).toBeTruthy(); // beside Barnstorm's
  fireEvent.click(pause);
  rerender(header("paused"));
  expect(more().classList.contains("egg-paused") && !more().classList.contains("on")).toBe(true); // not running, but there to come back to
  expect(more().title).toContain("Whiteout is paused");
  const resume = row("Resume Whiteout");
  expect(resume.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(resume);
  expect(toggle).toHaveBeenCalledTimes(3);
});
