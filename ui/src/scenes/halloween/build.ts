// The candy cottage the spooks build out of Halloween's heap of sweets while the camp's idle (its
// shape and where it goes are in utils/cottage.ts, the crew that build it in Cottage.tsx, and the
// feast that brings it down in feast.tsx). Forty seconds' work, once every five to ten minutes.
import { BUILD, COTTAGE, COTTAGE_COLUMNS, COTTAGE_HOLDS, FLAG_COLUMN, WINDOWS, WINDOW_TALL, cottageBase, cottageSpot, roofRow, wantsCottage } from "../../utils/cottage.ts";
import type { Build } from "../scene.ts";
import { CottageCrew } from "./Cottage.tsx";

export const COTTAGE_BUILD: Build = {
  shape: COTTAGE,
  cells: {
    P: "cottage-wall", h: "cottage-wall-shade", T: "cottage-wafer", W: "cottage-wafer-line", i: "cottage-icing", w: "cottage-glow",
    C: "cottage-door", c: "cottage-door-line", k: "cottage-knob", y: "cottage-corn", o: "cottage-corn-mid",
    g: "cottage-gum-green", r: "cottage-gum-red", u: "cottage-gum-plum", s: "cottage-stick",
  },
  className: "candy-cottage",
  columns: COTTAGE_COLUMNS,
  rowMs: BUILD.rowMs,
  everyMs: BUILD.everyMs,
  holds: COTTAGE_HOLDS,
  windows: WINDOWS,
  windowTall: WINDOW_TALL,
  flagColumn: FLAG_COLUMN,
  spot: cottageSpot,
  base: cottageBase,
  roofRow,
  wants: wantsCottage,
  Crew: CottageCrew,
};
