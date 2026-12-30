// Jira on the page: linking your account (Jira's card on Settings → Connectors, under its tile). The API token is
// typed here and sent to the camp once, to be checked with Jira and kept on your machine; it's never sent back to the page.

import { useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState, JiraStatus } from "../types/camp.ts";
import { Banner, Button, Field, Input, ProviderCard, SettingsActions } from "../parts/parts.tsx";
import { linked } from "./linked.ts";
import { ask } from "./Confirm.tsx";
import { say } from "../services/bus.service.ts";
import { JiraStandupBoard } from "./JiraStandupBoard.tsx";
import { JiraCrewWrite } from "./JiraCrewWrite.tsx";
import { JiraWriteBack } from "./JiraWriteBack.tsx";
import { TicketPeople } from "./TicketPeople.tsx";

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
    <ProviderCard name="Jira" {...linked(j)}
      note={<>Link your Jira Cloud account to attach tickets to a message, and to let the {word("crew")} read a ticket or search. The {word("crew")} reads only what your account can see. Nothing is written to Jira unless you turn on one of the two switches below.</>}>
      {j?.connected ? (
        <div className="conn-body">
          <div className="meta conn-who"><b>{site}</b><span>{`${j.displayName ? `${j.displayName} · ` : ""}${j.email ?? ""}`}</span></div>
          {j.source !== "environment" && (j.problem
            ? <Banner tone="wait" title={j.problem} />
            : j.tokenPlace && <div className="meta">The API token is kept in {tokenHome(j)}.</div>)}
          {error && <Banner tone="bad" title={error} />}
          {j.source === "environment"
            ? <div className="meta">Set with JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN where the {word("camp")} was started. Remove them there to unlink.</div>
            : <SettingsActions><Button small variant="danger" onClick={disconnect}>Unlink</Button></SettingsActions>}
          <div className="meta">Which tickets are pulled in is set on the Tickets page. <Button small variant="quiet" onClick={() => say({ do: "command", name: "tickets" })}>Open Tickets</Button></div>
          <TicketPeople S={S} tracker="jira" refresh={refresh} />
          <JiraStandupBoard S={S} refresh={refresh} />
          <JiraWriteBack S={S} refresh={refresh} />
          <JiraCrewWrite S={S} refresh={refresh} />
        </div>
      ) : (
        <form className="conn-body" onSubmit={connect}>
          {/* A link whose token can't be had (a locked keychain, a folder that was moved), or a token that wouldn't leave when Jira was unlinked. */}
          {j?.source === "saved" && <div className="meta">{j.displayName ? `${j.displayName} · ` : ""}{j.email} · {site}</div>}
          {j?.problem && <Banner tone="wait" title={j.problem} />}
          <Field label="Jira address">
            <Input aria-label="Jira address" placeholder="https://yourteam.atlassian.net" value={siteUrl} autoComplete="url" spellCheck={false} onChange={(ev) => setSiteUrl(ev.target.value)} />
          </Field>
          <Field label="Atlassian account email">
            <Input aria-label="Atlassian account email" type="email" placeholder="you@yourteam.com" value={email} autoComplete="email" onChange={(ev) => setEmail(ev.target.value)} />
          </Field>
          <Field label="API token" hint={<>Make one at <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noopener noreferrer">id.atlassian.com → Security → API tokens</a>.
            It's checked with Jira, then kept in {tokenHome(j)}. It's never sent back to this page or handed to the {word("crew")}.</>}>
            <Input aria-label="API token" type="password" value={apiToken} autoComplete="off" spellCheck={false} onChange={(ev) => setApiToken(ev.target.value)} />
          </Field>
          {error && <Banner tone="bad" title={error} />}
          <SettingsActions>
            <Button type="submit" small variant="primary" disabled={busy || !siteUrl.trim() || !email.trim() || !apiToken.trim()}>{busy ? "Checking with Jira…" : "Link Jira"}</Button>
            {j?.source === "saved" && <Button small variant="danger" onClick={disconnect}>Unlink</Button>}
          </SettingsActions>
        </form>
      )}
    </ProviderCard>
  );
}
