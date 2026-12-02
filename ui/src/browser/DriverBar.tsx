// Who has the page, above the Browser panel's view, when it isn't simply you: a crew member using
// it (Take over makes it yours, and their browser tools wait), or you, having taken it from them
// (Give back hands it over again). A crew member busy in a tab other than the one showing gets a
// Show button to bring their tab to the front.

import { useState } from "react";
import type { BrowserState } from "../../../src/shared/browser.ts";
import { giveBack, takeOver } from "../services/browser.service.ts";

const named = (who: { name: string; emoji?: string }) => (who.emoji ? `${who.emoji} ${who.name}` : who.name);

// front: the tab showing. onState: the answer, which carries the whole state. onShow: bring a tab to the front.
export function DriverBar({ state, front, onState, onShow, onError }: {
  state: BrowserState; front?: string; onState: (s: BrowserState) => void; onShow: (tab: string) => void; onError: (e: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<BrowserState>) => {
    if (busy) return;
    setBusy(true);
    try { onState(await fn()); } catch (e) { onError(e); }
    finally { setBusy(false); }
  };

  if (state.held) {
    const h = state.held;
    return (
      <div className="browser-driver held" role="status">
        <span>You have the page. {named(h)} is waiting for it.</span>
        {h.tab !== front && <button type="button" className="btn small quiet" onClick={() => onShow(h.tab)}>Show</button>}
        <button type="button" className="btn small primary" disabled={busy} title={`Let ${h.name} use the browser again`} onClick={() => void act(giveBack)}>Give back</button>
      </div>
    );
  }
  const d = state.driver;
  if (d.kind !== "crew") return null;
  const here = d.tab === front;
  return (
    <div className="browser-driver" role="status">
      <span>{named(d)} is using {here ? "this page" : "their own tab"}.</span>
      {!here && <button type="button" className="btn small quiet" onClick={() => onShow(d.tab)}>Show</button>}
      <button type="button" className="btn small primary" disabled={busy} title={`Pause ${d.name}'s browsing and use the page yourself`} onClick={() => void act(() => takeOver(d.tab))}>Take over</button>
    </div>
  );
}
