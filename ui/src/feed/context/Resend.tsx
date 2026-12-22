import { createContext } from "react";

// The conversation's runs, oldest first, and the project it's in (for one whose first message is
// changed: there's nothing before it to fork, so it starts afresh in the same project).
// runs: the ones on the page. A long conversation's older runs aren't (past.ts), so for a run
// whose predecessor isn't here, gaps has the run before it and how many lie between.
export type ResendFrom = { runs: string[]; project?: string; busy: boolean; gaps?: ReadonlyMap<string, { run: string; skipped: number }> };
export const Resend = createContext<ResendFrom | null>(null);
