// New Year's Eve on the page: the dwarves walk on, count the last ten seconds, cheer, and ask for
// the confetti once, on time; a tab that slept through midnight gets the cheer and no confetti.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LEAVE_MS, MIDNIGHT } from "./midnight.ts";
import { Midnight } from "./Midnight.tsx";

let bursts = 0;
const onBurst = () => { bursts++; };
const phase = () => document.querySelector<HTMLElement>(".midnight")?.dataset.phase ?? null;
const said = () => [...document.querySelectorAll(".midnight-bubble")].map((b) => b.textContent);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  bursts = 0;
  window.addEventListener(MIDNIGHT, onBurst);
});
afterEach(() => { cleanup(); vi.useRealTimers(); window.removeEventListener(MIDNIGHT, onBurst); history.replaceState(null, "", "/"); });

test("the dwarves walk on, count ten down to one, and cheer the year in with one burst of confetti", () => {
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 40));
  render(<Midnight />);
  expect(phase()).toBeNull();
  act(() => { vi.advanceTimersByTime(6_100); });
  expect(phase()).toBe("gather");
  expect(document.querySelectorAll(".midnight-dwarf")).toHaveLength(3);
  expect(document.querySelectorAll(".midnight-dwarf.walking")).toHaveLength(3);
  act(() => { vi.advanceTimersByTime(4_000); });
  expect(phase()).toBe("count");
  expect(said()).toEqual(["10", "10", "10"]);
  const heard: string[] = [];
  for (let i = 0; i < 9; i++) { act(() => { vi.advanceTimersByTime(1_000); }); heard.push(said()[1]!); }
  expect(heard).toEqual(["9", "8", "7", "6", "5", "4", "3", "2", "1"]);
  expect(bursts).toBe(0);
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(phase()).toBe("cheer");
  expect(said()).toEqual(["Hooray!", "Happy New Year!", "2027!"]);
  expect(bursts).toBe(1);
  // Then they walk off, back the way each came, saying nothing.
  const facing = () => [...document.querySelectorAll(".midnight-body")].map((b) => b.classList.contains("flip"));
  expect(facing()).toEqual([false, false, true]);
  act(() => { vi.advanceTimersByTime(6_000); });
  expect(phase()).toBe("leave");
  expect(document.querySelectorAll(".midnight-dwarf.walking.leaving")).toHaveLength(3);
  expect(facing()).toEqual([true, true, false]);
  expect(said()).toEqual([]);
  act(() => { vi.advanceTimersByTime(LEAVE_MS); });
  expect(phase()).toBeNull();
  expect(bursts).toBe(1);
});

test("a tab that wakes a few seconds after midnight gets the cheer, and no confetti", () => {
  vi.setSystemTime(new Date(2027, 0, 1, 0, 0, 3));
  render(<Midnight />);
  expect(phase()).toBe("cheer");
  expect(bursts).toBe(0);
});

test("with less motion asked for, the count still shows, standing still", () => {
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 47));
  render(<Midnight still />);
  expect(phase()).toBe("gather");
  expect(document.querySelector(".midnight.still")).not.toBeNull();
  expect(document.querySelectorAll(".midnight-dwarf.walking")).toHaveLength(0);
  act(() => { vi.advanceTimersByTime(5_050); });
  expect(said()[1]).toBe("8");
  // Once they've cheered they're gone: nobody walks off.
  act(() => { vi.advanceTimersByTime(8_000); });
  expect(phase()).toBe("cheer");
  act(() => { vi.advanceTimersByTime(6_000); });
  expect(phase()).toBeNull();
});

test("#midnight in the address tries it out on any day, and is taken off again", () => {
  vi.setSystemTime(new Date(2026, 11, 1, 15, 30, 0));
  history.replaceState(null, "", "/#midnight");
  render(<Midnight />);
  expect(location.hash).toBe("");
  expect(phase()).toBeNull();
  act(() => { vi.advanceTimersByTime(1_100); });
  expect(phase()).toBe("gather");
  act(() => { vi.advanceTimersByTime(14_000); });
  expect(phase()).toBe("cheer");
  expect(bursts).toBe(1);
});
