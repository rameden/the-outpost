// The ball drop: where it can go, the order the mast goes up and comes down in, the ball's way up and
// down with the count, the burst, and that it ends itself.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BALL_DROP, BALL_DROP_MS, BURST, CARRY, COUNT, HOIST, ballAt, keys, place, pose, shows, signRows, standing } from "./balldrop.tsx";
import { doingOf, flat, stageOf } from "../winter/mounds.fixtures.ts";
import type { BuildAt } from "../scene.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.useRealTimers(); });

const built = (left: number, right: number) => ({ left, right, foot: 12, top: 120 }) as BuildAt;

test("it needs a clear, even stretch of confetti, keeps off the stage, and doesn't need it standing", () => {
  expect(BALL_DROP.can(stageOf(flat(3)))).toBe(true);
  expect(BALL_DROP.can(stageOf(flat(0)))).toBe(false);
  expect(BALL_DROP.can(stageOf(flat(3), () => true))).toBe(false);
  expect(BALL_DROP.can(stageOf((c) => (c % 10) * 3))).toBe(false);
  expect(BALL_DROP.can({ ...stageOf(flat(3)), build: built(150, 450) })).toBe(false);
  const spot = place({ ...stageOf(flat(3)), build: built(0, 100) })!;
  expect(spot.mid - 150).toBeGreaterThan(100);
});

test("it comes round on the five-to-ten-minute clock", () => {
  expect(BALL_DROP.every).toEqual([300_000, 600_000]);
});

test("the sign is towards the middle of the window", () => {
  expect(place({ ...stageOf(flat(3)), build: built(400, 590) })!.dir).toBe(1);
  expect(place({ ...stageOf(flat(3)), build: built(0, 190) })!.dir).toBe(-1);
});

test("the mast goes up a part at a time, stands through the drop, and comes down sign first", () => {
  expect(standing(0)).toMatchObject({ lower: false, sign: false });
  expect(standing(800)).toMatchObject({ lower: true, upper: false });
  const whole = { lower: true, upper: true, guys: true, winch: true, sign: true };
  expect(standing(HOIST)).toMatchObject(whole);
  expect(standing(BURST + 1000)).toMatchObject(whole);
  const down = Array.from({ length: 60 }, (_, i) => standing(CARRY + i * 100));
  const goes = (part: keyof typeof whole) => down.findIndex((s) => !s[part]);
  expect(goes("sign")).toBe(0);
  expect(goes("sign")).toBeLessThan(goes("winch"));
  expect(goes("winch")).toBeLessThan(goes("guys"));
  expect(goes("guys")).toBeLessThan(goes("upper"));
  expect(goes("upper")).toBeLessThan(goes("lower"));
  expect(standing(BALL_DROP_MS)).toMatchObject({ lower: false, upper: false, sign: false });
});

test("the ball's carried in, hauled to the top, let down with the count, and gone once it bursts", () => {
  expect(ballAt(0)?.where).toBe("carried");
  const foot = ballAt(HOIST - 1)!;
  expect(foot.where).toBe("foot");
  const top = ballAt(COUNT)!;
  expect(top.h).toBeGreaterThan(100);
  expect(ballAt(COUNT + 5000)!.h).toBeLessThan(top.h);
  expect(ballAt(COUNT + 5000)!.h).toBeGreaterThan(foot.h);
  expect(ballAt(BURST - 1)!.h).toBeCloseTo(foot.h, 0);
  expect(ballAt(BURST)).toBeNull();
});

test("the sign is blank, then counts down from ten to one, then shows the year", () => {
  const now = new Date(2026, 11, 31);
  expect(shows(COUNT - 1, now).text).toBe("");
  expect(shows(COUNT, now).text).toBe("10");
  expect(shows(COUNT + 7500, now).text).toBe("3");
  expect(shows(BURST - 1, now).text).toBe("1");
  expect(shows(BURST, now).text).toBe("2027");
  // Every digit fits on the board.
  for (const [text, scale] of [["10", 2], ["8", 2], ["2027", 1]] as const) {
    const rows = signRows(text, scale);
    expect(rows.join("")).toMatch(/[YP]/);
    expect(rows.every((r) => r.length === rows[0].length)).toBe(true);
  }
});

test("each dwarf's keys run forward in time, and end off the window", () => {
  const go = { uEdge: -300, lead: 3000, exit: 2000 };
  for (let e = 0; e < 5; e++) {
    const list = keys(e, go);
    expect(list.every((k, i) => i === 0 || k.t >= list[i - 1].t)).toBe(true);
    expect(pose(list, BALL_DROP_MS).u).toBe(-300);
    expect(pose(list, -3000).u).toBe(-300);
  }
  expect(pose(keys(3, go), COUNT + 2000).act).toBe("crank");
  expect(pose(keys(0, go), BURST + 500).act).toBe("cheer");
});

test("five dwarves put it up, count it down, it bursts into confetti, and it ends itself without timers left", () => {
  const doing = doingOf(), View = BALL_DROP.View, stage = stageOf(flat(3));
  const { container, unmount } = render(<View stage={stage} doing={doing} rand={() => 0.4} />);
  expect(container.querySelectorAll(".scene-visitor")).toHaveLength(5);
  expect(container.querySelector(".bd-sign")).toBeNull();
  expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  const { lead } = place(stage, () => 0.4)!;
  act(() => { vi.advanceTimersByTime(lead + COUNT + 2500); });
  expect(doing.dig).toHaveBeenCalledTimes(1);
  expect(container.querySelector(".bd-sign")).not.toBeNull();
  expect(container.querySelector(".bd-ball")).not.toBeNull();
  expect(container.querySelector(".bd-rope")).not.toBeNull();
  expect(container.querySelector(".bd-crank.turn")).not.toBeNull();
  act(() => { vi.advanceTimersByTime(BURST - COUNT - 2500 + 300); });
  expect(container.querySelector(".bd-ball")).toBeNull();
  expect(container.querySelectorAll(".bd-burst i").length).toBeGreaterThan(10);
  expect(document.body.textContent).toContain("Happy New Year!");
  act(() => { vi.advanceTimersByTime(1000); });
  expect(doing.pile).toHaveBeenCalledTimes(1);
  expect(doing.done).not.toHaveBeenCalled();
  act(() => { vi.advanceTimersByTime(BALL_DROP_MS); });
  expect(container.querySelector(".bd-mast svg")).toBeNull();
  expect(doing.done).toHaveBeenCalledTimes(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

test("it shows nothing if the room's gone by the time it starts", () => {
  const View = BALL_DROP.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doingOf()} rand={Math.random} />);
  expect(container.innerHTML).toBe("");
});

test("if its place has gone by the time it starts, it's over at once", () => {
  const doing = doingOf(), View = BALL_DROP.View;
  const { container } = render(<View stage={stageOf(flat(0))} doing={doing} rand={() => 0.4} />);
  expect(container.innerHTML).toBe("");
  expect(doing.done).toHaveBeenCalledTimes(1);
});
