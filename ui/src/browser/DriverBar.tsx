// Who has the page, above the Browser panel's view, when it isn't simply you: a crew member using
// it (Take over makes it yours, and their browser tools wait), or you, having taken it from them
// (Give back hands it over again). A crew member busy in a tab other than the one showing gets a
// Show button to bring their tab to the front. A crew member's tab showing between their calls (or
// while they wait on an approval) can be taken over too, before they act on it again.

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
        <span>You have the page. {named(h)} can't use it until you give it back.</span>
        {h.tab !== front && <button type="button" className="btn small quiet" onClick={() => onShow(h.tab)}>Show</button>}
        <button type="button" className="btn small primary" disabled={busy} title={`Let ${h.name} use the browser again`} onClick={() => void act(giveBack)}>Give back</button>
      </div>
    );
  }
  const d = state.driver;
  if (d.kind !== "crew") {
    const theirs = state.tabs.find((t) => t.id === front)?.crew;
    if (!theirs || !front) return null;
    return (
      <div className="browser-driver idle" role="status">
        <span>{named(theirs)}'s tab.</span>
        <button type="button" className="btn small quiet" disabled={busy} title={`Use this page yourself; ${theirs.name}'s browser tools wait until you give it back`} onClick={() => void act(() => takeOver(front))}>Take over</button>
      </div>
    );
  }
  const here = d.tab === front;
  return (
    <div className="browser-driver" role="status">
      <span>{named(d)} is using {here ? "this page" : "their own tab"}.</span>
      {!here && <button type="button" className="btn small quiet" onClick={() => onShow(d.tab)}>Show</button>}
      <button type="button" className="btn small primary" disabled={busy} title={`Pause ${d.name}'s browsing and use the page yourself`} onClick={() => void act(() => takeOver(d.tab))}>Take over</button>
    </div>
  );
}
