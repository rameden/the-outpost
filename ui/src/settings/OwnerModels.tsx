// Settings → Models, with the ChatGPT plan's tile in it: locked until someone at this machine says yes.

import { useState } from "react";
import type { CampState } from "../types/camp.ts";
import { unlockPlan } from "../services/api.service.ts";
import { chatgptPlan } from "../services/chatgpt-plan.service.ts";
import { Button, ProviderCard, SettingsActions } from "../parts/parts.tsx";
import { ModelsPage } from "./ModelsPage.tsx";

export function OwnerModels({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  async function unlock() {
    const value = crypto.randomUUID().slice(0, 8);
    setCode(value); setError(false);
    try { await unlockPlan(value); setOpen(true); }
    catch { setError(true); } finally { setCode(""); }
  }
  const available = !!(S.planAvailable && S.here);
  // Plan off, but a sign-in is kept on this machine: the same unlock, for sign-out only.
  const signOutOnly = !available && !!(S.planSignOut && S.here);
  // Locked, it's a tile among the plans on the Models page; unlocked, the plan's own panel takes its place.
  const locked = (available || signOutOnly) && !open ? <ProviderCard name="ChatGPT plan" status="Locked"
    note={signOutOnly ? "The ChatGPT plan is off, but an account may still be signed in on this outpost."
      : "Unlocking asks for a yes on this machine's desktop, so only someone at it can sign in or change the plan."}>
    <SettingsActions>
      <Button small disabled={!!code} onClick={() => void unlock()}>{signOutOnly ? "Unlock to sign out of ChatGPT plan" : "Unlock ChatGPT plan"}</Button>
    </SettingsActions>
    {code && <p>Check the local desktop prompt for {code}. Only allow a matching code.</p>}
    {error && <p role="alert">Access denied. Use the local browser and desktop confirmation.</p>}
  </ProviderCard> : undefined;
  return <ModelsPage S={S} refresh={refresh} locked={locked} plan={(available || signOutOnly) && open ? chatgptPlan : undefined} />;
}
