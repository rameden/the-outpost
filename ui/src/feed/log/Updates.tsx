// What a step has said while it works, opened from the line under its closed row (NowLines.tsx):
// its updates as the messages they are, whole and in the order they were said, with none of the
// calls between them. They are shut until you ask: stacked under every working row they made a
// long run's log as tall as an open one. Open the row itself and they sit among the calls as they
// were said. A step that's back is its one row again: they fold away with the line (Fold.tsx).

import type { ReactNode } from "react";
import type { FeedNode } from "../reducer.ts";

type Msg = Extract<FeedNode, { kind: "msg" }>;
export const updatesOf = (nodes: FeedNode[]): Msg[] => nodes.filter((n): n is Msg => n.kind === "msg" && !!n.text.trim());

export function Updates({ nodes, view }: { nodes: FeedNode[]; view: (node: FeedNode) => ReactNode }) {
  const said = updatesOf(nodes);
  if (!said.length) return null;
  return <div className="lg-body lg-said">{said.map((n) => <div key={n.id}>{view(n)}</div>)}</div>;
}
