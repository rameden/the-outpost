import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { Proposal } from "../types/camp.ts";
import { dayOrText } from "../utils/format.ts";
import { Banner, Button, Plate, PlateBody, Stamp } from "../parts/parts.tsx";
import { HoldNote } from "./AutoChanges.tsx";

type ArchiveProposal = Extract<Proposal, { kind: "archive" }>;
const DAY = 86_400_000;

// Unused notes of one place the night shift would have archived, had the levels let it
// (notearchive.service.ts): each archived or kept on its own, or all of them at once. Archived notes
// leave the prompt but recall still finds them, and each can be restored from Memory; one you keep
// isn't put to you again until it has gone unused as long again.
export function ArchiveCard({ p, refresh }: { p: ArchiveProposal; refresh: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const n = p.notes.length;
  // How long each has gone unused now: as long as when it was put to you, and the days since.
  const since = Math.max(0, Math.floor((Date.now() - Date.parse(p.created)) / DAY));
  const settle = async (action: "approve" | "dismiss", note?: string) => {
    setBusy(note ?? "all"); setError("");
    try { await api("/api/memory/proposal", { id: p.id, action, ...(note !== undefined ? { note } : {}) }); }
    catch (e) { setError(errorText(e)); }
    refresh();
    setBusy("");
  };
  return (
    <li aria-label={`Unused notes to archive, in ${p.name}`}>
      <Plate tone="wait" title={n === 1 ? "Archive this unused note?" : `Archive these ${n} unused notes?`} stamp={<Stamp tone="wait">Needs you</Stamp>}
        foot={<>
          <Button small variant="primary" disabled={!!busy} onClick={() => settle("approve")}>{n === 1 ? "Archive it" : `Archive all ${n}`}</Button>
          <Button small disabled={!!busy} onClick={() => settle("dismiss")}>{n === 1 ? "Keep it" : "Keep them all"}</Button>
        </>}>
        <PlateBody>
          <div className="mem-card">
            <HoldNote p={p}>
              <p className="pc-meta">in {p.name}</p>
              <p className="mem-wait-note">Archived, {n === 1 ? "it leaves" : "they leave"} the prompt but recall still finds {n === 1 ? "it" : "them"}, and each can be restored from Memory. A note you keep isn't put to you again until it has gone unused as long again.</p>
              <ul className="mem-lines mem-ask" aria-label="Notes to archive">
                {p.notes.map((x) => (
                  <li key={x.row}>
                    <div>
                      <span>{x.text}</span>
                      <small>
                        <span>unused {x.idle + since} days</span>
                        {x.date && <time dateTime={x.date}>{dayOrText(x.date)}</time>}
                        {!!x.gone?.length && <span>names {x.gone.length === 1 ? "a path that is" : "paths that are"} gone: {x.gone.map((g, i) => <span key={g}>{i ? ", " : ""}<code>{g}</code></span>)}</span>}
                      </small>
                    </div>
                    <span className="mem-ask-acts">
                      <Button variant="quiet" small aria-label={`Archive: ${x.text}`} disabled={!!busy} onClick={() => settle("approve", x.text)}>Archive</Button>
                      <Button variant="quiet" small aria-label={`Keep: ${x.text}`} disabled={!!busy} onClick={() => settle("dismiss", x.text)}>Keep</Button>
                    </span>
                  </li>
                ))}
              </ul>
            </HoldNote>
            {error && <Banner tone="bad" title={error} />}
          </div>
        </PlateBody>
      </Plate>
    </li>
  );
}
