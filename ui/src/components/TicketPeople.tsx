// Whose tickets count when nobody is watching (Settings → Connectors, under Jira and under Linear).
// A trigger starts work on a ticket only when you or someone listed here wrote it, and a run nobody
// is watching is given only what you and they wrote (src/services/integrations/ticketpeople.service.ts).
// People are added by the tracker's own id for them, picked from what the tracker lists or from the
// tickets a trigger left alone; the camp takes an addition only on its own machine.

import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { Banner, Button, Field, Input, Tag, TagList } from "../parts/parts.tsx";
import { ask } from "./Confirm.tsx";
import { w as word } from "../utils/words.ts";

type Person = { id: string; name: string };
type Answer = { people: Person[]; me: Person | null; found: Person[]; problem?: string };

export function TicketPeople({ S, tracker, refresh }: { S: CampState; tracker: "jira" | "linear"; refresh: () => void }) {
  const name = tracker === "jira" ? "Jira" : "Linear", noun = tracker === "jira" ? "ticket" : "issue";
  const kept: Person[] = (tracker === "jira" ? S.jira?.people : S.linear?.people) ?? [];
  const [q, setQ] = useState("");
  const [me, setMe] = useState<Person | null>(null);
  const [found, setFound] = useState<Person[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function look(query: string) {
    setBusy(true); setError("");
    try {
      const r = await api<Answer>(`/api/${tracker}/people?q=${encodeURIComponent(query)}`);
      setMe(r.me); setFound(r.found);
      if (r.problem) setError(`${name} couldn't list people: ${r.problem}`);
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  useEffect(() => { void look(""); }, [tracker]); // eslint-disable-line react-hooks/exhaustive-deps

  async function add(p: Person) {
    if (!await ask({ title: `Let what ${p.name} writes in ${name} start work by itself?`,
      body: `A trigger will start work on ${noun}s ${p.name} creates, with nobody reading them first, and the ${word("crew")} will be given what they write. They're added by ${name}'s own id for them, so someone else taking the same name doesn't count.`, action: "Add" })) return;
    setError("");
    try { await api(`/api/${tracker}/people`, { add: p }); refresh(); } catch (e) { setError(errorText(e)); }
  }
  async function remove(p: Person) {
    setError("");
    try { await api(`/api/${tracker}/people`, { remove: p.id }); refresh(); } catch (e) { setError(errorText(e)); }
  }
  function find(ev: FormEvent) { ev.preventDefault(); void look(q.trim()); }

  const listed = new Set(kept.map((p) => p.id));
  // The people behind tickets a trigger left alone lately: the likeliest to add.
  const left = new Map<string, { who: string; on: string }>();
  for (const t of S.triggers ?? []) {
    if (t.kind !== tracker) continue;
    for (const o of t.outside ?? []) if (o.what === "ticket" && o.whoId && !listed.has(o.whoId) && !left.has(o.whoId)) left.set(o.whoId, { who: o.who, on: o.on });
  }
  const offered = (found ?? []).filter((p) => !listed.has(p.id));
  return (
    <div className="jira-filter" role="group" aria-label={`Whose ${noun}s count`}>
      <div className="section-label">Whose {noun}s count</div>
      <div className="meta">
        A trigger starts work on {tracker === "jira" ? "a ticket" : "an issue"} only when you or someone listed here created it, nobody else has edited its title or description, and whoever changed it as it came to match is listed too.
        When nobody is watching (a trigger's run, a scheduled job's), the {word("crew")} is given only what you and they wrote; everyone else's comments and files are counted and left out.
        You always count{me ? ` (${me.name})` : ""}. {kept.length ? "" : `Nobody else is listed, so only your own ${noun}s start work by themselves.`}
      </div>
      {kept.length > 0 && <TagList label={`People whose ${noun}s count`}>{kept.map((p) => <Tag key={p.id} onRemove={() => void remove(p)}>{p.name}</Tag>)}</TagList>}
      {left.size > 0 && <>
        <div className="meta">Left alone lately, written or changed by someone who isn't listed. Pick one to add them:</div>
        <TagList label="People behind what was left alone">{[...left].map(([id, o]) => <Tag key={id} title={`Add ${o.who}`} onClick={() => void add({ id, name: o.who })}>{`${o.who} (${o.on})`}</Tag>)}</TagList>
      </>}
      <form className="jira-filter-row" onSubmit={find} aria-label={`Find someone in ${name}`}>
        <Field label="Add someone">
          <Input aria-label={`Part of a name in ${name}`} value={q} placeholder="Part of their name" spellCheck={false} autoComplete="off" onChange={(ev) => setQ(ev.target.value)} />
        </Field>
        <Button type="submit" small disabled={busy}>{busy ? `Asking ${name}…` : "Find"}</Button>
      </form>
      {found && !error && (offered.length
        ? <TagList label={`People in ${name} to add`}>{offered.map((p) => <Tag key={p.id} title={`Add ${p.name}`} onClick={() => void add(p)}>{p.name}</Tag>)}</TagList>
        : <div className="meta" role="status">{found.length ? "Everyone found is already listed." : `${name} lists nobody${q.trim() ? " by that name" : ""}.`}</div>)}
      {error && <Banner tone="bad" title={error} />}
    </div>
  );
}
