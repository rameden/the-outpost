// What a step that's still out is doing, under its row while the row is closed: the last thing it
// said, what it has added up to so far, and the call it's on now with how long it has been on it.
// Condensed keeps a step that's out closed, and a closed row said only "working" and a clock, so a
// step that made calls for twenty minutes looked like one that had hung. These lines move as it
// works (a new call, a new word from it) and the last one counts up between them. Open the row and
// they make way for everything it did.

import { cx, took } from "../../utils/format.ts";
import type { FeedNode } from "../reducer.ts";
import { doingOf, secondsBetween, verbOf } from "./derive.ts";
import { useNow } from "./useNow.ts";

const SHOW_AFTER = 5; // seconds on one call before the line says how long: under that it's "now"

// tally: leave it out where the row above already says it (the lead's own stretch).
// said: leave it out where what the step said is shown whole above these lines (Updates.tsx).
export function NowLines({ nodes, tally = true, said = true }: { nodes: FeedNode[]; tally?: boolean; said?: boolean }) {
  const now = useNow(true);
  const doing = doingOf(nodes);
  if (!doing || (!said && !doing.tool)) return null;
  const { sum, count, tool } = doing;
  const note = said ? doing.note : undefined;
  const on = secondsBetween(tool?.time, now);
  return (
    <div className="lg-body lg-doing">
      <div className="lg-acts">
        {note && (
          <div className="lg-act" title={note}>
            <span className="lg-verb">said</span>
            <span className="lg-act-what">{note}</span>
          </div>
        )}
        {tally && count > 1 && (
          <div className="lg-act">
            <span className="lg-verb">so far</span>
            <span className="lg-act-what">{sum}</span>
            <span className="lg-tail">{count} actions</span>
          </div>
        )}
        {tool && (
          <div className={cx("lg-act", "now")} title={`${tool.tool} ${tool.input}`.trim()}>
            <span className="lg-verb">{verbOf(tool.tool)}</span>
            <span className="lg-act-what">{verbOf(tool.tool) === "tool" ? `${tool.tool} ${tool.input}`.trim() : tool.input}</span>
            <span className="lg-tail">{on !== undefined && on >= SHOW_AFTER ? took(on) : "now"}</span>
          </div>
        )}
      </div>
    </div>
  );
}
