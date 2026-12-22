// Linear on the page: linking your account (Settings → Connectors). The personal API key is typed
// here and sent to the camp once, to be checked with Linear and kept on your machine; it's never
// sent back to the page. Below the link: which issues are pulled in, and writing back.

import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState, LinearPull, LinearStatus } from "../types/camp.ts";
import { Banner, Button, Field, Input, Plate, PlateBody, Select, SettingsNote, SettingsSub, Stamp } from "../parts/parts.tsx";
import { ask } from "./Confirm.tsx";
import { JiraWriteBack } from "./JiraWriteBack.tsx";
import { TicketPeople } from "./TicketPeople.tsx";

import { w as word } from "../utils/words.ts";

// Where this machine keeps a linked account's API key, for the end of "kept in …". The camp
// says which (the keychain, the keyring, a file): a file means it found no credential store to use.
function keyHome(l: LinearStatus | undefined): string {
  if (!l?.tokenPlace) return "this machine's credential store";
  return l.tokenStore === "file" ? `${l.tokenPlace} (this machine has no keychain the ${word("camp")} can use)` : l.tokenPlace;
}

type Filter = LinearStatus["filter"];
// The assignee is "me", "anyone", "none" or a name or an email: the select covers the first three, the text the last.
const ASSIGNEES = ["me", "anyone", "none"] as const;
const isNamed = (a: string) => !(ASSIGNEES as readonly string[]).includes(a);

// Which issues are pulled in, for the whole camp: the Tickets page and the + menu's Linear issues
// show what this matches. Saving asks Linear first, so a filter that doesn't work is never kept.
export function LinearFilter({ kept, refresh }: { kept: Filter; refresh: () => void }) {
  const [f, setF] = useState<Filter>(kept);
  const [teams, setTeams] = useState<{ key: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<LinearPull | null>(null);
  useEffect(() => { setF(kept); }, [kept.team, kept.state, kept.assignee, kept.label]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api<{ teams: { key: string; name: string }[] }>("/api/linear/teams").then((r) => setTeams(r.teams), () => setTeams([])); }, []);
  const set = (patch: Partial<Filter>) => { setF((x) => ({ ...x, ...patch })); setSaved(null); setError(""); };
  const changed = (["team", "state", "assignee", "label"] as const).some((k) => f[k].trim() !== kept[k]);

  async function save(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true); setError("");
    try { setSaved(await api<LinearPull>("/api/linear/filter", f)); refresh(); }
    catch (e) { setSaved(null); setError(errorText(e)); }
    setBusy(false);
  }
  return (
    <form className="jira-filter" onSubmit={save} aria-label="Which Linear issues are pulled in">
      <div className="section-label">Which issues are pulled in</div>
      <div className="jira-filter-row">
        <Field label="Team">
          <Select aria-label="Team" value={f.team} onChange={(ev) => set({ team: ev.target.value })}>
            <option value="">Every team</option>
            {f.team && !teams.some((t) => t.key === f.team) && <option value={f.team}>{f.team}</option>}
            {teams.map((t) => <option key={t.key} value={t.key}>{t.name} ({t.key})</option>)}
          </Select>
        </Field>
        <Field label="State">
          <Input aria-label="State" value={f.state} placeholder="Not done" spellCheck={false} autoComplete="off" onChange={(ev) => set({ state: ev.target.value })} />
        </Field>
      </div>
      <div className="jira-filter-row">
        <Field label="Assigned to">
          <Select aria-label="Assigned to" value={isNamed(f.assignee) ? "someone" : f.assignee} onChange={(ev) => set({ assignee: ev.target.value === "someone" ? " " : ev.target.value })}>
            <option value="me">Me</option>
            <option value="anyone">Anyone</option>
            <option value="none">Unassigned</option>
            <option value="someone">Someone else</option>
          </Select>
        </Field>
        {isNamed(f.assignee) && (
          <Field label="Their name or email">
            <Input aria-label="Assignee name or email" value={f.assignee.trim()} spellCheck={false} autoComplete="off" onChange={(ev) => set({ assignee: ev.target.value || " " })} />
          </Field>
        )}
        <Field label="Label">
          <Input aria-label="Label" value={f.label} placeholder="Any" spellCheck={false} autoComplete="off" onChange={(ev) => set({ label: ev.target.value })} />
        </Field>
      </div>
      <div className="jira-filter-row">
        <Button type="submit" small variant="primary" disabled={busy || !changed || (isNamed(f.assignee) && !f.assignee.trim())} title="Linear runs it first; it's kept only if it works">{busy ? "Asking Linear…" : "Keep this filter"}</Button>
        {saved && !error && (
          <span className="meta" role="status">
            {saved.tickets.length ? `Kept. Matches ${saved.tickets.length}${saved.more ? "+" : ""} ${saved.tickets.length === 1 ? "issue" : "issues"}: ${saved.tickets.slice(0, 4).map((t) => t.key).join(", ")}${saved.tickets.length > 4 ? "…" : ""}` : "Kept. It matches no issues right now."}
          </span>
        )}
      </div>
      <div className="meta">Leave the state blank for everything not done, and the team for every team. {changed ? "You've changed it and not kept it yet." : "This is the filter in use."}</div>
      {error && <Banner tone="bad" title={error} />}
    </form>
  );
}

