// The falling follows the crew: light at rest, heavier the more are busy, and it changes gradually.
import { expect, test } from "vitest";
import { BUSIEST, IDLE_SHARE, busyCrew, howMany, intensity, pace, settle } from "./weather.ts";

test("nobody busy is at rest; each one busy makes it heavier, up to the most", () => {
  expect(intensity(0)).toBe(0);
  expect(intensity(-1)).toBe(0);
  expect(intensity(NaN)).toBe(0);
  expect(intensity(1)).toBeGreaterThan(0);
  expect(intensity(2)).toBeGreaterThan(intensity(1));
  expect(intensity(BUSIEST)).toBe(1);
  expect(intensity(BUSIEST + 5)).toBe(1);
});

test("only crew members at work count as busy, not those idle or waiting on you", () => {
  expect(busyCrew({})).toBe(0);
  expect(busyCrew({ scout: { status: "active", line: "" }, scribe: { status: "waiting", line: "" }, warden: { status: "idle", line: "" }, artificer: { status: "active", line: "x" } })).toBe(2);
});

test("it builds up quickly when work starts and settles back slowly once the crew is idle", () => {
  let up = 0;
  for (let t = 0; t < 2; t += 0.1) up = settle(up, 1, 0.1);
  let down = 1;
  for (let t = 0; t < 2; t += 0.1) down = settle(down, 0, 0.1);
  expect(up).toBeGreaterThan(0.5);
  expect(1 - down).toBeLessThan(up); // two seconds up goes further than two seconds down
  expect(down).toBeGreaterThan(0);
  // Left long enough, it gets there exactly, and stays.
  for (let t = 0; t < 120; t += 0.1) down = settle(down, 0, 0.1);
  expect(down).toBe(0);
  expect(settle(0.4, 0.4, 0.1)).toBe(0.4);
  // No time passing (or a clock that went backwards) changes nothing.
  expect(settle(0.3, 1, 0)).toBe(0.3);
  expect(settle(0.3, 1, -1)).toBe(0.3);
});

test("at rest a share of the most falls; at its heaviest all of it, never more; and it moves faster", () => {
  expect(howMany(60, 0)).toBe(Math.round(60 * IDLE_SHARE));
  expect(howMany(60, 1)).toBe(60);
  expect(howMany(60, 3)).toBe(60);
  expect(howMany(60, 0.5)).toBeGreaterThan(howMany(60, 0));
  expect(pace(0)).toBe(1);
  expect(pace(1)).toBeGreaterThan(1);
  expect(pace(5)).toBe(pace(1));
});
