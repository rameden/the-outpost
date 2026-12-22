// The morning brief's Memory section (brief.service.ts, keeping.service.ts's memoryBrief): what memory's
// upkeep changed on its own since yesterday, each with an undo, and what applies on its own 24 hours
// after you're first shown it unless you say no. The brief is written once a morning; whether a change
// has been undone, or a held one shown or answered, since then is read from the camp as it is now.

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { Brief, CampState } from "../types/camp.ts";
import { plural } from "../utils/format.ts";
import { HeldLine } from "../settings/AutoChanges.tsx";
import { Banner, Button, LinkButton } from "../parts/parts.tsx";

export function BriefMemory({ memory, S, refresh, onOpenMemory }: { memory?: Brief["memory"]; S: CampState; refresh?: () => void; onOpenMemory: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!memory || (!memory.changed.length && !memory.held.length)) return null;
  const live = S.memoryAuto;
  const undone = new Set((live?.changes ?? []).filter((c) => c.undone).map((c) => c.id));
  const stillHeld = new Map((live?.held ?? []).map((h) => [h.id, h]));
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
              : <Button small disabled={!!busy} aria-label={`Undo: ${c.says}`} onClick={() => void act(c.id, "/api/memory/auto/undo", { id: c.id })}>Undo</Button>}
          </li>
        ))}
        {memory.held.map((h) => (
          <li className="home-line" key={h.id}>
            {stillHeld.has(h.id) ? <HeldLine className="home-line-text home-line-whole" id={h.id} until={stillHeld.get(h.id)!.until} says={`${h.name} · applies on its own`}><span className="home-line-title">{h.says}</span></HeldLine>
              : <span className="home-line-text"><span className="home-line-title">{h.says}</span><span className="meta">{h.name} · was waiting for your no</span></span>}
            {stillHeld.has(h.id) ? <Button small disabled={!!busy} aria-label={`Stop: ${h.says}`} onClick={() => void act(h.id, "/api/memory/proposal", { id: h.id, action: "dismiss" })}>Stop it</Button>
              : <span className="meta">Answered</span>}
          </li>
        ))}
      </ul>
      {memory.asks > 0 && <div className="meta">{memory.asks} {plural(memory.asks, "change")} to memory {memory.asks === 1 ? "waits" : "wait"} for you. <LinkButton icon={false} inherit onClick={onOpenMemory}>Open Memory</LinkButton></div>}
      {error && <Banner tone="bad" title={error} />}
    </section>
  );
}
