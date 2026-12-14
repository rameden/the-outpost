// The plan you approved, while the run goes. As a list it is the log itself: the plan folds into
// the line over the log's rows ("plan · 1 of 3 done", log/LogHead.tsx), where each quest is a row
// and the steps nobody has been sent on yet are rows at the foot (log/Log.tsx). As a trail, the
// steps are waypoints with a line from each to the steps that wait for it (trail/Ground.tsx),
// drawn here in a card. List or trail is yours to pick, and is remembered. "Full screen" opens the
// trail map over the page, on this plan (trail/Trail.tsx): the other plans, the whole map and the
// replay are there.

import { useContext, useMemo, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { crewId, crewNow } from "../utils/format.ts";
import { Icon } from "../components/bits.tsx";
import { RunOf } from "./context/RunOf.tsx";
import { stepState, type PlanNode } from "./reducer.ts";
import { Loose, looseOf, tally, TrailGround } from "../trail/Ground.tsx";
import { LogHead } from "./log/LogHead.tsx";

type PlanView = "list" | "trail";
const PLAN_VIEW = "camp-plan-view";
const goToQuest = (id: string) => document.getElementById(`quest-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
// Any name one of the six has had, in any pack (so a trail drawn after a switch keeps its colours), or someone you added.
const crewIdOf = (who: string) => crewId(who) ?? crewNow().find((c) => c.name === who)?.id;
const openQuest = (_expId: string, node: string) => goToQuest(node);
export function PlanList({ plan }: { plan: PlanNode }) {
  const run = useContext(RunOf);
  const [view, setView] = useState<PlanView>(() => (storeGet(PLAN_VIEW) === "trail" ? "trail" : "list"));
  const show = (v: PlanView) => { setView(v); storeSet(PLAN_VIEW, v); };
  const states = plan.steps.map((s) => stepState(s, plan.ended));
  // Quests sent without a step are listed under the trail of the run's newest plan (an earlier one didn't know of them).
  const loose = useMemo(() => (run && view === "trail" && run.nodes.findLast((n) => n.kind === "plan")?.id === plan.id ? looseOf(run.nodes, plan) : []), [run, view, plan]);
  const views = (
    <>
      <span className="plan-views" role="group" aria-label="How the plan is shown">
        <button type="button" className="plan-view" aria-pressed={view === "list"} title="The steps as a list" onClick={() => show("list")}>List</button>
        <button type="button" className="plan-view" aria-pressed={view === "trail"} title="The steps as a trail: what waits for what" onClick={() => show("trail")}>Trail</button>
      </span>
      <button type="button" className="plan-view plan-full" aria-label="Open the trail map, full screen" title="The trail map, over the whole page: this plan, the others, the whole map and the replay"
        onClick={() => say({ do: "command", name: "trail", arg: run?.expId })}><Icon name="focus" /><span>Full screen</span></button>
    </>
  );
  // Where the run stands, before any row is read: how many steps are done, out and still to come, and the same as a bar.
  const count = (st: (typeof states)[number]) => states.filter((x) => x === st).length;
  const stands = [`${count("done")} of ${states.length} done`, count("out") && `${count("out")} working`, count("todo") && `${count("todo")} queued`, count("failed") && `${count("failed")} didn't finish`, count("stopped") && `${count("stopped")} cut short`].filter(Boolean).join(" · ");
  if (view === "list") return <LogHead label="The plan, step by step" meta={`plan · ${stands}`} bar={{ done: count("done"), out: count("out"), of: states.length }}>{views}</LogHead>;
  return (
    <div className="plan-list" role="group" aria-label="The plan, step by step">
      <div className="plan-head">
        <b>Plan</b><span>{tally(states)}</span>
        {views}
      </div>
      <div className="plan-trail" role="group" aria-label="The plan as a trail" tabIndex={0}>
        <TrailGround plan={plan} expId={run?.expId ?? ""} crewId={crewIdOf} onOpen={openQuest} label="The plan's steps, as a trail" inBox />
      </div>
      <Loose at={{ expId: run?.expId ?? "", plan, loose }} crewId={crewIdOf} onOpen={openQuest} />
    </div>
  );
}
