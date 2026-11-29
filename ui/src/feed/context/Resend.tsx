import { createContext } from "react";

// The conversation's runs, oldest first, and the project it's in (for one whose first message is
// changed: there's nothing before it to fork, so it starts afresh in the same project).
export type ResendFrom = { runs: string[]; project?: string; busy: boolean };
export const Resend = createContext<ResendFrom | null>(null);
