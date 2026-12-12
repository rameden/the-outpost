// What a step has said, under its row while it works and the row is closed: its updates as the messages they
// are, whole, with none of the calls between them. A closed row used to keep them folded away with
// the calls (a step that was out gave one clipped line of the last), so what the crew told you was
// the thing you had to open a row to read. The newest is in sight, and a line above it opens the
// ones before; Detailed has every row open, where they sit among the calls as they were said.
// A step that's back is its one row again: they fold away with what it was doing (Fold.tsx).

import { useState, type ReactNode } from "react";
import { plural } from "../../utils/format.ts";
import type { FeedNode } from "../reducer.ts";

type Msg = Extract<FeedNode, { kind: "msg" }>;
export const updatesOf = (nodes: FeedNode[]): Msg[] => nodes.filter((n): n is Msg => n.kind === "msg" && !!n.text.trim());

export function Updates({ nodes, view }: { nodes: FeedNode[]; view: (node: FeedNode) => ReactNode }) {
  const [all, setAll] = useState(false);
  const said = updatesOf(nodes);
  if (!said.length) return null;
  const hidden = all ? 0 : said.length - 1;
  return (
    <div className="lg-body lg-said">
      {hidden > 0 && (
        <div className="lg-acts">
          <button type="button" className="lg-act lg-more" aria-expanded={false} onClick={() => setAll(true)}>
            <span className="lg-verb" aria-hidden="true">…</span>
            <span className="lg-act-what">{hidden} earlier {plural(hidden, "update")}</span>
          </button>
        </div>
      )}
      {said.slice(hidden).map((n) => <div key={n.id}>{view(n)}</div>)}
    </div>
  );
}
