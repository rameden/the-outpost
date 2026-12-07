// The glass greenhouse the bunnies put up in Spring's petals while the camp's idle (the shape is in
// utils/greenhouse.ts, the crew that build it and who tends it once it's up in Greenhouse.tsx, and the
// bloom that brings it down in bloom.tsx). About forty seconds' work, once every five to ten minutes.
import { BUILD, FLAG_COLUMN, GREENHOUSE, GREENHOUSE_COLUMNS, GREENHOUSE_HOLDS, WINDOWS, WINDOW_TALL, greenhouseBase, greenhouseSpot, roofRow, wantsBuild } from "../../utils/greenhouse.ts";
import type { Build } from "../scene.ts";
import { GreenhouseCrew } from "./Greenhouse.tsx";

export const GREENHOUSE_BUILD: Build = {
  shape: GREENHOUSE,
  cells: {
    k: "gh-brick", m: "gh-mortar", g: "gh-glass", h: "gh-glint", D: "gh-door", n: "gh-handle", s: "gh-shelf", p: "gh-pot", r: "gh-rim",
    e: "gh-leaf", b: "gh-bloom", y: "gh-eye", f: "gh-frame", l: "gh-line",
  },
  className: "gh-house",
  columns: GREENHOUSE_COLUMNS,
  rowMs: BUILD.rowMs,
  everyMs: BUILD.everyMs,
  holds: GREENHOUSE_HOLDS,
  windows: WINDOWS,
  windowTall: WINDOW_TALL,
  flagColumn: FLAG_COLUMN,
  spot: greenhouseSpot,
  base: greenhouseBase,
  roofRow,
  wants: wantsBuild,
  Crew: GreenhouseCrew,
};
