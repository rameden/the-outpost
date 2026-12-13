import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import type { CampState, RecallMisses } from "../types/camp.ts";
import { Confirm } from "../components/Confirm.tsx";
import { Presence } from "../components/Presence.tsx";
import { complain } from "../components/StatusLine.tsx";
import { crewName, date, dayOrText } from "../utils/format.ts";

import { w } from "../utils/words.ts";

// Settings → Memory: the two switches for how the crew looks after its memory, how much of that upkeep
// happens on its own, the switch for finding it by meaning, and maintenance / recall-miss diagnostics.
// The lines are on the Memory page.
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

const when = (s: string) => { try { return /^\d{4}-\d{2}-\d{2}$/.test(s) ? dayOrText(s) : date(s); } catch { return s; } };

export function MemoryPage({ S, refresh }: { S: CampState; refresh: () => void }) {
  const care = S.settings.memoryCare ?? { tidy: true, suggest: false, auto: "notes+rules" as const, generalFeedback: false };
  const setCare = (change: { tidy?: boolean; suggest?: boolean; auto?: string; generalFeedback?: boolean }) => api("/api/memory/care", change).then(refresh, (e) => complain(errorText(e)));
  const meaning = S.settings.meaning;
  const [busy, setBusy] = useState<"" | "index" | "vectors">("");
  const [askingIndex, setAskingIndex] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [missesOpen, setMissesOpen] = useState(false);
  const [missesLoading, setMissesLoading] = useState(false);
  const [misses, setMisses] = useState<RecallMisses | null>(null);
  const [missesError, setMissesError] = useState("");

  const rebuildIndex = async () => {
    setBusy("index"); setStatus(""); setError("");
    try {
      const r = await api<{ ok: boolean; docs: number }>("/api/memory/rebuild-index", {});
      setStatus(`Search index rebuilt (${(r.docs ?? 0).toLocaleString()} ${(r.docs ?? 0) === 1 ? "piece" : "pieces"}).`);
      refresh();
    } catch (e) { setError(errorText(e)); }
    setBusy("");
    setAskingIndex(false);
  };
  const rebuildVectors = async () => {
    setBusy("vectors"); setStatus(""); setError("");
    try {
      const r = await api<{ ok: boolean; embedded: number }>("/api/memory/rebuild-vectors", {});
      setStatus(`Vectors rebuilt (${(r.embedded ?? 0).toLocaleString()} embedded).`);
      refresh();
    } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  const loadMisses = async () => {
    setMissesLoading(true); setMissesError("");
    try { setMisses(await api<RecallMisses>("/api/memory/misses")); } catch (e) { setMissesError(errorText(e)); }
    setMissesLoading(false);
  };
  const toggleMisses = () => {
    const next = !missesOpen;
    setMissesOpen(next);
    if (next && !misses && !missesLoading) void loadMisses();
  };
  const vectorsOff = !meaning?.on || meaning.state === "unavailable" || meaning.state === "off";
  const indexOff = meaning?.state === "unavailable";

  return (
    <>
      <p className="set-note">What the {w("crew")} remembers, and what's in it, is on the <button type="button" className="linkish" onClick={() => say({ do: "command", name: "memory" })}>Memory page</button>. These say how it's looked after.</p>
      <div className="mem-care">
        <label className="switch"><input type="checkbox" checked={care.tidy} onChange={(ev) => setCare({ tidy: ev.target.checked })} /> Offer a shorter version when a memory is nearly full</label>
        <span className="field-hint">The smallest model drafts it, and it waits on the Memory page for you. It runs rarely: only when a memory passes four fifths of what a prompt loads.</span>
        <label className="switch"><input type="checkbox" checked={care.suggest} onChange={(ev) => setCare({ suggest: ev.target.checked })} /> After each run, suggest what's worth keeping</label>
        <span className="field-hint">Up to three suggestions a run, waiting on the Memory page for you; most runs have none. It's one small call per run, so it uses a little of your plan each time.</span>
        <label className="switch"><input type="checkbox" checked={care.generalFeedback !== false} onChange={(ev) => setCare({ generalFeedback: ev.target.checked })} /> Show feedback given outside a project in every project</label>
        <span className="field-hint">A 👍, 👎 or note you give outside a project is usually about how a {w("crew")} member works, so their prompts in projects carry it too. Off, each project keeps to its own feedback; a new outpost starts with it off. Notes you chose to keep are in their memory either way.</span>
        <label className="mem-auto">Changes made on their own{" "}
          <select aria-label="Changes made on their own" value={care.auto ?? "notes+rules"} onChange={(ev) => setCare({ auto: ev.target.value })}>
            <option value="notes+rules">Notes and rules</option>
            <option value="notes">Notes only</option>
            <option value="off">None: everything asks</option>
          </select>
        </label>
        <span className="field-hint">
          Some upkeep is safe to do without you: dropping a note that's already kept, putting a date right, merging notes when nothing specific is lost, tightening a rule's words. Those happen on their own,
          and each can be undone for 7 days at the top of the Memory page. A strong new rule waits 24 hours for your no, in the morning brief. Anything that widens what every prompt carries still asks.
          Undo or turn down two of one kind in a week and that kind asks again until you say otherwise; a source whose notes you keep 4 times in 5 has its notes kept on its own. At most 20 changes in a day.
        </span>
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
      <div className="mem-care" aria-label="Memory maintenance" role="group">
        <div className="mem-wait-actions">
          <button type="button" className="btn small" disabled={!!busy || indexOff} title={indexOff ? "The search index isn't available on this version of Node" : "Rebuild the local SQLite search index from the outpost's files"} onClick={() => setAskingIndex(true)}>{busy === "index" ? "Rebuilding index…" : "Rebuild index"}</button>
          <button type="button" className="btn small" disabled={!!busy || vectorsOff} title={vectorsOff ? "Turn on finding memory by meaning first" : "Drop and re-embed all semantic vectors from the outpost's files"} onClick={() => void rebuildVectors()}>{busy === "vectors" ? "Rebuilding vectors…" : "Rebuild vectors"}</button>
        </div>
        <span className="field-hint">Rebuild the local search index or semantic vectors from disk if recall results look out of date. Runs on this machine only.</span>
        {status && <div className="work-done" role="status">{status}</div>}
        {error && <div className="form-error" role="alert">{error}</div>}
        <Presence>{askingIndex && (
          <Confirm
            title="Rebuild the search index?"
            action={busy === "index" ? "Rebuilding…" : "Rebuild the index"}
            busy={busy === "index"}
            onConfirm={() => void rebuildIndex()}
            onCancel={() => { if (busy !== "index") setAskingIndex(false); }}
          >
            <p>Builds <code>camp/index.db</code> again from the files on disk. Recall keeps using the current index until the new one is ready.</p>
            <p>Older sessions whose transcripts have been pruned keep the text the current index has of them.</p>
          </Confirm>
        )}</Presence>
        <div className="mem-archive">
          <button type="button" className="mem-fold" aria-expanded={missesOpen} onClick={toggleMisses}>Recall misses{misses ? ` (${misses.total})` : ""}</button>
          {missesOpen && (
            <>
              <div className="mem-wait-actions">
                <button type="button" className="linkish" disabled={missesLoading} onClick={() => void loadMisses()}>{missesLoading ? "Looking…" : "Refresh"}</button>
              </div>
              {missesError && <div className="form-error" role="alert">{missesError}</div>}
              {misses && !misses.misses.length && <div className="meta">No recall misses logged yet.</div>}
              {misses && misses.misses.length > 0 && (
                <ul className="mem-lines" aria-label="Recall misses">
                  {misses.misses.map((m, i) => (
                    <li key={`${m.time}|${m.who}|${m.query}|${i}`}>
                      <div>
                        <span>{m.query}</span>
                        <small>
                          <span>{crewName(m.who)}</span>
                          {m.time && <time dateTime={m.time}>{when(m.time)}</time>}
                          {m.where?.length > 0 && <span>in {m.where.join(", ")}</span>}
                          {m.terms?.length > 0 && <span>terms: {m.terms.join(", ")}</span>}
                        </small>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
