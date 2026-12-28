// What the snow activities' tests share: a fake igloo camp and a fake drift around it.
import { IGLOO_COLUMNS, roofRow } from "../../utils/igloo.ts";
import { PX, type BuildAt, type Stage } from "../scene.ts";

export function iglooAt(over: Partial<BuildAt> = {}): BuildAt {
  const c: BuildAt = {
    left: 20, right: 233, foot: 6, top: 90, built: 28, rows: 28, done: true, age: 3, side: -1,
    windows: [{ x: 38, y: 6, w: 21, h: 15 }, { x: 200, y: 6, w: 15, h: 15 }, { x: 131, y: 30, w: 18, h: 15 }],
    roof: (x) => (x >= 20 && x < 233 ? 6 + c.built * 3 : 6), flag: { x: 119, y: 81 }, ...over,
  };
  return c;
}
export function stageWith(igloo: BuildAt | null): Stage {
  return {
    width: 1280, columns: 426, drift: [], caps: [], clear: Array<boolean>(426).fill(true), surface: () => 6,
    build: igloo, forts: [], rand: () => 0.5,
  };
}
// The same camp with its own roof (utils/igloo.ts), domes and all, not a flat one.
export function domedIgloo(over: Partial<BuildAt> = {}): BuildAt {
  const c: BuildAt = iglooAt({
    roof: (x) => { const col = Math.floor((x - c.left) / PX); return col >= 0 && col < IGLOO_COLUMNS ? c.foot + roofRow(c.built, col) * PX : c.foot; }, ...over,
  });
  return c;
}
