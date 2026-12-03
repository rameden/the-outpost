import { useState } from "react";
import { Bone, Skeleton } from "./Skeleton.tsx";
import type { TicketRef } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { useJiraSearch } from "../hooks/useJiraSearch.ts";
import { TRACKERS, type Tracker } from "../utils/tracker.ts";

// The + menu's Jira (or Linear, by `tracker`) panel: the tickets you looked at last, or a search as you type. Picking one
// attaches it to the message.
export function JiraPicker({ connected, onPick, onConnect, tracker = "jira" }: { connected: boolean; onPick: (issue: TicketRef) => void; onConnect: () => void; tracker?: Tracker }) {
  const T = TRACKERS[tracker];
  const [query, setQuery] = useState("");
  const { issues, error } = useJiraSearch(query, connected, undefined, tracker);

  if (!connected) {
    return (
      <div className="menu-tip jira-off">{T.name} isn't linked yet.
        <button type="button" className="btn small" onClick={onConnect}>Link {T.name} in Settings</button>
      </div>
    );
  }
  return (
    <>
      <label className="fly-search">
        <Icon name="search" />
        <input autoFocus aria-label={`Find a ${T.name} ${T.noun}`} placeholder={tracker === "linear" ? "A key like ENG-12, or words…" : "A key like APP-123, or words…"} value={query} autoComplete="off" spellCheck={false} onChange={(ev) => setQuery(ev.target.value)} />
      </label>
      {!query.trim() && <div className="menu-label">From your filter</div>}
      <div className="fly-list jira-list" role="listbox" aria-label={`${T.name} ${T.noun}s`}>
        {error && <div className="form-error" role="alert">{error}</div>}
        {issues === null && !error && <Skeleton label={`Asking ${T.name}…`} className="menu-skeleton"><Bone w="85%" /><Bone w="70%" /><Bone w="78%" /></Skeleton>}
        {issues?.length === 0 && !error && <div className="menu-tip">{query.trim() ? `No ${T.noun}s match.` : "Your filter matches nothing right now. Type a key or some words."}</div>}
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
