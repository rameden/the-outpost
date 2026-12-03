// What the snow activities' tests share: a fake castle and a fake drift around it.
import type { BuildAt, Stage } from "../scene.ts";

export function castleAt(over: Partial<BuildAt> = {}): BuildAt {
  const c: BuildAt = {
    left: 20, right: 140, foot: 6, top: 150, built: 48, rows: 48, done: true, age: 3, side: -1,
    windows: [{ x: 40, y: 30, w: 15, h: 15 }, { x: 100, y: 30, w: 15, h: 15 }, { x: 60, y: 90, w: 15, h: 15 }],
    roof: (x) => (x >= 20 && x < 140 ? 6 + c.built * 3 : 6), flag: { x: 80, y: 150 }, ...over,
  };
  return c;
}
export function stageWith(castle: BuildAt | null): Stage {
  return {
    width: 1280, columns: 426, drift: [], caps: [], clear: Array<boolean>(426).fill(true), surface: () => 6,
    build: castle, forts: [], rand: () => 0.5,
  };
}
