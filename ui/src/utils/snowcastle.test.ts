// The elves' snow castle: its shape, where it goes, and when it's built.
import { describe, expect, it } from "vitest";
import { BUILD, CASTLE, CASTLE_COLUMNS, CASTLE_NEEDS, CASTLE_ROWS, FLAG_COLUMN, TOWER_FLAGS, WINDOWS, WINDOW_TALL, castleBase, castleSpot, clearColumns, roofRow, rowSpan, wantsBuild, workRun } from "./snowcastle.ts";

describe("snowcastle", () => {
  it("is a wall between two towers and a tall keep, with battlements, a gate and a dozen windows", () => {
    expect(CASTLE.every((row) => row.length === CASTLE_COLUMNS)).toBe(true);
    expect(CASTLE_COLUMNS).toBeLessThanOrEqual(80);
    expect(CASTLE_ROWS).toBe(60);
    expect(WINDOWS).toHaveLength(12);
    const width = (row: number) => { const s = rowSpan(row); return s.to - s.from + 1; };
    expect(width(5)).toBe(CASTLE_COLUMNS - 2); // the wall
    expect(width(30)).toBe(CASTLE_COLUMNS); // the towers' flared tops
    expect(width(51)).toBe(15); // the keep's cone, at its eaves
    // The same both sides, in every row.
    for (const row of CASTLE) expect(row).toBe([...row].reverse().join(""));
    // Only the five kinds of pixel the castle is drawn in.
    expect(CASTLE.join("")).toMatch(/^[.Xlodi]+$/);
    // The gate at the foot with its portcullis, and every window open.
    expect(CASTLE[CASTLE_ROWS - 1].slice(31, 40)).toBe("ooooooooo");
    expect(CASTLE[CASTLE_ROWS - 1 - 6].slice(31, 40)).toBe("ddddddddd");
    for (const w of WINDOWS) for (let r = w.row; r < w.row + WINDOW_TALL; r++) {
      expect(CASTLE[CASTLE_ROWS - 1 - r].slice(w.column, w.column + w.wide)).toBe("o".repeat(w.wide));
    }
    // The main flag's pole stands on the top, and the towers' on their cones.
    expect(CASTLE[0][FLAG_COLUMN]).not.toBe(".");
    for (const c of TOWER_FLAGS) expect(roofRow(CASTLE_ROWS, c)).toBeGreaterThan(40);
    // Lit battlements.
    expect(CASTLE[CASTLE_ROWS - 1 - 17]).toMatch(/ll\.\.ll\.\.ll/);
  });

  it("takes the elves a minute to build, a row at a time from the foot", () => {
    expect(CASTLE_ROWS * BUILD.rowMs).toBe(60_000);
    // Half way up it's still a wall and the bottoms of its towers and keep, nothing floating.
    for (let row = 1; row < CASTLE_ROWS; row++) {
      const below = CASTLE[CASTLE_ROWS - row], here = CASTLE[CASTLE_ROWS - 1 - row];
      if (row >= 28 && row <= 38) continue; // (the flared tops hang out a little)
      if (row >= 44 && row <= 51) continue; // (so do the cones' eaves)
      for (let c = 0; c < CASTLE_COLUMNS; c++) if (here[c] !== "." && here[c] !== "o") expect(below[c], `row ${row} column ${c}`).not.toBe(".");
    }
  });

  it("has its crew work on the widest run of snow in the row they're at", () => {
    expect(workRun(5)).toEqual({ from: 1, to: CASTLE_COLUMNS - 2 });
    expect(workRun(20)).toEqual({ from: 25, to: 45 }); // the keep, not a battlement
    expect(workRun(58)).toEqual({ from: 35, to: 35 });
  });

  it("goes nearest the middle where nothing's over it, off the forts", () => {
    const clear = Array(200).fill(true);
    expect(castleSpot(clear, [])).toBe(64);
    // The Composer over the middle: beside it.
    const by = Array.from({ length: 300 }, (_, i) => i < 90 || i > 210);
    expect(castleSpot(by, [])).toBe(19);
    // ...and not on a fort.
    expect(castleSpot(clear, [{ from: 64, to: 74 }])).toBe(78);
    expect(castleSpot(Array(30).fill(true), [])).toBeNull();
  });

  it("knows which columns have nothing over them", () => {
    expect(clearColumns(10, 3, [{ left: 9, right: 12 }], 0)).toEqual([true, true, true, false, true, true, true, true, true, true]);
  });

  it("stands on the least of the snow under it", () => {
    expect(castleBase([9, ...Array(70).fill(7), 3, 9], 0)).toBe(7);
    expect(castleBase([9, ...Array(69).fill(7), 3, 9], 0)).toBe(3);
  });

  it("is built when the camp's been quiet and there's snow enough, until it's done", () => {
    expect(wantsBuild(0, CASTLE_NEEDS, 0, BUILD.quietMs)).toBe(true);
    expect(wantsBuild(10, CASTLE_NEEDS, 0, BUILD.quietMs)).toBe(true);
    expect(wantsBuild(CASTLE_ROWS, CASTLE_NEEDS, 0, BUILD.quietMs)).toBe(false);
    expect(wantsBuild(0, CASTLE_NEEDS - 1, 0, BUILD.quietMs)).toBe(false);
    expect(wantsBuild(0, CASTLE_NEEDS, 1, BUILD.quietMs)).toBe(false);
    expect(wantsBuild(0, CASTLE_NEEDS, 0, BUILD.quietMs - 1)).toBe(false);
  });
});
