import { useEffect, useState } from "react";
import { OverlayBoundary } from "../components/ErrorBoundary.tsx";
import { onPlanUnlock, planUnlocked } from "../services/api.service.ts";
import { lazyView } from "../services/build.service.ts";
import { chatgptPlan } from "../services/chatgpt-plan.service.ts";
import { Button } from "../parts/parts.tsx";

const PilotWindow = lazyView(() => import("./PilotWindow.tsx").then((m) => ({ default: m.PilotWindow })));

// The composer's button: only once this tab is unlocked and the plan is signed in, granted and has a tested model,
// since until then the pilot can only say to go to Settings → Models. Checked again every half minute (the lease runs out).
export function PlanPilot() {
  const [open, show] = useState(false);
  const ready = usePlanReady();
  if (!ready && !open) return null;
  return <><Button small onClick={() => show(true)}>Plan pilot</Button>
    {open && <OverlayBoundary name="The plan pilot" onClose={() => show(false)}><PilotWindow close={() => show(false)} /></OverlayBoundary>}</>;
}
function usePlanReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let gone = false;
    let timer: number | undefined;
    const check = async () => {
      clearTimeout(timer);
      if (!planUnlocked()) { setReady(false); return; }
      try {
        const s = await chatgptPlan.status();
        if (!gone) setReady(s.enabled && s.connection.planPermission === "granted" && s.connection.tested.length > 0);
      } catch { if (!gone) setReady(false); }
      if (!gone) timer = window.setTimeout(() => void check(), 30000);
    };
    void check();
    const off = onPlanUnlock(() => void check());
    return () => { gone = true; clearTimeout(timer); off(); };
  }, []);
  return ready;
}
