// A quest as one row of the log: when it set out, who went, what for, how it stands and how long
// it took. The row opens to everything the quest did. Condensed, every row starts closed, a quest
// that's out as much as one that's back; Detailed opens them all; either way a click on the row is
// yours to override. A quest waiting on your answer is open whichever it is, so the approval is
// never folded out of sight. A row that's closed while its quest works keeps under it what the quest
// has said (Updates.tsx) and what it's doing right now (NowLines.tsx): only its calls are folded
// away. When the quest ends they fold away too (Fold.tsx), and the row is one line again.

import { useContext, useState, type ReactNode } from "react";
import { cap, w } from "../../utils/words.ts";
import { clock, cx, spaced } from "../../utils/format.ts";
import { Detail } from "../context/Detail.tsx";
import type { FeedDetail } from "../condense.ts";
import type { FeedNode, QuestNode } from "../reducer.ts";
import { Fold } from "./Fold.tsx";
import { InStep } from "./InStep.tsx";
import { NowLines } from "./NowLines.tsx";
import { Row } from "./Row.tsx";
import { Updates } from "./Updates.tsx";
import { questState, secondsBetween, type RowState } from "./derive.ts";
import { useNow } from "./useNow.ts";

const SAYS: Partial<Record<RowState, string>> = { working: "working", waiting: "waiting", stopped: "cut short" };

// trees: where it works, as the feed's own chips. procs: its background processes, which stay in
// sight under the row whether it's open or not (they have their own Stop). view: how a message is drawn,
// for the updates a closed row keeps in sight.
export function LogRow({ quest, trees, procs, view, children }: { quest: QuestNode; trees?: ReactNode; procs?: ReactNode; view?: (node: FeedNode) => ReactNode; children: ReactNode }) {
  const detail = useContext(Detail);
  const state = questState(quest);
  const out = state === "working" || state === "waiting";
  // What you chose for this row, for as long as Condensed or Detailed stays as it was when you chose.
  const [mine, setMine] = useState<{ under: FeedDetail; open: boolean } | null>(null);
  const open = state === "waiting" || (mine?.under === detail ? mine.open : detail === "detailed");
  const now = useNow(out);
  return (
    <div className={cx("lg-step", open && "open")} id={`quest-${quest.id}`}>
      <Row
        state={state}
        time={quest.started ? clock(quest.started) : undefined}
        who={quest.who}
        what={<>
          {quest.brief ?? cap(w("quest"))}
          {quest.step && <span className="quest-step" title={`Step ${quest.step} of the plan`}>Step {quest.step}</span>}
          {quest.helper && <span className="quest-step" title={`Sent by another ${w("quest")} as its helper`}>Helper</span>}
          {trees}
        </>}
        says={quest.status && quest.status !== "done" ? spaced(quest.status) : SAYS[state]}
        seconds={secondsBetween(quest.started, quest.ended ?? (out ? now : undefined))}
        open={open}
        onToggle={() => setMine({ under: detail, open: !open })}
        title={open ? "Hide what this step did" : "Show what this step did"}
      />
      {!open && (
        <Fold shown={state === "working"}>
          {view && <Updates nodes={quest.nodes} view={view} />}
          <NowLines nodes={quest.nodes} said={!view} />
        </Fold>
      )}
      {procs}
      {open && <div className="lg-body"><InStep.Provider value={true}>{children}</InStep.Provider></div>}
    </div>
  );
}
