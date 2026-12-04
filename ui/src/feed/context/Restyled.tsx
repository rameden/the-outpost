import { createContext } from "react";

// The run's answer when it's ADHD'ed: written with ADHD-style replies on (text null), or shown in
// the ADHD version written for it (text: that version; AdhdVersion.tsx). The run's card provides
// it; the answer's own node (Nodes.tsx) wears the badge, and shows that text in its place.
export const Restyled = createContext<{ id: string; text: string | null } | null>(null);
