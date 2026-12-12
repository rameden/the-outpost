// Jira on the page: linking your account (Settings → Connectors). The API token is typed here and
// sent to the camp once, to be checked with Jira and kept on your machine; it's never sent back to the page.

import { useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState, JiraStatus } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { ask } from "./Confirm.tsx";
import { say } from "../services/bus.service.ts";
import { JiraStandupBoard } from "./JiraStandupBoard.tsx";
import { JiraWriteBack } from "./JiraWriteBack.tsx";

import { w as word } from "../utils/words.ts";

// Where this machine keeps a linked account's API token, for the end of "kept in …". The camp
// says which (the keychain, the keyring, a file): a file means it found no credential store to use.
function tokenHome(j: JiraStatus | undefined): string {
  if (!j?.tokenPlace) return "this machine's credential store";
  return j.tokenStore === "file" ? `${j.tokenPlace} (this machine has no keychain the ${word("camp")} can use)` : j.tokenPlace;
}

export function JiraConnection({ S, refresh }: { S: CampState; refresh: () => void }) {
  const j = S.jira;
  const site = j?.siteUrl?.replace(/^https?:\/\//, "");
  const [siteUrl, setSiteUrl] = useState("");
  const [email, setEmail] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function connect(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true); setError("");
    try { await api<JiraStatus>("/api/jira", { siteUrl, email, apiToken }); setApiToken(""); refresh(); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  async function disconnect() {
    if (!await ask({ title: "Unlink Jira?", body: `The ${word("camp")} forgets the API token. Tickets already attached to conversations stay as they are.`, action: "Unlink", danger: true })) return;
    try { await api("/api/jira", { disconnect: true }); refresh(); } catch (e) { setError(errorText(e)); }
  }

  return (
    <div className="wiki-group">
      <h4>Jira</h4>
      <p>Link your Jira Cloud account to attach tickets to a message, and to let the {word("crew")} read a ticket or search. The {word("crew")} can only read, and only what your account can see. Nothing is written to Jira unless you turn on writing back below.</p>
      {j?.connected ? (
        <div className="card">
          <div className="card-top"><span className="who"><Icon name="link" /> {site}</span><span className="pill done">Linked</span></div>
          <div className="meta">{j.displayName ? `${j.displayName} · ` : ""}{j.email}</div>
          {j.source !== "environment" && (j.problem
            ? <div className="form-error" role="status">{j.problem}</div>
            : j.tokenPlace && <div className="meta">The API token is kept in {tokenHome(j)}.</div>)}
          {j.source === "environment"
            ? <div className="meta">Set with JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN where the {word("camp")} was started. Remove them there to unlink.</div>
            : <div className="card-actions"><button type="button" className="btn small danger" onClick={disconnect}>Unlink</button></div>}
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="meta">Which tickets are pulled in is set on the Tickets page. <button type="button" className="linkish" onClick={() => say({ do: "command", name: "tickets" })}>Open Tickets</button></div>
          <JiraStandupBoard S={S} refresh={refresh} />
          <JiraWriteBack S={S} refresh={refresh} />
        </div>
      ) : (
        <form className="card jira-form" onSubmit={connect}>
          {/* A link whose token can't be had (a locked keychain, a folder that was moved), or a token that wouldn't leave when Jira was unlinked. */}
          {j?.source === "saved" && <div className="meta">{j.displayName ? `${j.displayName} · ` : ""}{j.email} · {site}</div>}
          {j?.problem && <div className="form-error" role="status">{j.problem}</div>}
          <label className="field">Jira address
            <input aria-label="Jira address" placeholder="https://yourteam.atlassian.net" value={siteUrl} autoComplete="url" spellCheck={false} onChange={(ev) => setSiteUrl(ev.target.value)} />
          </label>
          <label className="field">Atlassian account email
            <input aria-label="Atlassian account email" type="email" placeholder="you@yourteam.com" value={email} autoComplete="email" onChange={(ev) => setEmail(ev.target.value)} />
          </label>
          <label className="field">API token
            <input aria-label="API token" type="password" value={apiToken} autoComplete="off" spellCheck={false} onChange={(ev) => setApiToken(ev.target.value)} />
            <span className="field-hint">Make one at <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noopener noreferrer">id.atlassian.com → Security → API tokens</a>.
              It's checked with Jira, then kept in {tokenHome(j)}. It's never sent back to this page or handed to the {word("crew")}.</span>
          </label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="card-actions">
            <button type="submit" className="btn small primary" disabled={busy || !siteUrl.trim() || !email.trim() || !apiToken.trim()}>{busy ? "Checking with Jira…" : "Link Jira"}</button>
            {j?.source === "saved" && <button type="button" className="btn small danger" onClick={disconnect}>Unlink</button>}
          </div>
        </form>
      )}
    </div>
  );
}
