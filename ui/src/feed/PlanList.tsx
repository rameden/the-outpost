// The plan you approved, while the run goes, drawn by the catalog's PlanList. As a list it is the log itself: the plan folds into
// the line over the log's rows ("1 of 3 done"), where each quest is a row
// and the steps nobody has been sent on yet are rows at the foot (log/Log.tsx). As a trail, the
// steps are waypoints with a line from each to the steps that wait for it (trail/Ground.tsx),
// drawn here in a card, with the rows under it. List or trail is yours to pick, and is remembered. "Full screen" opens the
// trail map over the page, on this plan (trail/Trail.tsx): the other plans, the whole map and the
// replay are there.

import { useContext, useMemo, useState, type ReactNode } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { crewId, crewNow } from "../utils/format.ts";
import { w } from "../utils/words.ts";
import { ItemBoundary } from "../components/ErrorBoundary.tsx";
import { PlanList as PlanListPart } from "../parts/parts.tsx";
import { RunOf } from "./context/RunOf.tsx";
import { stepState, type PlanNode } from "./reducer.ts";
import { Loose, looseOf, TrailGround } from "../trail/Ground.tsx";

type PlanView = "list" | "trail";
const PLAN_VIEW = "camp-plan-view";
const goToQuest = (id: string) => document.getElementById(`quest-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
// Any name one of the seven has had, in any pack (so a trail drawn after a switch keeps its colours), or someone you added.
const crewIdOf = (who: string) => crewId(who) ?? crewNow().find((c) => c.name === who)?.id;
const openQuest = (_expId: string, node: string) => goToQuest(node);
// children: the plan's rows (log/Log.tsx). whoWidth: how wide their who column is.
export function PlanList({ plan, whoWidth, children }: { plan: PlanNode; whoWidth?: string; children?: ReactNode }) {
  const run = useContext(RunOf);
  const [view, setView] = useState<PlanView>(() => (storeGet(PLAN_VIEW) === "trail" ? "trail" : "list"));
  const show = (v: PlanView) => { setView(v); storeSet(PLAN_VIEW, v); };
  // Where the run stands, before any row is read: the part counts the steps done, out and still to come, and draws the same as a bar.
  const states = plan.steps.map((s) => stepState(s, plan.ended));
  // Quests sent without a step are listed under the trail of the run's newest plan (an earlier one didn't know of them).
  const loose = useMemo(() => (run && view === "trail" && run.nodes.findLast((n) => n.kind === "plan")?.id === plan.id ? looseOf(run.nodes, plan) : []), [run, view, plan]);
  const trail = view === "trail";
  return (
    <PlanListPart states={states} view={view} onView={show} onFull={() => say({ do: "command", name: "trail", arg: run?.expId })}
      cap={w("Log")} label={children != null ? w("Log") : undefined} whoWidth={whoWidth}
      // A trail that can't be drawn leaves a line saying so, and the rows under it stay.
      trail={trail && <ItemBoundary><TrailGround plan={plan} expId={run?.expId ?? ""} crewId={crewIdOf} onOpen={openQuest} label="The plan's steps, as a trail" inBox /></ItemBoundary>}
      under={trail && <Loose at={{ expId: run?.expId ?? "", plan, loose }} crewId={crewIdOf} onOpen={openQuest} />}>
      {children}
    </PlanListPart>
  );
}
