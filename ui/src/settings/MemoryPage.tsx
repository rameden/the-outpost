import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import type { CampState, RecallMisses } from "../types/camp.ts";
import { Confirm } from "../components/Confirm.tsx";
import { Banner, Button, Disclosure, Field, LinkButton, Plate, PlateBody, Select, Toggle, SettingsNote } from "../parts/parts.tsx";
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
      <SettingsNote>What the {w("crew")} remembers, and what's in it, is on the <LinkButton inherit icon={false} onClick={() => say({ do: "command", name: "memory" })}>Memory page</LinkButton>. These say how it's looked after.</SettingsNote>
      <Plate title="Looking after memory" tone="quiet">
        <PlateBody>
          <div className="mem-switches">
            <Toggle kind="switch" label="Offer a shorter version when a memory is nearly full" checked={care.tidy} onChange={(ev) => setCare({ tidy: ev.target.checked })} />
            <span className="pc-hint">The smallest model drafts it, and it waits on the Memory page for you. It runs rarely: only when a memory passes four fifths of what a prompt loads.</span>
            <Toggle kind="switch" label="After each run, suggest what's worth keeping" checked={care.suggest} onChange={(ev) => setCare({ suggest: ev.target.checked })} />
            <span className="pc-hint">Up to three suggestions a run, waiting on the Memory page for you; most runs have none. It's one small call per run, so it uses a little of your plan each time.</span>
            <Toggle kind="switch" label="Show feedback given outside a project in every project" checked={care.generalFeedback !== false} onChange={(ev) => setCare({ generalFeedback: ev.target.checked })} />
            <span className="pc-hint">A thumbs-up, a thumbs-down or a note you give outside a project is usually about how a {w("crew")} member works, so their prompts in projects carry it too. Off, each project keeps to its own feedback; a new outpost starts with it off. Notes you chose to keep are in their memory either way.</span>
            <Field label="Changes made on their own" hint={<>
              Some upkeep is safe to do without you: dropping a note that's already kept, putting a date right, merging notes when nothing specific is lost, tightening a rule's words. Those happen on their own,
              and each can be undone for 7 days at the top of the Memory page. A strong new rule waits 24 hours for your no, counted from when you're first shown it: on the page, or in the morning brief on your phone. Anything that widens what every prompt carries still asks.
              Undo or turn down two of one kind in a week and that kind asks again until you say otherwise; a source whose notes you keep 4 times in 5 has its notes kept on its own. At most 20 changes in a day.
            </>}>
              <Select aria-label="Changes made on their own" value={care.auto ?? "notes+rules"} onChange={(ev) => setCare({ auto: ev.target.value })}>
                <option value="notes+rules">Notes and rules</option>
                <option value="notes">Notes only</option>
                <option value="off">None: everything asks</option>
              </Select>
            </Field>
          </div>
        </PlateBody>
      </Plate>
      {meaning && (
        <Plate title="Finding memory by meaning" tone="quiet">
          <PlateBody>
            <div className="mem-switches">
              <Toggle kind="switch" label="Find memory by meaning as well as by words" checked={meaning.on} onChange={(ev) => api("/api/memory/meaning", { on: ev.target.checked }).then(refresh, (e) => complain(errorText(e)))} />
              <span className="pc-hint">
                So a note is found when the request says the same thing in other words. A small model ({meaning.model}, {meaning.megabytes} MB) does it on this machine: nothing the {w("crew")} remembers is sent anywhere, and there's no account.
                It's fetched once from Hugging Face and kept for every outpost. {standing(meaning)}
              </span>
            </div>
          </PlateBody>
        </Plate>
      )}
      <div role="group" aria-label="Memory maintenance">
        <Plate title="Maintenance" tone="quiet" foot={<>
          <Button small disabled={!!busy || indexOff} title={indexOff ? "The search index isn't available on this version of Node" : "Rebuild the local SQLite search index from the outpost's files"} onClick={() => setAskingIndex(true)}>{busy === "index" ? "Rebuilding index…" : "Rebuild index"}</Button>
          <Button small disabled={!!busy || vectorsOff} title={vectorsOff ? "Turn on finding memory by meaning first" : "Drop and re-embed all semantic vectors from the outpost's files"} onClick={() => void rebuildVectors()}>{busy === "vectors" ? "Rebuilding vectors…" : "Rebuild vectors"}</Button>
        </>}>
          <PlateBody>
            <div className="mem-switches">
              <span className="pc-hint">Rebuild the local search index or semantic vectors from disk if recall results look out of date. Runs on this machine only.</span>
              {status && <div className="work-done" role="status">{status}</div>}
              {error && <Banner tone="bad" title={error} />}
              <Disclosure summary={`Recall misses${misses ? ` (${misses.total})` : ""}`} open={missesOpen} onToggle={toggleMisses}>
                {missesOpen && (
                  <div className="mem-archive">
                    <div className="mem-wait-actions">
                      <Button variant="quiet" small disabled={missesLoading} onClick={() => void loadMisses()}>{missesLoading ? "Looking…" : "Refresh"}</Button>
                    </div>
                    {missesError && <Banner tone="bad" title={missesError} />}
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
                  </div>
                )}
              </Disclosure>
            </div>
          </PlateBody>
        </Plate>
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
      </div>
    </>
  );
}
