// Runs a restart cut off that wait on you to say: the outpost is set to ask before it picks one
// up (Settings → Limits & budget), or one was cut off again minutes after it was picked up. Each
// has a card over the message box: pick it up from what it had done, or leave it as it is (it
// keeps its Resume, in its conversation).

import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { w } from "../utils/words.ts";

export function CutOff({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const waiting = S.cutOff ?? [];
  if (!waiting.length) return null;
  const act = async (id: string, path: string, body: object) => {
    setBusy(id); setError("");
    try { await api(path, body); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  return (
    <div className="waiting-list" role="group" aria-label="Cut off by a restart">
      {waiting.map((c) => (
        <div key={c.id} className={c.again ? "waiting-row held" : "waiting-row"}>
          <Icon name="clock" />
          <span className="waiting-what">
            <span>{c.task || `${w("Expedition")} cut off`}</span>
            <small>{c.again
              ? `Cut off again within minutes of being picked up, so it's left for you. Pick it up when whatever keeps restarting the ${w("camp")} is sorted out.`
              : `The ${w("camp")} was restarted while this was running. It can carry on from what it had done.`}</small>
          </span>
          <button type="button" className="btn small primary" disabled={busy === c.id} title="Carry on from what it had done, without redoing finished work" onClick={() => act(c.id, "/api/send", { resume: c.id })}>Pick it up</button>
          <button type="button" className="btn small" disabled={busy === c.id} title="Leave it as it is: Resume stays in its conversation" onClick={() => act(c.id, "/api/cut-off/leave", { id: c.id })}>Leave it</button>
        </div>
      ))}
      {error && <div className="form-error" role="alert">{error}</div>}
    </div>
  );
}
