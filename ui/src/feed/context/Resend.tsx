import { createContext } from "react";
import type { PageRun } from "../past.ts";

// The conversation's runs on the page, oldest first, and the project it's in (for one whose first
// message is changed: there's nothing before it to fork, so it starts afresh in the same project).
// Each run says which run comes before it in the conversation, which isn't always the one above it
// on the page: a long conversation's older runs aren't here (past.ts, where PageRun is told).
export type ResendFrom = { runs: readonly PageRun[]; project?: string; busy: boolean };
export const Resend = createContext<ResendFrom | null>(null);
