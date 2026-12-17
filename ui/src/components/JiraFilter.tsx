import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { JiraPull } from "../types/camp.ts";
import { Button, Input, Select } from "../parts/parts.tsx";

// The usual filters. The first is where the camp starts.
export const JIRA_PRESETS: { name: string; jql: string }[] = [
  { name: "Assigned to me, not done", jql: "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC" },
  { name: "Assigned to me, in progress", jql: 'assignee = currentUser() AND statusCategory = "In Progress" ORDER BY updated DESC' },
  { name: "Reported by me, not done", jql: "reporter = currentUser() AND statusCategory != Done ORDER BY updated DESC" },
  { name: "Mine or watched, changed this week", jql: "(assignee = currentUser() OR watcher = currentUser()) AND updated >= -7d ORDER BY updated DESC" },
  { name: "Looked at lately", jql: "issue in issueHistory() ORDER BY lastViewed DESC" },
];
export const filterName = (jql: string) => JIRA_PRESETS.find((p) => p.jql === jql.trim())?.name ?? null;

// Which tickets are pulled in, for the whole camp: the Jira page shows what this matches, and so
// does the + menu's Jira tickets before you type. It's Jira's own query language (JQL): pick a
// usual one or write your own, try it to see what it matches, and keep it.
export function JiraFilter({ kept, refresh }: { kept: string; refresh: () => void }) {
  const [jql, setJql] = useState(kept);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState<JiraPull | null>(null);
  useEffect(() => { setJql(kept); }, [kept]);
  const changed = jql.trim() !== kept;

  async function ask(query: string, keep: boolean) {
    setBusy(true); setError("");
    try {
      const r = keep ? await api<JiraPull>("/api/jira/filter", { jql: query }) : await api<JiraPull>(`/api/jira/tickets?jql=${encodeURIComponent(query)}`);
      setTried(r);
      if (keep) refresh();
    } catch (e) { setTried(null); setError(errorText(e)); }
    setBusy(false);
  }
  const run = (ev: FormEvent) => { ev.preventDefault(); if (jql.trim()) void ask(jql.trim(), false); };

  return (
    <form className="jira-filter" onSubmit={run} aria-label="Which tickets are pulled in">
      <div className="section-label">Which tickets are pulled in</div>
      <div className="jira-filter-row">
        <Select aria-label="A usual filter" value={filterName(jql) ? jql.trim() : ""} onChange={(ev) => { if (ev.target.value) { setJql(ev.target.value); setTried(null); setError(""); } }}>
          {!filterName(jql) && <option value="">Your own filter</option>}
          {JIRA_PRESETS.map((p) => <option key={p.name} value={p.jql}>{p.name}</option>)}
        </Select>
        <Input aria-label="Filter (JQL)" className="jira-jql" value={jql} spellCheck={false} autoComplete="off" placeholder='project = APP AND status = "In Progress"'
          onChange={(ev) => { setJql(ev.target.value); setTried(null); setError(""); }} />
      </div>
      <div className="jira-filter-row">
        <Button type="submit" small disabled={busy || !jql.trim()} title="See what this filter matches, without keeping it">{busy ? "Asking Jira…" : "Try it"}</Button>
        <Button small variant="primary" disabled={busy || !changed || !jql.trim()} title="Make this the filter from now on, everywhere tickets are pulled in" onClick={() => ask(jql.trim(), true)}>Keep this filter</Button>
        {tried && !error && (
          <span className="meta" role="status">
            {tried.tickets.length ? `Matches ${tried.tickets.length}${tried.more ? "+" : ""} ${tried.tickets.length === 1 ? "ticket" : "tickets"}: ${tried.tickets.slice(0, 4).map((t) => t.key).join(", ")}${tried.tickets.length > 4 ? "…" : ""}` : "Matches no tickets right now."}
            {tried.saved === tried.jql ? " Kept." : ""}
          </span>
        )}
      </div>
      <div className="field-hint">Written in Jira's query language (JQL). It decides what the Jira page lists and what the + menu's Jira tickets offers before you type. {changed ? "You've changed it and not kept it yet." : "This is the filter in use."}</div>
      {error && <div className="form-error" role="alert">{error}</div>}
    </form>
  );
}
