// The morning brief's Memory section (brief.service.ts, keeping.service.ts's memoryBrief): what memory's
// upkeep changed on its own since yesterday, each with an undo, and what applies on its own once its
// 24 hours are up unless you say no. The brief is written once a morning; whether a change has been
// undone, or a held one answered, since then is read from the camp as it is now.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { Brief, CampState } from "../types/camp.ts";
import { plural } from "../utils/format.ts";

export function BriefMemory({ memory, S, refresh, onOpenMemory }: { memory?: Brief["memory"]; S: CampState; refresh?: () => void; onOpenMemory: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!memory || (!memory.changed.length && !memory.held.length)) return null;
  const live = S.memoryAuto;
  const undone = new Set((live?.changes ?? []).filter((c) => c.undone).map((c) => c.id));
  const stillHeld = new Set((live?.held ?? []).map((h) => h.id));
  const act = async (id: string, path: string, body: object) => {
    setBusy(id); setError("");
    try { await api(path, body); } catch (e) { setError(errorText(e)); }
    setBusy(""); refresh?.();
  };
  return (
    <section aria-label="Memory">
      <div className="section-label">Memory · {memory.changed.length + memory.held.length}</div>
      <ul className="list home-lines">
        {memory.changed.map((c) => (
          <li className="home-line" key={c.id}>
            <span className="home-line-text"><span className="home-line-title">{c.says}</span><span className="meta">{c.name} · changed on its own{c.how === "unvetoed" ? " after 24 hours with no veto" : ""}</span></span>
            {undone.has(c.id) ? <span className="meta">Undone</span>
              : <button type="button" className="btn small" disabled={!!busy} aria-label={`Undo: ${c.says}`} onClick={() => void act(c.id, "/api/memory/auto/undo", { id: c.id })}>Undo</button>}
          </li>
        ))}
        {memory.held.map((h) => (
          <li className="home-line" key={h.id}>
            <span className="home-line-text"><span className="home-line-title">{h.says}</span><span className="meta">{h.name} · applies on its own after 24 hours unless you say no</span></span>
            {stillHeld.has(h.id) ? <button type="button" className="btn small" disabled={!!busy} aria-label={`Stop: ${h.says}`} onClick={() => void act(h.id, "/api/memory/proposal", { id: h.id, action: "dismiss" })}>Stop it</button>
              : <span className="meta">Answered</span>}
          </li>
        ))}
      </ul>
      {memory.asks > 0 && <div className="meta">{memory.asks} {plural(memory.asks, "change")} to memory {memory.asks === 1 ? "waits" : "wait"} for you. <button type="button" className="linkish" onClick={onOpenMemory}>Open Memory</button></div>}
      {error && <div className="form-error" role="alert">{error}</div>}
    </section>
  );
}
