import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import type { CampState } from "../types/camp.ts";
import { complain } from "../components/StatusLine.tsx";

import { w } from "../utils/words.ts";

// Settings → Memory: the two switches for how the crew looks after its memory. The lines are on the Memory page.
export function MemoryPage({ S, refresh }: { S: CampState; refresh: () => void }) {
  const care = S.settings.memoryCare ?? { tidy: true, suggest: false };
  const setCare = (change: { tidy?: boolean; suggest?: boolean }) => api("/api/memory/care", change).then(refresh, (e) => complain(errorText(e)));
  return (
    <>
      <p className="set-note">What the {w("crew")} remembers, and what's in it, is on the <button type="button" className="linkish" onClick={() => say({ do: "command", name: "memory" })}>Memory page</button>. These two say how it's looked after.</p>
      <div className="mem-care">
        <label className="switch"><input type="checkbox" checked={care.tidy} onChange={(ev) => setCare({ tidy: ev.target.checked })} /> Offer a shorter version when a memory is nearly full</label>
        <span className="field-hint">The smallest model drafts it, and it waits on the Memory page for you. It runs rarely: only when a memory passes four fifths of what a prompt loads.</span>
        <label className="switch"><input type="checkbox" checked={care.suggest} onChange={(ev) => setCare({ suggest: ev.target.checked })} /> After each run, suggest what's worth keeping</label>
        <span className="field-hint">Up to three suggestions a run, waiting on the Memory page for you; most runs have none. It's one small call per run, so it uses a little of your plan each time.</span>
      </div>
    </>
  );
}
