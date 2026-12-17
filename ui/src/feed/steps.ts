// How a plan's step is said and marked, wherever it's shown: the plan card's list (PlanList.tsx), its
// trail (trail/Ground.tsx) and the trail map (trail/Trail.tsx).
import type { StepState } from "./reducer.ts";

// A step's Pill (the catalog's): lit while it is out, green when done, plain before it starts, red when it went wrong.
export const stepTone = (state: StepState): "plain" | "live" | "done" | "bad" => (state === "out" ? "live" : state === "done" ? "done" : state === "todo" ? "plain" : "bad");
export const STEP_SAYS: Record<StepState, string> = { todo: "Not started", out: "Out", done: "Done", failed: "Didn't finish", stopped: "Cut short" };
export const STEP_MARK: Record<StepState, string> = { todo: "○", out: "●", done: "✓", failed: "!", stopped: "–" };
