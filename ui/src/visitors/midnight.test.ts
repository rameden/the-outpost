import { describe, expect, it } from "vitest";
import { CHEER_MS, COUNT, GATHER_MS, LATE_MS, LEAVE_MS, burstsAt, midnightAt, skewToEve } from "./midnight.ts";

// A moment on this machine's local clock.
const at = (y: number, mo: number, d: number, h: number, mi: number, s: number, ms = 0) => new Date(y, mo, d, h, mi, s, ms).getTime();

describe("midnightAt", () => {
  it("is quiet on an ordinary evening, and looks again within a minute", () => {
    const r = midnightAt(at(2026, 11, 30, 23, 59, 55));
    expect(r.at).toBeNull();
    expect(r.next).toBeLessThanOrEqual(60_000);
  });

  it("wakes up just in time for the gathering", () => {
    const r = midnightAt(at(2026, 11, 31, 23, 59, 40));
    expect(r.at).toBeNull();
    expect(r.next).toBe(20_000 - COUNT * 1000 - GATHER_MS);
  });

  it("has them walk on a few seconds before the count", () => {
    expect(midnightAt(at(2026, 11, 31, 23, 59, 47)).at).toEqual({ phase: "gather" });
    expect(midnightAt(at(2026, 11, 31, 23, 59, 47)).next).toBe(3_000);
  });

  it("counts ten down to one over the last ten seconds", () => {
    expect(midnightAt(at(2026, 11, 31, 23, 59, 50)).at).toEqual({ phase: "count", n: 10 });
    expect(midnightAt(at(2026, 11, 31, 23, 59, 50, 400)).at).toEqual({ phase: "count", n: 10 });
    expect(midnightAt(at(2026, 11, 31, 23, 59, 50, 400)).next).toBe(600);
    expect(midnightAt(at(2026, 11, 31, 23, 59, 55)).at).toEqual({ phase: "count", n: 5 });
    expect(midnightAt(at(2026, 11, 31, 23, 59, 59, 999)).at).toEqual({ phase: "count", n: 1 });
    expect(midnightAt(at(2026, 11, 31, 23, 59, 59, 999)).next).toBe(1);
  });

  it("cheers from midnight for a few seconds, walks off, then goes quiet", () => {
    expect(midnightAt(at(2027, 0, 1, 0, 0, 0)).at).toEqual({ phase: "cheer", since: 0 });
    expect(midnightAt(at(2027, 0, 1, 0, 0, 2)).at).toEqual({ phase: "cheer", since: 2_000 });
    expect(midnightAt(at(2027, 0, 1, 0, 0, 2)).next).toBe(CHEER_MS - 2_000);
    expect(midnightAt(at(2027, 0, 1, 0, 0, 0) + CHEER_MS)).toEqual({ at: { phase: "leave", since: 0 }, next: LEAVE_MS });
    expect(midnightAt(at(2027, 0, 1, 0, 0, 0) + CHEER_MS + 1_000)).toEqual({ at: { phase: "leave", since: 1_000 }, next: LEAVE_MS - 1_000 });
    expect(midnightAt(at(2027, 0, 1, 0, 0, 0) + CHEER_MS + LEAVE_MS).at).toBeNull();
  });

  it("leaves every other midnight alone", () => {
    expect(midnightAt(at(2027, 0, 1, 23, 59, 55)).at).toBeNull();
    expect(midnightAt(at(2027, 0, 2, 0, 0, 1)).at).toBeNull();
    expect(midnightAt(at(2026, 6, 1, 0, 0, 1)).at).toBeNull();
  });
});

describe("burstsAt", () => {
  it("throws confetti only for a page that saw midnight on time", () => {
    expect(burstsAt(0)).toBe(true);
    expect(burstsAt(LATE_MS - 1)).toBe(true);
    expect(burstsAt(LATE_MS)).toBe(false); // the tab was asleep or hidden: it only cheers
    expect(burstsAt(-1)).toBe(false);
  });
});

describe("skewToEve", () => {
  it("puts the clock a moment before the gathering", () => {
    const now = at(2026, 11, 1, 10, 0, 0);
    const r = midnightAt(now + skewToEve(now));
    expect(r.at).toBeNull();
    expect(r.next).toBe(1_000);
    expect(midnightAt(now + skewToEve(now) + 1_000).at).toEqual({ phase: "gather" });
  });
});
