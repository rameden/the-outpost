// The goal set on this conversation (/goal …), above the message box: what it is, which round the
// crew is on, what the judge last said, and the two things you can do about it.

import { useState } from "react";
import { errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { GoalBar as GoalBarPart } from "../parts/parts.tsx";
import { goalStanding, type Goal } from "../utils/goal.ts";
import { complain } from "./StatusLine.tsx";

// The bar is the catalog's GoalBar: this says where the goal stands in the page's own words, and does
// what Resume and Clear ask.
export function GoalBar({ goal, paused, refresh }: { goal?: Goal; paused?: boolean; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!goal) return null;
  const act = async (action: "clear" | "resume") => {
    setBusy(true);
    try { await sendOnce("/api/goal", { thread: goal.thread, action }, action === "clear" ? { twice: "same" } : {}); refresh(); } catch (e) { complain(errorText(e)); }
    setBusy(false);
  };
  return (
    // The goal is one line however long it is: the whole of it is on hover.
    <GoalBarPart goal={<span title={goal.goal}>{goal.goal}</span>} status={goal.status} rounds={goal.rounds} maxRounds={goal.maxRounds} paused={paused}
      standing={goalStanding(goal, paused)} reason={goal.lastReason || undefined} busy={busy}
      onResume={() => void act("resume")} onClear={() => void act("clear")} />
  );
}
