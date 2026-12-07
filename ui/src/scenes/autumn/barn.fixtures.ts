// What the barn's tests share: a fake harvest barn standing in the leaves, and the leaves around it.
import type { BuildAt, Stage } from "../scene.ts";

export function barnAt(over: Partial<BuildAt> = {}): BuildAt {
  const b: BuildAt = {
    left: 400, right: 547, foot: 0, top: 99, built: 33, rows: 33, done: true, age: 3, side: -1,
    windows: [{ x: 448, y: 0, w: 51, h: 15 }, { x: 460, y: 60, w: 27, h: 15 }],
    roof: (x) => (x >= 400 && x < 547 ? b.built * 3 : 6), flag: { x: 472, y: 99 }, ...over,
  };
  return b;
}
export function stageWith(barn: BuildAt | null): Stage {
  return {
    width: 1280, columns: 426, drift: [], caps: [], clear: Array<boolean>(426).fill(true), surface: () => 6,
    build: barn, forts: [], rand: () => 0.5,
  };
}
