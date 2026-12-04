import { createContext } from "react";

// The run's answer when it's restyled or ADHD'ed: written with ADHD-style replies on (text null),
// or shown in another version written for it (text: that version; AdhdVersion.tsx), the ADHD one
// or, for an answer written ADHD-style, the regular one. The run's card provides it; the answer's
// own node (Nodes.tsx) shows that text in its place, and wears the badge while `adhd` says so.
export const Restyled = createContext<{ id: string; text: string | null; adhd: boolean } | null>(null);
