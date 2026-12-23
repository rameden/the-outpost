// A quest as one row of the log: when it set out, who went, what for, how it stands and how long
// it took. The row opens to everything the quest did. Every row starts closed, a quest that's out
// as much as one that's back, and opens when you click it. A quest waiting on your answer is open whatever you chose, so the
// approval is never folded out of sight. A row that's closed while its quest works has one line under it: what
// the quest last said and the call it's on now, with a count that opens everything it has said
// (NowLines.tsx). When the quest ends the line folds away (Fold.tsx), and the row is one line again.

import { useContext, useState, type ReactNode } from "react";
import { cap, w } from "../../utils/words.ts";
import { clock, spaced } from "../../utils/format.ts";
import { QuestTag } from "../../parts/parts.tsx";
import { PlanSteps } from "../context/PlanSteps.tsx";
import type { FeedNode, QuestNode } from "../reducer.ts";
import { Fold } from "./Fold.tsx";
import { stepItems } from "./Log.tsx";
import { RunOf } from "../context/RunOf.tsx";
import { NowLines } from "./NowLines.tsx";
import { RetryStep } from "./RetryStep.tsx";
import { Row } from "./Row.tsx";
import { questState, secondsBetween, type RowState } from "./derive.ts";
import { useNow } from "./useNow.ts";

const SAYS: Partial<Record<RowState, string>> = { working: "working", waiting: "waiting", stopped: "cut short" };

// trees: where it works, as the feed's own chips. procs: its background processes, which are part
// of what the step did: only an open row shows them (the row says how many are going and how many
// are over). view: how what the step did is drawn (NodeView): the open row's items, and the
// updates a closed row's line opens.
export function LogRow({ quest, trees, procs, view }: { quest: QuestNode; trees?: ReactNode; procs?: ReactNode; view: (node: FeedNode) => ReactNode }) {
  const run = useContext(RunOf);
  const state = questState(quest);
  const out = state === "working" || state === "waiting";
  const [mine, setMine] = useState(false); // whether you opened it
  const open = state === "waiting" || mine;
  const now = useNow(out);
  // Sent on a step of the plan: the row is that step, numbered and in the plan's words. What the
  // quest was sent with (its brief, written for the crew) and when it left are inside the open row.
  const step = useContext(PlanSteps)?.steps.find((x) => x.n === quest.step);
  // Inside the step, nothing is a step of the plan: a quest it sends is a row of its own, by the time it set out.
  return (
    <PlanSteps.Provider value={null}><Row
      id={`quest-${quest.id}`}
      state={state}
      time={step ? String(step.n) : quest.started ? clock(quest.started) : undefined}
      who={quest.who}
      what={step?.text ?? quest.brief ?? cap(w("quest"))}
      tags={<>
        {quest.step && !step && <QuestTag title={`Step ${quest.step} of the plan`}>Step {quest.step}</QuestTag>}
        {quest.helper && <QuestTag title={`Sent by another ${w("quest")} as its helper`}>Helper</QuestTag>}
        {quest.unfinished && <QuestTag title={`It came back, and this isn't finished: ${quest.unfinished}`}>Not finished</QuestTag>}
        {trees}
      </>}
      says={quest.status && quest.status !== "done" ? spaced(quest.status) : quest.unfinished ? "not finished" : SAYS[state]}
      seconds={secondsBetween(quest.started, quest.ended ?? (out ? now : undefined))}
      open={open}
      onToggle={() => setMine(!open)}
      title={open ? "Hide what this step did" : "Show what this step did"}
      aside={(state === "failed" || state === "stopped") && quest.step ? <RetryStep quest={quest} /> : undefined}
      procs={procs || undefined}
      brief={step && quest.brief ? <span title={`What this ${w("quest")} was sent with`}>{quest.started ? `${clock(quest.started)} · ` : ""}{quest.brief}</span> : undefined}
      under={!open && (
        <Fold shown={state === "working"}>
          <NowLines nodes={quest.nodes} view={view} />
        </Fold>
      )}>
      {open && stepItems(quest.nodes, quest.status === null, view, run)}
    </Row></PlanSteps.Provider>
  );
}
