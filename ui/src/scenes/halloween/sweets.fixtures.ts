// What the Halloween activities' tests share: a fake candy cottage and a fake heap of sweets around it.
import { COTTAGE_COLUMNS, COTTAGE_ROWS, roofRow } from "../../utils/cottage.ts";
import type { BuildAt, Stage } from "../scene.ts";

export function cottageAt(over: Partial<BuildAt> = {}): BuildAt {
  const c: BuildAt = {
    left: 20, right: 20 + COTTAGE_COLUMNS * 3, foot: 6, top: 6 + COTTAGE_ROWS * 3, built: COTTAGE_ROWS, rows: COTTAGE_ROWS, done: true, age: 3, side: -1,
    windows: [{ x: 65, y: 6, w: 24, h: 21 }, { x: 125, y: 24, w: 24, h: 21 }],
    roof: (x) => { const col = Math.floor((x - c.left) / 3); return col >= 0 && col < COTTAGE_COLUMNS ? c.foot + roofRow(c.built, col) * 3 : 6; },
    flag: { x: 155, y: 6 + COTTAGE_ROWS * 3 }, ...over,
  };
  return c;
}
export function stageWith(cottage: BuildAt | null): Stage {
  return {
    width: 1280, columns: 426, drift: [], caps: [], clear: Array<boolean>(426).fill(true), surface: () => 6,
    build: cottage, forts: [], rand: () => 0.5,
  };
}
