import { createContext } from "react";
import type { ExpNode } from "../reducer.ts";

// The run a plan card is in: what "Full screen" opens the map on, and where the quests that are on
// none of the plan's steps are found.
export const RunOf = createContext<ExpNode | null>(null);
