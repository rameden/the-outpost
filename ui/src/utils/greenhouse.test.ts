// The bunnies' greenhouse: its shape, where it goes, and when it's built.
import { describe, expect, it } from "vitest";
import {
  BUILD, DOOR, EAVES_ROW, FLAG_COLUMN, GREENHOUSE, GREENHOUSE_COLUMNS, GREENHOUSE_HOLDS, GREENHOUSE_NEEDS, GREENHOUSE_ROWS, POTS, SHELF_ROW, SILL_ROW,
  WINDOWS, WINDOW_TALL, greenhouseBase, greenhouseSpot, roofRow, rowSpan, wantsBuild,
} from "./greenhouse.ts";

const at = (row: number, column: number) => GREENHOUSE[GREENHOUSE_ROWS - 1 - row][column];
const row = (r: number) => GREENHOUSE[GREENHOUSE_ROWS - 1 - r];

describe("greenhouse", () => {
  it("is a glass house on a brick kerb, with a pitched roof coming in to a ridge", () => {
    expect(GREENHOUSE.every((r) => r.length === GREENHOUSE_COLUMNS)).toBe(true);
    expect(GREENHOUSE.join("")).toMatch(/^[.kmflghDnspreby]+$/); // only the kinds of pixel it's drawn in
    expect(row(0)).toMatch(/^[kmfD]+$/);                            // the kerb, and the door's foot
    expect(row(SILL_ROW)).toMatch(/^lf+D+f+l$/);                    // the sill, but for the door
    expect(row(EAVES_ROW)).toBe(`ll${"f".repeat(GREENHOUSE_COLUMNS - 4)}ll`);
    // Outlined all round above the kerb, so it stands off a white page.
    for (let r = SILL_ROW; r <= EAVES_ROW; r++) expect([at(r, 0), at(r, GREENHOUSE_COLUMNS - 1)]).toEqual(["l", "l"]);
    // All its width up to the eaves; then each row of the roof narrower than the one under it, glass in an edge.
    for (let r = 0; r <= EAVES_ROW; r++) expect(rowSpan(r)).toEqual({ from: 0, to: GREENHOUSE_COLUMNS - 1 });
    const wide = (r: number) => rowSpan(r).to - rowSpan(r).from + 1;
    for (let r = EAVES_ROW + 1; r < GREENHOUSE_ROWS; r++) {
      expect(wide(r)).toBeLessThan(wide(r - 1));
      const { from, to } = rowSpan(r);
      expect([at(r, from), at(r, to)]).toEqual(["l", "l"]);
    }
    expect(row(EAVES_ROW + 3)).toMatch(/g/);
    // The finial on the middle of the ridge, where a flag would go.
    expect(rowSpan(GREENHOUSE_ROWS - 1)).toEqual({ from: FLAG_COLUMN, to: FLAG_COLUMN });
    expect(roofRow(GREENHOUSE_ROWS, FLAG_COLUMN)).toBe(GREENHOUSE_ROWS);
  });

  it("has a shelf of potted seedlings inside, a few in flower, and a door to look out of", () => {
    for (const c of POTS) {
      expect(at(SHELF_ROW, c + 1)).toBe("s");
      expect(at(SHELF_ROW + 1, c + 1)).toBe("p");
      expect(at(SHELF_ROW + 3, c + 1)).toBe("e");
    }
    const flowers = POTS.filter((c) => at(SHELF_ROW + 5, c + 1) === "y");
    expect(flowers.length).toBeGreaterThanOrEqual(2);
    expect(flowers.length).toBeLessThan(POTS.length);
    // The door: panelled at the foot, glazed above, a handle; the glass is where a bunny looks out.
    const [door] = WINDOWS;
    expect(at(0, door.column)).toBe("D");
    expect(GREENHOUSE.join("")).toContain("n");
    for (let r = door.row; r < door.row + WINDOW_TALL; r++) expect(row(r).slice(door.column, door.column + door.wide)).toMatch(/^g+$/);
    expect(at(DOOR.top, DOOR.from)).toBe("f");
  });

  it("goes up a row at a time from the foot, nothing floating, in forty seconds", () => {
    expect(GREENHOUSE_ROWS * BUILD.rowMs).toBe(40_000);
    for (let r = 1; r < GREENHOUSE_ROWS; r++) for (let c = 0; c < GREENHOUSE_COLUMNS; c++) {
      if (at(r, c) !== ".") expect(at(r - 1, c), `row ${r} column ${c}`).not.toBe(".");
    }
    expect(roofRow(5, 30)).toBe(5);
    expect(roofRow(GREENHOUSE_ROWS, 0)).toBe(EAVES_ROW + 1);
    expect(roofRow(0, 30)).toBe(0);
  });

  it("goes nearest the window's middle where nothing's over it, and stands on the least of the petals under it", () => {
    const clear = Array<boolean>(200).fill(true);
    expect(greenhouseSpot(clear, [])).toBe(74); // (200 - 51) / 2, rounded down
    const under = clear.map((_, i) => i < 120);
    const spot = greenhouseSpot(under, [])!;
    expect(spot + GREENHOUSE_COLUMNS).toBeLessThanOrEqual(120);
    expect(greenhouseSpot(Array<boolean>(GREENHOUSE_COLUMNS - 1).fill(true), [])).toBeNull();
    expect(greenhouseSpot(clear, [{ from: 60, to: 140 }])).toBeLessThan(60 - GREENHOUSE_COLUMNS);
    const petals = Array.from({ length: 200 }, (_, i) => (i === 90 ? 2 : 6));
    expect(greenhouseBase(petals, 60)).toBe(2);
    expect(greenhouseBase(petals, 100)).toBe(6);
  });

  it("is built when it's been quiet a while and the petals are deep enough, on a five-to-ten-minute clock", () => {
    expect(BUILD.everyMs).toEqual([300_000, 600_000]);
    expect(GREENHOUSE_HOLDS).toBeLessThan(GREENHOUSE_NEEDS);
    expect(wantsBuild(0, GREENHOUSE_NEEDS, 0, BUILD.quietMs)).toBe(true);
    expect(wantsBuild(0, GREENHOUSE_NEEDS - 1, 0, BUILD.quietMs)).toBe(false);
    expect(wantsBuild(0, GREENHOUSE_NEEDS, 1, BUILD.quietMs)).toBe(false);
    expect(wantsBuild(0, GREENHOUSE_NEEDS, 0, BUILD.quietMs - 1)).toBe(false);
    expect(wantsBuild(GREENHOUSE_ROWS, 9, 0, BUILD.quietMs)).toBe(false);
  });
});
