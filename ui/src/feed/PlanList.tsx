// The plan you approved, as a card that fills in while the run goes. As a list, each step says
// whether it's not started, out (and with whom), done, or didn't make it; a step with a quest goes
// to that quest's block when clicked, and steps nobody was sent on are the Quartermaster's own.
// As a trail, the same steps are waypoints with a line from each to the steps that wait for it
// (trail/Ground.tsx), drawn here in the card. List or trail is yours to pick, and is remembered.
// "Full screen" opens the trail map over the page, on this plan (trail/Trail.tsx): the other plans,
// the whole map and the replay are there.

import { useContext, useMemo, useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { crewId, crewNow, cx, emojiNow, leadName, nameNow } from "../utils/format.ts";
import { Icon } from "../components/bits.tsx";
import { RunOf } from "./context/RunOf.tsx";
import { stepState, type PlanNode } from "./reducer.ts";
import { STEP_MARK, STEP_SAYS, stepPill } from "./steps.ts";
import { Loose, looseOf, tally, TrailGround } from "../trail/Ground.tsx";
import { w } from "../utils/words.ts";
import { useLook } from "../stores/themes.store.ts";
import { LogHead } from "./ledger/LogHead.tsx";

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
  const { ledger } = useLook();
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
  // In the Ledger look the list is the log itself: the plan folds into the line over its rows (ledger/LogHead.tsx). The trail is as it was.
  if (ledger && view === "list") return <LogHead label="The plan, step by step" meta={`plan · ${tally(states)}`}>{views}</LogHead>;
  return (
    <div className="plan-list" role="group" aria-label="The plan, step by step">
      <div className="plan-head">
        <b>Plan</b><span>{tally(states)}</span>
        {views}
      </div>
      {view === "trail" ? (
        <>
          <div className="plan-trail" role="group" aria-label="The plan as a trail" tabIndex={0}>
            <TrailGround plan={plan} expId={run?.expId ?? ""} crewId={crewIdOf} onOpen={openQuest} label="The plan's steps, as a trail" inBox />
          </div>
          <Loose at={{ expId: run?.expId ?? "", plan, loose }} crewId={crewIdOf} onOpen={openQuest} />
        </>
      ) : (
        <ol>
          {plan.steps.map((s, i) => {
            const state = states[i];
            const who = [...new Map(s.quests.map((q) => [q.who, q])).values()];
            const target = s.quests.find((q) => q.status === null) ?? s.quests.at(-1);
            const row = (
              <>
                <span className="plan-mark" aria-hidden="true">{STEP_MARK[state]}</span>
                <span className="plan-n">{s.n}</span>
                <span className="plan-text">{s.text}</span>
                {who.length > 0 && <span className="plan-who">{who.map((q) => `${emojiNow(q.who, q.emoji)} ${nameNow(q.who)}${s.quests.filter((x) => x.who === q.who).length > 1 ? ` ×${s.quests.filter((x) => x.who === q.who).length}` : ""}`).join(", ")}</span>}
                <span className={stepPill(state)}>{STEP_SAYS[state]}</span>
              </>
            );
            return (
              <li key={s.n} className={cx("plan-step", state)}>
                {target
                  ? <button type="button" title={`Go to this step's ${w("quest")}`} onClick={() => goToQuest(target.node)}>{row}</button>
                  : <div title={state === "todo" ? `Nobody has been sent on this yet: it may be the ${leadName()}'s own to do` : undefined}>{row}</div>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