export function LinearConnection({ S, refresh }: { S: CampState; refresh: () => void }) {
  const l = S.linear;
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState("");

  async function connect(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true); setError("");
    try { await api<LinearStatus>("/api/linear", { apiKey }); setApiKey(""); refresh(); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  async function check() {
    setBusy(true); setError(""); setChecked("");
    try { setChecked((await api<LinearStatus & { checked: string }>("/api/linear", { check: true })).checked); refresh(); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  async function disconnect() {
    if (!await ask({ title: "Unlink Linear?", body: `The ${word("camp")} forgets the API key. Issues already attached to conversations stay as they are.`, action: "Unlink", danger: true })) return;
    try { await api("/api/linear", { disconnect: true }); setChecked(""); refresh(); } catch (e) { setError(errorText(e)); }
  }

  return (
    <div className="wiki-group">
      <SettingsSub>Linear</SettingsSub>
      <SettingsNote>Link your Linear account to attach issues to a message, and to let the {word("crew")} read an issue or search. The {word("crew")} can only read, and only what your account can see. Nothing is written to Linear unless you turn on writing back below.</SettingsNote>
      {l?.connected ? (
        <Plate className="rec" no="LINEAR" title={l.who?.organization ?? "Linear"} stamp={<Stamp tone="done">Linked</Stamp>}
          foot={<>
            <Button small disabled={busy} onClick={check}>{busy ? "Checking…" : "Check"}</Button>
            {l.source !== "environment" && <Button small variant="danger" onClick={disconnect}>Unlink</Button>}
          </>}>
          <PlateBody>
            <div className="meta">{l.who ? [l.who.name, l.who.email].filter(Boolean).join(" · ") : ""}</div>
            {l.source !== "environment" && (l.problem
              ? <Banner tone="wait" title={l.problem} />
              : l.tokenPlace && <div className="meta">The API key is kept in {keyHome(l)}.</div>)}
            {l.source === "environment" && <div className="meta">Set with LINEAR_API_KEY where the {word("camp")} was started. Remove it there to unlink.</div>}
            {checked && !error && <div className="meta" role="status">{checked}</div>}
            {error && <Banner tone="bad" title={error} />}
            <LinearFilter kept={l.filter} refresh={refresh} />
            <TicketPeople S={S} tracker="linear" refresh={refresh} />
            <JiraWriteBack S={S} refresh={refresh} tracker="linear" />
          </PlateBody>
        </Plate>
      ) : (
        <form className="rec-form" onSubmit={connect}>
          <Plate className="rec" no="LINEAR" title="Link Linear" stamp={<Stamp>Not linked</Stamp>}
            foot={<>
              <Button type="submit" small variant="primary" disabled={busy || !apiKey.trim()}>{busy ? "Checking with Linear…" : "Link Linear"}</Button>
              {l?.source === "saved" && <Button small variant="danger" onClick={disconnect}>Unlink</Button>}
            </>}>
            <PlateBody>
              {/* A link whose key can't be had (a locked keychain, a folder that was moved). */}
              {l?.problem && <Banner tone="wait" title={l.problem} />}
              <Field label="API key" hint={<>Make one in Linear under Settings → Account → Security &amp; access → Personal API keys. A read-only key is fine for reading; writing back needs write scope.
                It's checked with Linear, then kept in {keyHome(l)}. It's never sent back to this page or handed to the {word("crew")}.</>}>
                <Input aria-label="API key" type="password" value={apiKey} autoComplete="off" spellCheck={false} onChange={(ev) => setApiKey(ev.target.value)} />
              </Field>
              {error && <Banner tone="bad" title={error} />}
            </PlateBody>
          </Plate>
        </form>
      )}
    </div>
  );
}
