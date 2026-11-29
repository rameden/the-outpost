import { useState } from "react";
import { Bone, Skeleton } from "./Skeleton.tsx";
import type { JiraRef } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { useJiraSearch } from "../hooks/useJiraSearch.ts";

// The + menu's Jira panel: the tickets you looked at last, or a search as you type. Picking one
// attaches it to the message.
export function JiraPicker({ connected, onPick, onConnect }: { connected: boolean; onPick: (issue: JiraRef) => void; onConnect: () => void }) {
  const [query, setQuery] = useState("");
  const { issues, error } = useJiraSearch(query, connected);

  if (!connected) {
    return (
      <div className="menu-tip jira-off">Jira isn't linked yet.
        <button type="button" className="btn small" onClick={onConnect}>Link Jira in Settings</button>
      </div>
    );
  }
  return (
    <>
      <label className="fly-search">
        <Icon name="search" />
        <input autoFocus aria-label="Find a Jira ticket" placeholder="A key like APP-123, or words…" value={query} autoComplete="off" spellCheck={false} onChange={(ev) => setQuery(ev.target.value)} />
      </label>
      {!query.trim() && <div className="menu-label">From your filter</div>}
      <div className="fly-list jira-list" role="listbox" aria-label="Jira tickets">
        {error && <div className="form-error" role="alert">{error}</div>}
        {issues === null && !error && <Skeleton label="Asking Jira…" className="menu-skeleton"><Bone w="85%" /><Bone w="70%" /><Bone w="78%" /></Skeleton>}
        {issues?.length === 0 && !error && <div className="menu-tip">{query.trim() ? "No tickets match." : "Your filter matches nothing right now. Type a key or some words."}</div>}
        {issues?.map((i) => (
          <button key={i.key} type="button" role="option" aria-selected="false" className="jira-item" title={`Attach ${i.key} to your message`} onClick={() => onPick(i)}>
            <span className="jira-key">{i.key}</span>
            <span className="jira-summary">{i.summary}</span>
            <small>{[i.type, i.status].filter(Boolean).join(" · ")}</small>
          </button>
        ))}
      </div>
    </>
  );
}
