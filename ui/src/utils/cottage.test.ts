// The spooks' candy cottage: its shape, where it goes, and when it's built.
import { describe, expect, it } from "vitest";
import { BITE, BUILD, COTTAGE, COTTAGE_COLUMNS, COTTAGE_HOLDS, COTTAGE_NEEDS, COTTAGE_ROWS, EAVE_ROW, FLAG_COLUMN, WINDOWS, WINDOW_TALL, cottageBase, cottageSpot, roofRow, wantsCottage, workRun } from "./cottage.ts";

const at = (row: number, column: number) => COTTAGE[COTTAGE_ROWS - 1 - row][column];
const row = (r: number) => COTTAGE[COTTAGE_ROWS - 1 - r];

describe("candy cottage", () => {
  it("is pink frosted walls under a wafer roof iced along its eave, with a lollipop either side", () => {
    expect(COTTAGE.every((r) => r.length === COTTAGE_COLUMNS)).toBe(true);
    expect(COTTAGE.join("")).toMatch(/^[.PhTWiwCckyogrus]+$/); // only the pixels it's drawn in
    expect(row(4)).toMatch(/P{5}/);
    expect(row(EAVE_ROW).slice(6, 54)).toMatch(/^i+W$/); // the eave: icing all along, to where it's bitten
    expect(row(EAVE_ROW + 4)).toMatch(/T{3}W/); // the wafer and its grid
    // Icing drips off the eave down the walls.
    expect([...row(EAVE_ROW - 2)].filter((c) => c === "i").length).toBeGreaterThan(5);
    // A lollipop either side: a stick, a round red-and-white head.
    for (const c of [2, COTTAGE_COLUMNS - 3]) {
      expect(at(0, c)).toBe("s");
      expect(at(14, c - 2) + at(14, c + 2)).toMatch(/^[ri]{2}$/);
    }
    // Gumdrops on its walls, in three colours.
    expect(new Set(COTTAGE.join("").match(/[gru]/g))).toEqual(new Set(["g", "r", "u"]));
  });

  it("has a chocolate door, a lit window in an icing frame, and a candy-corn chimney", () => {
    const [door, window] = WINDOWS;
    expect(row(door.row).slice(door.column, door.column + door.wide)).toMatch(/^[Cc]+$/);
    expect(COTTAGE.join("")).toContain("k"); // its knob
    for (let r = window.row; r < window.row + WINDOW_TALL; r++) expect(row(r).slice(window.column, window.column + window.wide)).toMatch(/^[wi]+$/);
    expect(at(window.row - 1, window.column)).toBe("i");
    // The chimney: yellow at its foot, orange, an iced tip, at the very top.
    const chimney = COTTAGE.map((r) => r[Math.round(FLAG_COLUMN)]).join("");
    expect(chimney).toMatch(/^i+o+y+/);
    expect(roofRow(COTTAGE_ROWS, Math.round(FLAG_COLUMN))).toBe(COTTAGE_ROWS);
  });

  it("has a bite out of its right-hand corner, where the roof meets the wall", () => {
    const wall = 56; // the walls' right-hand column
    expect(at(EAVE_ROW, wall + 1)).toBe("."); // the eave's corner, gone
    expect(at(EAVE_ROW - 2, wall)).toBe("."); // and the wall's under it
    expect(at(EAVE_ROW, wall - 3)).toBe("W"); // its edge shows the wafer inside...
    expect(at(EAVE_ROW - 2, wall - 3)).toBe("h"); // ...and the sponge
    expect(at(EAVE_ROW, 40)).toBe("i"); // the rest of the eave's there
    expect(at(4, wall)).toBe("h"); // and the wall below it
    expect(BITE.column).toBeGreaterThan(wall); // (it's bitten from outside the corner)
  });

  it("goes up a row at a time from the foot, in forty seconds, every five to ten minutes", () => {
    expect(COTTAGE_ROWS * BUILD.rowMs).toBe(40_000);
    expect(BUILD.everyMs).toEqual([300_000, 600_000]);
    // Nothing that goes up hangs in the air: each pixel has one under it or beside it in its row
    // (a lollipop's head and the eave reach out sideways).
    for (let r = 1; r < COTTAGE_ROWS; r++) for (let c = 0; c < COTTAGE_COLUMNS; c++) {
      if (at(r, c) === ".") continue;
      const held = at(r - 1, c) !== "." || (c > 0 && at(r, c - 1) !== "." && at(r - 1, c - 1) !== ".") || (c + 1 < COTTAGE_COLUMNS && at(r, c + 1) !== ".");
      expect(held, `row ${r} column ${c}`).toBe(true);
    }
  });

  it("has its crew work on the house's row, not a lollipop's or the chimney's", () => {
    expect(workRun(3).from).toBe(9); // the walls
    expect(workRun(EAVE_ROW).to - workRun(EAVE_ROW).from).toBeGreaterThan(40);
    const high = workRun(EAVE_ROW + 8);
    expect(high.to).toBeLessThan(43); // left of the chimney
    expect(roofRow(10, 20)).toBe(10);
    expect(roofRow(COTTAGE_ROWS, 30)).toBeGreaterThan(EAVE_ROW + 10); // under the roof's peak
    expect(roofRow(COTTAGE_ROWS, 2)).toBe(17); // a lollipop's top
  });

  it("goes nearest the middle where nothing's over it, off what's to be kept off", () => {
    const clear = Array(200).fill(true);
    expect(cottageSpot(clear, [])).toBe(67);
    const by = Array.from({ length: 300 }, (_, i) => i < 90 || i > 210);
    expect(cottageSpot(by, [])).toBe(24);
    expect(cottageSpot(clear, [{ from: 60, to: 140 }])).toBeNull();
    expect(cottageSpot(Array(50).fill(true), [])).toBeNull();
  });

  it("stands on the least of the sweets under it, is built once there are enough, and falls below that", () => {
    const heap = Array.from({ length: 100 }, (_, i) => 5 + (i % 7));
    expect(cottageBase(heap, 10)).toBe(5);
    expect(COTTAGE_HOLDS).toBeLessThan(COTTAGE_NEEDS);
    expect(wantsCottage(0, COTTAGE_NEEDS, 0, BUILD.quietMs)).toBe(true);
    expect(wantsCottage(0, COTTAGE_NEEDS - 1, 0, BUILD.quietMs)).toBe(false); // not enough sweets
    expect(wantsCottage(0, COTTAGE_NEEDS, 1, BUILD.quietMs)).toBe(false); // the crew at work
    expect(wantsCottage(0, COTTAGE_NEEDS, 0, BUILD.quietMs - 1)).toBe(false); // not quiet long enough
    expect(wantsCottage(COTTAGE_ROWS, 10, 0, BUILD.quietMs)).toBe(false); // already up
  });
});
