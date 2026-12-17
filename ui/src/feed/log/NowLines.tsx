// What a step that's still out is doing, on one line under its row while the row is closed (the
// catalog's QuestRow `doing` line, drawn here so it can fold away when the step ends): the last
// thing it said and the call it's on now, with how long it has been on it. Condensed keeps a
// step that's out closed, and a closed row said only "working" and a clock, so a step that made
// calls for twenty minutes looked like one that had hung. The line moves as the step works (a new
// call, a new word from it) and counts up between them. It is one line however long the step
// runs and however much it says, so several steps out at once stay a short list: what a step has
// said is counted at the line's end, and that count opens every update, whole (Updates.tsx). Open
// the row and the line makes way for everything the step did.

import { useState, type ReactNode } from "react";
import { LinkButton } from "../../parts/parts.tsx";
import { plural, took } from "../../utils/format.ts";
import type { FeedNode } from "../reducer.ts";
import { Updates, updatesOf } from "./Updates.tsx";
import { doingOf, secondsBetween, verbOf } from "./derive.ts";
import { useNow } from "./useNow.ts";

const SHOW_AFTER = 5; // seconds on one call before the line says how long: under that it's "now"

// view: how a message is drawn, where the step's updates can be opened from the line (a quest's row).
export function NowLines({ nodes, view }: { nodes: FeedNode[]; view?: (node: FeedNode) => ReactNode }) {
  const now = useNow(true);
  const [all, setAll] = useState(false);
  const doing = doingOf(nodes);
  if (!doing) return null;
  const { note, sum, count, tool } = doing;
  const on = secondsBetween(tool?.time, now);
  const said = view ? updatesOf(nodes).length : 0;
  const what = tool && `${verbOf(tool.tool) === "tool" ? tool.tool : verbOf(tool.tool)} ${tool.input}`.trim();
  // The catalog's line under a working row: what it last said and the call it's on, in one line
  // that starts under the row's what. Then how long it has been on that call, and the count of
  // what it has said, which opens them.
  return (
    <>
      <div className="lg-doing" title={[note, tool && `${tool.tool} ${tool.input}`.trim(), count > 1 && `${count} actions so far: ${sum}`].filter(Boolean).join("\n")}>
        <span className="lg-doing-said">{note}{note && what ? " · " : ""}{what}</span>
        {tool && <span className="lg-tail">{on !== undefined && on >= SHOW_AFTER ? took(on) : "now"}</span>}
        {said > 0 && (
          <LinkButton icon={false} className="lg-line-more" aria-expanded={all} title={all ? "Hide what this step has said" : "Show everything this step has said"} onClick={() => setAll(!all)}>
            {said} {plural(said, "update")}
          </LinkButton>
        )}
      </div>
      {all && view && <Updates nodes={nodes} view={view} />}
    </>
  );
}
