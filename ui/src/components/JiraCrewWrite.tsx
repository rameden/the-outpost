import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { w as word } from "../utils/words.ts";
import { Banner, Toggle } from "../parts/parts.tsx";

// Whether the crew may write to Jira (jira_write, jirawrite.tool.ts): off unless you turn it on.
// Apart from writing back above, which is the camp's own fixed words at fixed moments: this is
// what a crew member drafts when you ask, and each one waits for your yes on a card.
export function JiraCrewWrite({ S, refresh }: { S: CampState; refresh: () => void }) {
  const on = S.settings.jiraCrewWrite === true;
  const [error, setError] = useState("");
  const save = async (next: boolean) => {
    setError("");
    try { await api("/api/jira/crew-write", { on: next }); refresh(); } catch (e) { setError(errorText(e)); }
  };
  return (
    <div className="jira-write">
      <Toggle kind="switch" checked={on} aria-label={`Let the ${word("crew")} write to Jira when you ask`} onChange={(ev) => save(ev.target.checked)}
        label={<>Let the {word("crew")} write to Jira when you ask: {on ? "On" : "Off"}</>} />
      <div className="field-hint">Off, the {word("crew")} can't write to Jira, and hands you the text to paste. On, the Quartermaster and the Scribe can create a ticket, replace a ticket's description
        or add a comment when you ask. Each one shows you the exact words on an approval card first and is written, as you, only on your yes. Never in a job, a trigger or any run nobody is watching,
        and never from a phone. They can't move, assign or delete a ticket. A run already going keeps what it started with.</div>
      {error && <Banner tone="bad" title={error} />}
    </div>
  );
}
