import { createContext } from "react";

// Whether what's being drawn is inside an open step's row (LogRow.tsx). There, a stretch of tool
// calls is the step's own action lines; at the top of a run it is a row of its own (OwnRow.tsx).
export const InStep = createContext(false);
