import { createContext } from "react";
import type { PlanNode } from "../reducer.ts";

// The approved plan whose steps the rows around here carry out (log/Log.tsx): a quest sent on one
// of its steps is titled and numbered as that step (log/LogRow.tsx). Null where there is none,
// and inside a step, whose own helpers are not the plan's steps.
export const PlanSteps = createContext<PlanNode | null>(null);
