// The elves' igloo camp: its shape, where it goes, and when it's built.
import { describe, expect, it } from "vitest";
import { BUILD, FLAG_COLUMN, IGLOO, IGLOO_COLUMNS, IGLOO_NEEDS, IGLOO_ROWS, PIPE_COLUMN, WINDOWS, WINDOW_TALL, iglooBase, iglooSpot, roofRow, rowSpan, wantsBuild, workRun } from "./igloo.ts";
import { clearColumns } from "./buildspot.ts";

const at = (row: number, column: number) => IGLOO[IGLOO_ROWS - 1 - row][column];

describe("igloo", () => {
  it("is a big round igloo with a tunnel and a little one beside it: low and wide", () => {
    expect(IGLOO.every((row) => row.length === IGLOO_COLUMNS)).toBe(true);
    expect(IGLOO_ROWS).toBeLessThanOrEqual(30); // half the castle it took over from
    expect(rowSpan(0)).toEqual({ from: 0, to: IGLOO_COLUMNS - 1 }); // all along its foot
    // Only the kinds of pixel it's drawn in.
    expect(IGLOO.join("")).toMatch(/^[.Xldiowp]+$/);
    // Round: each ring of the big igloo no wider than the one under it.
    const wide = (row: number) => { const r = workRun(row); return r.to - r.from + 1; };
    for (let row = 12; row < 24; row++) expect(wide(row + 1)).toBeLessThanOrEqual(wide(row));
  });

  it("has doorways to look out of and a lit window, and a stovepipe on its roof", () => {
    expect(WINDOWS).toHaveLength(3);
    const [door, little, window] = WINDOWS;
    // The doorways are round-topped: open all across at the foot, and up their middle as tall as a head.
    for (const o of [door, little]) {
      expect(IGLOO[IGLOO_ROWS - 1 - o.row].slice(o.column, o.column + o.wide)).toBe("o".repeat(o.wide));
      for (let r = o.row; r < o.row + WINDOW_TALL; r++) expect(at(r, o.column + Math.floor(o.wide / 2))).toBe("o");
    }
    for (let r = window.row; r < window.row + WINDOW_TALL; r++) {
      expect(IGLOO[IGLOO_ROWS - 1 - r].slice(window.column, window.column + window.wide)).toBe("w".repeat(window.wide));
    }
    // The pipe stands on the roof, nothing floating under it, and rises clear of the top.
    const foot = roofRow(IGLOO_ROWS, PIPE_COLUMN - 1);
    expect(at(foot - 1, PIPE_COLUMN)).toBe("l");
    expect(at(IGLOO_ROWS - 1, PIPE_COLUMN)).toBe("p");
    expect(at(IGLOO_ROWS - 1, PIPE_COLUMN + 1)).toBe("p");
    // The flag stands on the big igloo's top.
    expect(roofRow(IGLOO_ROWS, FLAG_COLUMN)).toBe(25);
  });

  it("goes up a ring at a time from the foot, nothing floating, in forty seconds", () => {
    expect(IGLOO_ROWS * BUILD.rowMs).toBe(40_000);
    for (let row = 1; row < IGLOO_ROWS; row++) for (let c = 0; c < IGLOO_COLUMNS; c++) {
      if (at(row, c) !== "." && at(row, c) !== "o") expect(at(row - 1, c), `row ${row} column ${c}`).not.toBe(".");
    }
  });

  it("has its crew work on the big igloo's ring, not the stovepipe", () => {
    expect(workRun(3)).toEqual({ from: 0, to: IGLOO_COLUMNS - 1 });
    expect(workRun(24).from).toBeGreaterThan(20);
    const top = workRun(IGLOO_ROWS - 4);
    expect(top.to).toBeLessThan(PIPE_COLUMN);
  });

  it("goes nearest the middle where nothing's over it, off the forts", () => {
    const clear = Array(200).fill(true);
    expect(iglooSpot(clear, [])).toBe(64);
    // The Composer over the middle: beside it.
    const by = Array.from({ length: 300 }, (_, i) => i < 90 || i > 210);
    expect(iglooSpot(by, [])).toBe(19);
    // ...and not on a fort.
    expect(iglooSpot(clear, [{ from: 64, to: 74 }])).toBe(78);
    expect(iglooSpot(Array(30).fill(true), [])).toBeNull();
  });

  it("knows which columns have nothing over them", () => {
    expect(clearColumns(10, 3, [{ left: 9, right: 12 }], 0)).toEqual([true, true, true, false, true, true, true, true, true, true]);
  });

  it("stands on the least of the snow under it", () => {
    expect(iglooBase([9, ...Array(70).fill(7), 3, 9], 0)).toBe(7);
    expect(iglooBase([9, ...Array(69).fill(7), 3, 9], 0)).toBe(3);
  });

  it("is built when the camp's been quiet and there's snow enough, until it's done, and not often", () => {
    expect(wantsBuild(0, IGLOO_NEEDS, 0, BUILD.quietMs)).toBe(true);
    expect(wantsBuild(10, IGLOO_NEEDS, 0, BUILD.quietMs)).toBe(true);
    expect(wantsBuild(IGLOO_ROWS, IGLOO_NEEDS, 0, BUILD.quietMs)).toBe(false);
    expect(wantsBuild(0, IGLOO_NEEDS - 1, 0, BUILD.quietMs)).toBe(false);
    expect(wantsBuild(0, IGLOO_NEEDS, 1, BUILD.quietMs)).toBe(false);
    expect(wantsBuild(0, IGLOO_NEEDS, 0, BUILD.quietMs - 1)).toBe(false);
    expect(BUILD.everyMs).toEqual([300_000, 600_000]);
  });
});
