// A quest as one row of the log: when it set out, who went, what for, how it stands and how long
// it took. The row opens to everything the quest did. Every row starts closed, a quest that's out
// as much as one that's back, under Condensed and Detailed alike: Detailed is what an open row
// shows (every call, none folded), not which rows are open. A click on the row opens it. A quest
// waiting on your answer is open whatever you chose, so the approval is never folded out of sight. A row that's closed while its quest works has one line under it: what
// the quest last said and the call it's on now, with a count that opens everything it has said
// (NowLines.tsx). When the quest ends the line folds away (Fold.tsx), and the row is one line again.

import { useContext, useState, type ReactNode } from "react";
import { cap, w } from "../../utils/words.ts";
import { clock, cx, spaced } from "../../utils/format.ts";
import { Detail } from "../context/Detail.tsx";
import { PlanSteps } from "../context/PlanSteps.tsx";
import type { FeedDetail } from "../condense.ts";
import type { FeedNode, QuestNode } from "../reducer.ts";
import { Fold } from "./Fold.tsx";
import { InStep } from "./InStep.tsx";
import { NowLines } from "./NowLines.tsx";
import { RetryStep } from "./RetryStep.tsx";
import { Row } from "./Row.tsx";
import { questState, secondsBetween, type RowState } from "./derive.ts";
import { useNow } from "./useNow.ts";

const SAYS: Partial<Record<RowState, string>> = { working: "working", waiting: "waiting", stopped: "cut short" };

// trees: where it works, as the feed's own chips. procs: its background processes, which are part
// of what the step did: only an open row shows them (the row says how many are going and how many
// are over). view: how a message is drawn, for the updates a closed row's line opens.
export function LogRow({ quest, trees, procs, view, children }: { quest: QuestNode; trees?: ReactNode; procs?: ReactNode; view?: (node: FeedNode) => ReactNode; children: ReactNode }) {
  const detail = useContext(Detail);
  const state = questState(quest);
  const out = state === "working" || state === "waiting";
  // What you chose for this row, for as long as Condensed or Detailed stays as it was when you chose.
  const [mine, setMine] = useState<{ under: FeedDetail; open: boolean } | null>(null);
  const open = state === "waiting" || (mine?.under === detail && mine.open);
  const now = useNow(out);
  // Sent on a step of the plan: the row is that step, numbered and in the plan's words. What the
  // quest was sent with (its brief, written for the crew) and when it left are inside the open row.
  const step = useContext(PlanSteps)?.steps.find((x) => x.n === quest.step);
  return (
    <div className={cx("lg-step", open && "open")} id={`quest-${quest.id}`}>
      <Row
        state={state}
        time={step ? String(step.n) : quest.started ? clock(quest.started) : undefined}
        who={quest.who}
        what={<>
          {step?.text ?? quest.brief ?? cap(w("quest"))}
          {quest.step && !step && <span className="quest-step" title={`Step ${quest.step} of the plan`}>Step {quest.step}</span>}
          {quest.helper && <span className="quest-step" title={`Sent by another ${w("quest")} as its helper`}>Helper</span>}
          {trees}
        </>}
        says={quest.status && quest.status !== "done" ? spaced(quest.status) : SAYS[state]}
        seconds={secondsBetween(quest.started, quest.ended ?? (out ? now : undefined))}
        open={open}
        onToggle={() => setMine({ under: detail, open: !open })}
        title={open ? "Hide what this step did" : "Show what this step did"}
        aside={(state === "failed" || state === "stopped") && quest.step ? <RetryStep quest={quest} /> : undefined}
      />
      {!open && (
        <Fold shown={state === "working"}>
          <NowLines nodes={quest.nodes} view={view} />
        </Fold>
      )}
      {open && procs}
      {open && (
        <div className="lg-body">
          {step && quest.brief && <p className="lg-brief" title={`What this ${w("quest")} was sent with`}>{quest.started ? `${clock(quest.started)} · ` : ""}{quest.brief}</p>}
          <PlanSteps.Provider value={null}><InStep.Provider value={true}>{children}</InStep.Provider></PlanSteps.Provider>
        </div>
      )}
    </div>
  );
}
