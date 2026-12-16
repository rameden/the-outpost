// A stretch of tool calls at the top of a run, made by whoever leads it and not by a quest: one
// row of the log that says what it added up to ("Read 9 files, ran 3 commands") and opens to its
// action lines. It starts closed, under Condensed and Detailed alike, and says "working" while it's
// the newest thing in a run that's going. Closed and working, the call it's on now is under it (NowLines.tsx), and folds away when the stretch is over (Fold.tsx). There's no end time for a stretch, so the row has no duration.

import { useContext, useState, type ReactNode } from "react";
import { clock, cx } from "../../utils/format.ts";
import { Detail } from "../context/Detail.tsx";
import { summarize, type FeedDetail, type StepsNode } from "../condense.ts";
import type { FeedNode } from "../reducer.ts";
import { ActionLines } from "./ActionLines.tsx";
import { Fold } from "./Fold.tsx";
import { NowLines } from "./NowLines.tsx";
import { Row } from "./Row.tsx";

// Who a stretch is by, and when it began: from its first line that says. Picking the model counts,
// so a stretch that has only done that yet shows its time rather than a blank cell.
export const whoOf = (steps: StepsNode): string | undefined => steps.nodes.find((n): n is FeedNode & { who: string } => "who" in n)?.who;
const startOf = (steps: StepsNode) => steps.nodes.find((n): n is FeedNode & { kind: "tool" | "route" } => (n.kind === "tool" || n.kind === "route") && !!n.time)?.time;

// children: what stays under the row whether it's open or not (the browsing row, when the stretch is on a page).
// lead: under a plan, everything the lead did and noted while the plan ran, as the one row (Log.tsx):
// it says the newest note, counts the rest, and has no time of its own.
export function OwnRow({ steps, now, lead, view, children }: { steps: StepsNode; now?: boolean; lead?: boolean; view: (node: FeedNode) => ReactNode; children?: ReactNode }) {
  const detail = useContext(Detail);
  const [mine, setMine] = useState<{ under: FeedDetail; open: boolean } | null>(null);
  const open = mine?.under === detail && mine.open;
  const notes = steps.nodes.filter((n) => n.kind === "notice");
  const acts = steps.nodes.filter((n) => n.kind !== "notice");
  const sum = summarize(acts);
  const began = startOf(steps);
  const note = notes.at(-1);
  const did = acts.length > 0 ? sum.text : "";
  return (
    <div className={cx("lg-step", open && "open")}>
      <Row
        state={now ? "working" : "past"}
        time={!lead && began ? clock(began) : undefined}
        who={whoOf(steps)}
        what={<>
          {note?.kind === "notice" ? note.kept ?? note.text : did}
          {note && did && <span className="steps-tag">{did.toLowerCase()}</span>}
          {notes.length > 1 && <span className="steps-tag">{notes.length} notes</span>}
          {sum.allowed > 0 && <span className="steps-tag">{sum.allowed} approved</span>}
          {sum.declined > 0 && <span className="steps-tag bad">{sum.declined} declined</span>}
          {sum.unanswered > 0 && <span className="steps-tag">{sum.unanswered} not answered</span>}
        </>}
        says={now ? "working" : undefined}
        open={open}
        onToggle={() => setMine({ under: detail, open: !open })}
        title={open ? "Hide these steps" : "Show every step"}
      />
      {!open && <Fold shown={!!now}><NowLines nodes={acts} /></Fold>}
      {open && <div className="lg-body"><ActionLines nodes={steps.nodes} now={now} view={view} /></div>}
      {children && <div className="lg-body">{children}</div>}
    </div>
  );
}
