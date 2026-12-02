import { describe, expect, it } from "vitest";
import { FACES, PUMPKINS, carvedCount, halloweenWindow, pumpkinRow, pumpkinRows } from "./pumpkins.ts";

// Local times, as the page's clock has them.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h);
const iso = (y: number, m: number, d: number, h = 12) => at(y, m, d, h).toISOString();

describe("halloweenWindow", () => {
  it("runs from the start of 10/24 to the end of 10/31, this year", () => {
    const w = halloweenWindow(at(2026, 10, 28));
    expect(w.from).toBe(new Date(2026, 9, 24).getTime());
    expect(w.to).toBe(new Date(2026, 10, 1).getTime());
  });
});

describe("carvedCount", () => {
  it("counts the expeditions that finished within Halloween, up to now", () => {
    const finished = [iso(2026, 10, 23, 23), iso(2026, 10, 24, 0), iso(2026, 10, 26), iso(2026, 10, 29), iso(2026, 11, 1, 0)];
    expect(carvedCount(finished, at(2026, 10, 27))).toBe(2); // the 29th hasn't happened yet
    expect(carvedCount(finished, at(2026, 10, 31, 23))).toBe(3); // the 23rd and 11/1 are outside
  });
  it("stops at the row's length", () => {
    const finished = Array.from({ length: 30 }, (_, i) => iso(2026, 10, 25, i % 24));
    expect(carvedCount(finished, at(2026, 10, 31))).toBe(PUMPKINS);
    expect(carvedCount(finished, at(2026, 10, 31), 5)).toBe(5);
  });
  it("is none outside Halloween, or with nothing to count", () => {
    expect(carvedCount([iso(2026, 10, 25)], at(2026, 12, 1))).toBe(0);
    expect(carvedCount([iso(2025, 10, 25)], at(2026, 10, 30))).toBe(0); // last year's
    expect(carvedCount(undefined, at(2026, 10, 30))).toBe(0);
    expect(carvedCount(["not a time"], at(2026, 10, 30))).toBe(0);
  });
});

describe("pumpkinRow", () => {
  it("carves from the left, each with a face of its own, and leaves the rest plain", () => {
    const row = pumpkinRow(3);
    expect(row).toHaveLength(PUMPKINS);
    expect(row.slice(0, 3)).toEqual([{ carved: true, face: 0 }, { carved: true, face: 1 }, { carved: true, face: 2 }]);
    expect(row.slice(3).every((p) => !p.carved && p.face === null)).toBe(true);
    expect(new Set(pumpkinRow(PUMPKINS).map((p) => p.face)).size).toBe(PUMPKINS);
  });
});

describe("the drawings", () => {
  it("has a different face for every pumpkin in a full row, each cut inside the pumpkin", () => {
    expect(FACES.length).toBeGreaterThanOrEqual(PUMPKINS);
    const drawn = FACES.map((_, i) => pumpkinRows(i).join("/"));
    expect(new Set(drawn).size).toBe(FACES.length);
    for (const [i, face] of FACES.entries()) {
      expect(face.every((r) => r.length === 9)).toBe(true);
      const cuts = face.join("").split("Y").length - 1;
      expect(pumpkinRows(i).join("").split("Y").length - 1, `face ${i}`).toBe(cuts); // none falls off the edge
    }
  });
  it("draws a plain one with no cuts", () => {
    expect(pumpkinRows(null).join("")).not.toContain("Y");
  });
});
