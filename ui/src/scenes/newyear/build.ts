// The party stage the dwarves put up in New Year's confetti while the camp's idle (the shape is in
// utils/newyearstage.ts, the crew that build it and the lit sign in Stage.tsx, and the finale that
// brings it down in finale.tsx). About a minute's work, started sooner than Winter's igloo camp is.
import { BUILD, FLAG_COLUMN, STAGE_COLUMNS, STAGE_HOLDS, THE_STAGE, WINDOWS, WINDOW_TALL, stageBase, stageRoof, stageSpot, wantsStage } from "../../utils/newyearstage.ts";
import type { Build } from "../scene.ts";
import { StageCrew } from "./Stage.tsx";

export const STAGE: Build = {
  shape: THE_STAGE.shape,
  cells: {
    X: "ny-board", l: "ny-board-lit", d: "ny-board-dark", s: "ny-scaffold", h: "ny-shade", f: "ny-frame", u: "ny-bulb", o: "ny-hole",
    R: "ny-rocket", W: "ny-rocket-w", g: "ny-glass",
  },
  className: "ny-stage",
  columns: STAGE_COLUMNS,
  rowMs: BUILD.rowMs,
  holds: STAGE_HOLDS,
  windows: WINDOWS,
  windowTall: WINDOW_TALL,
  flagColumn: FLAG_COLUMN,
  spot: stageSpot,
  base: stageBase,
  roofRow: (built, column) => stageRoof(THE_STAGE.shape, built, column),
  wants: wantsStage,
  Crew: StageCrew,
};
