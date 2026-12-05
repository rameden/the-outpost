import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { aim, outcome, SnowballFight, taunt, type Field, type Side } from "./SnowballFight.tsx";

const LEFT: Side = { x: 100, y: 20, faces: 1, fortX: 125, fortTop: 40 };
const RIGHT: Side = { x: 500, y: 20, faces: -1, fortX: 475, fortTop: 40 };
const FIELD: Field = { ground: () => 20, width: 600 };
const half = () => 0.5;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test("throws mostly hit, but some fall short, some go long and a few go off the screen", () => {
  expect(outcome(() => 0.1)).toBe("hit");
  expect(outcome(() => 0.5)).toBe("short");
  expect(outcome(() => 0.65)).toBe("dribble");
  expect(outcome(() => 0.8)).toBe("long");
  expect(outcome(() => 0.95)).toBe("away");
});

test("where each kind of throw lands, from the left fort at the right one", () => {
  const hit = aim("hit", LEFT, RIGHT, FIELD, half);
  expect(hit.to).toEqual([475, 40]);
  expect(hit.splat).toBe(true);
  const short = aim("short", LEFT, RIGHT, FIELD, half).to[0];
  const dribble = aim("dribble", LEFT, RIGHT, FIELD, half).to[0];
  expect(dribble).toBeGreaterThan(110);
  expect(dribble).toBeLessThan(short);
  expect(short).toBeLessThan(475);
  const long = aim("long", LEFT, RIGHT, FIELD, half);
  expect(long.to[0]).toBeGreaterThan(475);
  expect(long.to[0]).toBeLessThanOrEqual(600);
  const away = aim("away", LEFT, RIGHT, FIELD, half);
  expect(away.to[0]).toBeGreaterThan(600);
  expect(away.splat).toBe(false);
  expect(aim("away", RIGHT, LEFT, FIELD, half).to[0]).toBeLessThan(0); // the other way, off the left edge
});

test("only one ball is in the air at a time, and it carries no splat until it lands", () => {
  const { container } = render(<SnowballFight sides={[LEFT, RIGHT]} field={FIELD} rand={() => 0.1} />);
  for (let i = 0; i < 8; i++) {
    act(() => { vi.advanceTimersByTime(700); });
    expect(container.querySelectorAll(".fight-ball").length).toBeLessThanOrEqual(1);
  }
  expect(container.querySelectorAll(".fight-ball")).toHaveLength(1);
});

test("a hit gets the thrower crowing (or the one hit sulking), a miss gets the other jeering, and some get nothing", () => {
  const seq = (...xs: number[]) => () => xs.shift() ?? 0;
  expect(taunt("hit", 0, seq(0.9))).toBeNull();
  expect(taunt("hit", 0, seq(0.1, 0.1, 0))?.who).toBe(0);
  expect(taunt("hit", 0, seq(0.1, 0.9, 0))?.who).toBe(1);
  for (const o of ["short", "dribble", "long", "away"] as const) {
    const t = taunt(o, 1, seq(0.1, 0.99));
    expect(t?.who).toBe(0);
    expect(t?.text.length).toBeGreaterThan(0);
  }
});

test("what's said comes once the ball's down, over the elf who says it", () => {
  const { container } = render(<SnowballFight sides={[LEFT, RIGHT]} field={FIELD} rand={() => 0.1} />);
  const said = () => container.querySelector(".fight-say .scene-bubble")?.textContent;
  act(() => { vi.advanceTimersByTime(510); }); // thrown
  expect(said()).toBeUndefined();
  act(() => { vi.advanceTimersByTime(1500); }); // landed: a hit, and its thrower crows
  expect(said()).toBeTruthy();
});
