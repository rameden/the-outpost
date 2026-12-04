import { createContext } from "react";

// A reply shown in another version than the one written: its ADHD version (AdhdVersion.tsx).
// The run's card provides it; the reply's own node (Nodes.tsx) shows that text in its place.
export const Restyled = createContext<{ id: string; text: string } | null>(null);
