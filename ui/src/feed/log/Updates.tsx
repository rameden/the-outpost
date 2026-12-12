// What a step has said, under its row while it works and the row is closed: its updates as the messages they
// are, whole and in the order they were said, with none of the calls between them. A closed row used
// to keep them folded away with the calls (a step that was out gave one clipped line of the last),
// so what the crew told you was the thing you had to open a row to read. Every one is in sight while
// the step works; Detailed has every row open, where they sit among the calls as they were said.
// A step that's back is its one row again: they fold away with what it was doing (Fold.tsx).

import type { ReactNode } from "react";
import type { FeedNode } from "../reducer.ts";

type Msg = Extract<FeedNode, { kind: "msg" }>;
export const updatesOf = (nodes: FeedNode[]): Msg[] => nodes.filter((n): n is Msg => n.kind === "msg" && !!n.text.trim());

export function Updates({ nodes, view }: { nodes: FeedNode[]; view: (node: FeedNode) => ReactNode }) {
  const said = updatesOf(nodes);
  if (!said.length) return null;
  return <div className="lg-body lg-said">{said.map((n) => <div key={n.id}>{view(n)}</div>)}</div>;
}
