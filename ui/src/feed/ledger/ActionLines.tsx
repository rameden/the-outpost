// What a step did, one mono line per tool call: the verb (what sort of call it was), what it was
// called on, and when. The newest line of a step that's still going is marked "now". Condensed
// keeps a long stretch to its last few lines, with a line that opens the rest; Detailed shows
// every one. Anything in the stretch that isn't a tool call (the model being picked, a command
// you answered) is drawn as the feed draws it today, in its place among the lines.

import { useContext, useState, type ReactNode } from "react";
import { clock, cx, plural } from "../../utils/format.ts";
import { Detail } from "../context/Detail.tsx";
import type { FeedNode, ToolNode } from "../reducer.ts";
import { verbOf } from "./log.ts";

export const KEPT = 5; // how many lines Condensed leaves in sight

function ActionLine({ tool, now }: { tool: ToolNode; now: boolean }) {
  const verb = verbOf(tool.tool);
  // A call the camp has no word for says which tool it was.
  const what = verb === "tool" ? `${tool.tool} ${tool.input}`.trim() : tool.input;
  return (
    <div className={cx("lg-act", now && "now")} title={`${tool.tool} ${tool.input}`.trim()}>
      <span className="lg-verb">{verb}</span>
      <span className="lg-act-what">{what}</span>
      <span className="lg-tail">{now ? "now" : tool.time ? clock(tool.time) : ""}</span>
    </div>
  );
}

// now: the step is still going, and this stretch is the newest thing in it.
export function ActionLines({ nodes, now, view }: { nodes: FeedNode[]; now?: boolean; view: (node: FeedNode) => ReactNode }) {
  const detail = useContext(Detail);
  const [all, setAll] = useState(false);
  const hidden = detail === "detailed" || all ? 0 : Math.max(0, nodes.length - KEPT);
  const last = nodes.at(-1);
  return (
    <div className="lg-acts">
      {hidden > 0 && (
        <button type="button" className="lg-act lg-more" aria-expanded={false} onClick={() => setAll(true)}>
          <span className="lg-verb" aria-hidden="true">…</span>
          <span className="lg-act-what">{hidden} earlier {plural(hidden, "action")}</span>
        </button>
      )}
      {nodes.slice(hidden).map((n) => (n.kind === "tool"
        ? <ActionLine key={n.id} tool={n} now={!!now && n === last} />
        : <div key={n.id} className="lg-act-other">{view(n)}</div>))}
    </div>
  );
}
