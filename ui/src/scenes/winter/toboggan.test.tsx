// The toboggan run: where it can go, the order it goes up and comes down in, and that it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BOARD, GO, STOPPED, TOBOGGAN, TOBOGGAN_MS, keys, linesOf, place, pose, standing } from "./toboggan.tsx";
import { lineAt } from "./mounds.tsx";
import { doingOf, flat, stageOf } from "./mounds.fixtures.ts";
import { iglooAt } from "./snow.fixtures.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

test("it needs a clear, flat stretch with snow on it, and keeps off the igloo", () => {
  expect(TOBOGGAN.can(stageOf(flat(4)))).toBe(true);
  expect(TOBOGGAN.can(stageOf(flat(1)))).toBe(false);
  expect(TOBOGGAN.can(stageOf(flat(4), () => true))).toBe(false);
  expect(TOBOGGAN.can(stageOf((c) => (c % 10) * 2))).toBe(false);
  const stage = stageOf(flat(4));
  const wide = { ...stage, build: iglooAt({ left: 200, right: 400 }) };
  expect(TOBOGGAN.can(wide)).toBe(false);
  const side = { ...stage, build: iglooAt({ left: 0, right: 100 }) };
  const spot = place(side)!;
  expect(Math.min(spot.x0, spot.x0 + spot.dir * 120)).toBeGreaterThan(112);
});

test("the chute points at the middle of the window", () => {
  expect(place({ ...stageOf(flat(4)), build: iglooAt({ left: 400, right: 500 }) })!.dir).toBe(1);
  expect(place({ ...stageOf(flat(4)), build: iglooAt({ left: 0, right: 100 }) })!.dir).toBe(-1);
});

test("it goes up a part at a time, stands through the big ride, and is taken down chute first", () => {
  expect(standing(0)).toMatchObject({ legs: false, chute: false });
  expect(standing(800)).toMatchObject({ legs: true, braces: false });
  const whole = { legs: true, braces: true, top: true, trestles: true, chute: true };
  expect(standing(8000)).toMatchObject(whole);
  expect(standing(STOPPED + 1000)).toMatchObject(whole); // nothing gives way
  const down = Array.from({ length: 80 }, (_, i) => standing(STOPPED + i * 100));
  const goes = (part: keyof typeof whole) => down.findIndex((s) => !s[part]);
  expect(goes("chute")).toBeGreaterThan(0);
  expect(goes("chute")).toBeLessThan(goes("trestles"));
  expect(goes("trestles")).toBeLessThan(goes("legs"));
  expect(standing(TOBOGGAN_MS)).toMatchObject({ legs: false, top: false, chute: false });
});

test("each elf's keys run forward in time, and end off the window", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2000 };
  for (let e = 0; e < 5; e++) {
    const list = keys(e, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(list, TOBOGGAN_MS).u).toBe(-300);
    expect(pose(list, -3000).u).toBe(-300);
  }
});

test("five elves march in, the run goes up, they ride it to a stop and cheer, and it ends itself without timers left", () => {
  const doing = doingOf(), View = TOBOGGAN.View;
  const { container, unmount } = render(<View stage={stageOf(flat(4))} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(5);
  expect(container.querySelector(".tob-chute")).toBeNull();
  expect(container.querySelector("[aria-hidden], button, a")?.getAttribute("aria-hidden")).toBe("true");
  const { lead } = place(stageOf(flat(4)))!;
  act(() => { vi.advanceTimersByTime(lead + 9000); });
  expect(container.querySelector(".tob-chute")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(STOPPED - 9000 + 800); });
  expect(container.querySelector(".tob-chute")).not.toBeNull(); // still standing after the big ride
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(5); // all off the toboggan, on their feet
  expect(document.body.textContent).toContain("Best. Ride. Ever.");
  expect(doing.dig).toHaveBeenCalledTimes(1); // (the stretch levelled as they got there)
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(TOBOGGAN_MS); });
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("it shows nothing if the room's gone by the time it starts", () => {
  const View = TOBOGGAN.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doingOf()} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
});

test("each line comes as its moment does, and is up long enough to read", () => {
  const lines = linesOf(["Wheee!", "Who waxed this?", "Again! Again!"]);
  expect(lines.map(([at]) => at)).toEqual(lines.map(([at]) => at).sort((a, b) => a - b));
  const up = new Map<string, number>();
  for (let t = 0; t < TOBOGGAN_MS; t += 20) { const say = lineAt(lines, t); if (say) up.set(say[2], (up.get(say[2]) ?? 0) + 20); }
  expect(up.size).toBe(lines.length);
  for (const [line, ms] of up) expect(ms, line).toBeGreaterThanOrEqual(900);
  const said = (t: number) => lineAt(lines, t)?.[2];
  expect(said(BOARD + 600)).toBe("Room for one more!");
  expect(said(GO - 100)).toBe("Everyone hold on!");
  expect(said(GO + 400)).toBe("Wheeeeee!");       // as it goes, not after
  expect(said(STOPPED + 600)).toBe("Best. Ride. Ever.");
});
