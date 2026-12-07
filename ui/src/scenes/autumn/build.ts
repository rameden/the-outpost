// The harvest barn the critters put up in Autumn's leaves while the camp's idle (the shape is in
// utils/barn.ts, the crew that build it and the life about it in Barn.tsx, and the barn dance that
// brings it down in barndance.tsx). It comes round once every five to ten minutes.
import { BARN, BARN_COLUMNS, BARN_HOLDS, BUILD, FLAG_COLUMN, WINDOWS, WINDOW_TALL, barnBase, barnSpot, roofRow, wantsBarn } from "../../utils/barn.ts";
import type { Build } from "../scene.ts";
import { BARN_CELLS, BarnCrew } from "./Barn.tsx";

export const HARVEST_BARN: Build = {
  shape: BARN,
  cells: BARN_CELLS,
  className: "autumn-barn",
  columns: BARN_COLUMNS,
  rowMs: BUILD.rowMs,
  everyMs: BUILD.everyMs,
  holds: BARN_HOLDS,
  windows: WINDOWS,
  windowTall: WINDOW_TALL,
  flagColumn: FLAG_COLUMN,
  spot: barnSpot,
  base: barnBase,
  roofRow,
  wants: wantsBarn,
  Crew: BarnCrew,
};
