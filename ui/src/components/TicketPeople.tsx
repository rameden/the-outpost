// Whose tickets count when nobody is watching (Settings → Connectors, under Jira and under Linear).
// A trigger starts work on a ticket only when you or someone listed here wrote it, and a run nobody
// is watching is given only what you and they wrote (src/services/integrations/ticketpeople.service.ts).
// People are added by the tracker's own id for them, picked from what the tracker lists or from the
// tickets a trigger left alone; the camp takes an addition only on its own machine. A name is the
// account's own to choose, so beside every name is something that isn't: the email the tracker has
// for the account, or its id, and whether it's an app's, a customer's or a guest's. Before someone
// is added from a ticket that was left alone, the tracker is asked what it says of that id now.

import { useEffect, useState, type FormEvent } from "react";
import { api, errorText } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { Banner, Button, Field, Input, Tag, TagList } from "../parts/parts.tsx";
import { ask } from "./Confirm.tsx";
import { w as word } from "../utils/words.ts";

type Person = { id: string; name: string; email?: string; kind?: "app" | "customer" | "guest" };
type Answer = { people: Person[]; me: Person | null; found: Person[]; problem?: string };
const KIND = { app: "app", customer: "customer", guest: "guest" } as const;
// What an account didn't choose, to tell it from another with the same name.
const beside = (p: Person) => `${p.kind ? `${KIND[p.kind]}, ` : ""}${p.email || `id ${p.id}`}`;
const label = (p: Person) => `${p.name} · ${beside(p)}`;
const sameName = (a: Person, b: Person) => a.id !== b.id && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

export function TicketPeople({ S, tracker, refresh }: { S: CampState; tracker: "jira" | "linear"; refresh: () => void }) {
  const name = tracker === "jira" ? "Jira" : "Linear", noun = tracker === "jira" ? "ticket" : "issue";
  const kept: Person[] = S.ticketPeople?.[tracker] ?? [];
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

  // left: the ticket that was left alone, when that's where this person was picked from. All that's
  // known of them then is the name the ticket showed, which they chose: the tracker is asked first.
  async function add(picked: Person, left?: string) {
    setError("");
    let p = picked, asked = true;
    if (left) {
      const said = await api<{ person: Person | null }>(`/api/${tracker}/people?id=${encodeURIComponent(picked.id)}`).then((r) => r.person, () => null);
      if (said?.id === picked.id) p = said; else asked = false;
    }
    const facts = [
      asked ? `${name} says of this account: ${p.name}, ${p.email || "no email shown"}, id ${p.id}.`
        : `${name} couldn't be asked about this account. All that's known is the name the ${noun} showed (${picked.name}), which the account chose, and ${name}'s id for it: ${picked.id}. Check that id against their profile in ${name} before adding.`,
      ...kept.filter((k) => sameName(k, p)).map((k) => `This is not the ${k.name} already on your list (${beside(k)}): it's another account with the same name.`),
      ...(me && sameName(me, p) ? ["This is not you: it's another account using your name."] : []),
      ...(found ?? []).filter((f) => sameName(f, p) && !listed.has(f.id)).map((f) => `${name} has another account called ${f.name} (${beside(f)}). Be sure which one this is.`),
      ...(p.kind === "app" ? [`It's an app or automation account. It passes on whatever it's fed: what anyone can get it to write would start work as if one of your people wrote it.`] : []),
      ...(p.kind === "customer" ? ["It's a customer account, from outside your organisation."] : []),
      ...(p.kind === "guest" ? ["It's a guest account, from outside your workspace."] : []),
      ...(left ? [`${left} was left alone and stays that way: adding them doesn't start it. Ask for it yourself if you want the work.`] : []),
    ];
    if (!await ask({ title: `Let what ${p.name} writes in ${name} start work by itself?`,
      body: `A trigger will start work on ${noun}s ${p.name} creates, with nobody reading them first, and the ${word("crew")} will be given what they write. They're added by ${name}'s own id for them, not by name: a name is the account's own to choose.`,
      more: <ul>{facts.map((f) => <li key={f}>{f}</li>)}</ul>, action: "Add" })) return;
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
      <div className="meta">
        Whose {tracker === "jira" ? "a ticket" : "an issue"} is goes by who {name} says created it. One made in your name or a listed person's by something else (a mail handler, an automation rule, a copy of someone else's {noun}, one made from a chat message) counts as theirs, whoever's words are in it. If this connection uses a bot's {tracker === "jira" ? "token" : "key"}, the bot is "you".
      </div>
      {kept.length > 0 && <TagList label={`People whose ${noun}s count`}>{kept.map((p) => <Tag key={p.id} title={`${name}'s id for them: ${p.id}`} onRemove={() => void remove(p)}>{label(p)}</Tag>)}</TagList>}
      {left.size > 0 && <>
        <div className="meta">Left alone lately, written or changed by someone who isn't listed. The name is the one the {noun} showed, which the account chose; {name} is asked who it is before you add them:</div>
        <TagList label="People behind what was left alone">{[...left].map(([id, o]) => <Tag key={id} title={`Add ${o.who}`} onClick={() => void add({ id, name: o.who }, o.on)}>{`${o.who} (${o.on}) · id ${id}`}</Tag>)}</TagList>
      </>}
      <form className="jira-filter-row" onSubmit={find} aria-label={`Find someone in ${name}`}>
        <Field label="Add someone">
          <Input aria-label={`Part of a name in ${name}`} value={q} placeholder="Part of their name" spellCheck={false} autoComplete="off" onChange={(ev) => setQ(ev.target.value)} />
        </Field>
        <Button type="submit" small disabled={busy}>{busy ? `Asking ${name}…` : "Find"}</Button>
      </form>
      {found && !error && (offered.length
        ? <TagList label={`People in ${name} to add`}>{offered.map((p) => <Tag key={p.id} title={`Add ${p.name}`} onClick={() => void add(p)}>{label(p)}</Tag>)}</TagList>
        : <div className="meta" role="status">{found.length ? "Everyone found is already listed." : `${name} lists nobody${q.trim() ? " by that name" : ""}.`}</div>)}
      {error && <Banner tone="bad" title={error} />}
    </div>
  );
}
