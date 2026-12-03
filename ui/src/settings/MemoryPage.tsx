import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import type { CampState } from "../types/camp.ts";
import { complain } from "../components/StatusLine.tsx";

import { w } from "../utils/words.ts";

// Settings → Memory: the two switches for how the crew looks after its memory, and the one for
// finding it by meaning. The lines are on the Memory page.
type Meaning = NonNullable<CampState["settings"]["meaning"]>;
// Where finding by meaning stands, in a sentence.
function standing(m: Meaning): string {
  if (!m.on) return "";
  if (m.state === "unavailable") return "It needs the search index, which this version of Node doesn't have, so memory is found by words.";
  if (m.state === "off") return "It's switched off for this process (CAMP_SEMANTIC=off).";
  if (m.state === "failed") return `It couldn't be loaded${m.reason ? ` (${m.reason})` : ""}, so memory is found by words for now. It's tried again in a few minutes.`;
  if (m.state === "fetching") return "The model is being fetched now.";
  if (m.state === "missing") return "The model isn't on this machine yet: it's fetched the first time it's needed.";
  return m.vectors ? `${m.vectors.toLocaleString()} pieces of this outpost's memory can be found this way so far.` : "Nothing has been through it yet in this outpost: that happens with the next run.";
}

export function MemoryPage({ S, refresh }: { S: CampState; refresh: () => void }) {
  const care = S.settings.memoryCare ?? { tidy: true, suggest: false };
  const setCare = (change: { tidy?: boolean; suggest?: boolean }) => api("/api/memory/care", change).then(refresh, (e) => complain(errorText(e)));
  const meaning = S.settings.meaning;
  return (
    <>
      <p className="set-note">What the {w("crew")} remembers, and what's in it, is on the <button type="button" className="linkish" onClick={() => say({ do: "command", name: "memory" })}>Memory page</button>. These two say how it's looked after.</p>
      <div className="mem-care">
        <label className="switch"><input type="checkbox" checked={care.tidy} onChange={(ev) => setCare({ tidy: ev.target.checked })} /> Offer a shorter version when a memory is nearly full</label>
        <span className="field-hint">The smallest model drafts it, and it waits on the Memory page for you. It runs rarely: only when a memory passes four fifths of what a prompt loads.</span>
        <label className="switch"><input type="checkbox" checked={care.suggest} onChange={(ev) => setCare({ suggest: ev.target.checked })} /> After each run, suggest what's worth keeping</label>
        <span className="field-hint">Up to three suggestions a run, waiting on the Memory page for you; most runs have none. It's one small call per run, so it uses a little of your plan each time.</span>
      </div>
      {meaning && (
        <div className="mem-care">
          <label className="switch"><input type="checkbox" checked={meaning.on} onChange={(ev) => api("/api/memory/meaning", { on: ev.target.checked }).then(refresh, (e) => complain(errorText(e)))} /> Find memory by meaning as well as by words</label>
          <span className="field-hint">
            So a note is found when the request says the same thing in other words. A small model ({meaning.model}, {meaning.megabytes} MB) does it on this machine: nothing the {w("crew")} remembers is sent anywhere, and there's no account.
            It's fetched once from Hugging Face and kept for every outpost. {standing(meaning)}
          </span>
        </div>
      )}
    </>
  );
}
