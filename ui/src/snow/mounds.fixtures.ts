// A small drift to try the snow activities on (sledding.test.tsx, angels.test.tsx, sculpture.test.tsx).
import { vi } from "vitest";
import { PX, type Doing, type Stage } from "./activity.ts";

export const RAIL = 12; // the rail the snow lies on

// A stage 600 px wide whose columns are as deep as `depth` says (by column), with nothing over any of
// them unless `blocked` names some.
export function stageOf(depth: (column: number) => number, blocked: (column: number) => boolean = () => false): Stage {
  const columns = 200;
  const drift = Array.from({ length: columns }, (_, c) => depth(c));
  const surface = (x: number) => RAIL + (drift[Math.min(columns - 1, Math.max(0, Math.floor(x / PX)))] ?? 0) * PX;
  return { width: columns * PX, columns, drift, caps: drift, clear: drift.map((_, c) => !blocked(c)), surface, castle: null, forts: [], rand: () => 0.3 };
}

// A round mound peaking at column 60 (10 deep) on snow 3 deep.
export const mound = (c: number) => Math.max(3, 10 - (c - 60) ** 2 / 40);
export const flat = (n: number) => () => n;

export const doingOf = () => ({ dig: vi.fn<Doing["dig"]>(), pile: vi.fn<Doing["pile"]>(), castle: vi.fn<Doing["castle"]>(), done: vi.fn<Doing["done"]>() });
