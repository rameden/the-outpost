// Runs a restart cut off that wait on you to say: the outpost is set to ask before it picks one
// up (Settings → Limits & budget), or one was cut off again minutes after it was picked up. Each
// has a card over the message box: pick it up from what it had done, or leave it as it is (it
// keeps its Resume, in its conversation).

import { useState } from "react";
import { errorText } from "../services/api.service.ts";
import { CAMP_SAYS, sendOnce } from "../services/sendonce.service.ts";
import { CutOff as CutOffPart } from "../parts/parts.tsx";
import type { CampState } from "../types/camp.ts";
import { wordsNow } from "../utils/words.ts";

// The rows are the catalog's CutOff: this does what their buttons ask, and says why if it couldn't.
export function CutOff({ S, refresh }: { S: CampState; refresh: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const act = async (id: string, path: string, body: object) => {
    setBusy(id); setError("");
    try { await sendOnce(path, body, CAMP_SAYS); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  return (
    <CutOffPart words={wordsNow()} busy={busy || undefined} error={error || undefined}
      items={(S.cutOff ?? []).map((c) => ({ id: c.id, task: c.task || undefined, again: c.again }))}
      onPickUp={(id) => void act(id, "/api/send", { resume: id })}
      onLeave={(id) => void act(id, "/api/cut-off/leave", { id })} />
  );
}
