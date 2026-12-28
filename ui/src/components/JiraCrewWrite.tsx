import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { w as word } from "../utils/words.ts";
import { Banner, Toggle } from "../parts/parts.tsx";

// Whether the crew has jira_write (jirawrite.tool.ts): off unless you turn it on.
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
      <div className="field-hint">Off, the {word("crew")} hands you text to paste. On, the Quartermaster and the Scribe can create a ticket, replace a ticket's description
        or add a comment when you ask: each waits for your yes on an approval card showing the exact words, and never runs in a job or a trigger.</div>
      {error && <Banner tone="bad" title={error} />}
    </div>
  );
}
