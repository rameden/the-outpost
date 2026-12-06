import { useEffect, useMemo, useRef, useState } from "react";
import { errorText } from "../services/api.service.ts";
import { cx, when } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import { loadNotes, titleOf, useNotes } from "../stores/notes.store.ts";
import type { CampState, TicketRef, OutpostTicket, TicketFrom, TicketStatus } from "../types/camp.ts";
import {
  STATUS_NAMES, STATUS_ORDER, closeTicket, createTicket, draftTicket, loadPlans, removeTicket, roughTicket, showTicket, turnIntoTickets, updateTicket, useTickets,
  type PlanSource, type TicketInput,
} from "../stores/tickets.store.ts";
import { Icon } from "./bits.tsx";
import { ask } from "./Confirm.tsx";
import type { TicketStart } from "./JiraPage.tsx";
import { TicketDebrief } from "./TicketDebrief.tsx";
import { Dialog } from "./Dialog.tsx";

import { w } from "../utils/words.ts";
import { outpostName } from "../config/outpost.ts";

// The ticket as Markdown, as it's copied out (the camp's own copy, attached to a message, is the same).
export function ticketMarkdown(t: OutpostTicket, projectName?: string): string {
  const facts = [`Status: ${STATUS_NAMES[t.status]}`, t.priority && `Priority: ${t.priority}`, projectName && `Project: ${projectName}`, t.labels.length && `Labels: ${t.labels.join(", ")}`].filter(Boolean).join(" · ");
  const criteria = t.criteria.length ? `## Acceptance criteria\n${t.criteria.map((c) => `- [ ] ${c}`).join("\n")}\n\n` : "";
  return `# ${t.key}: ${t.title}\n\n${facts}\n\n${criteria}${t.description ? `${t.description}\n` : ""}`;
}

// One Outpost ticket over the page: read it, move it along, change it, or pick it up.
// Drawn by the app for whichever ticket is showing (tickets.store.ts), new ones included.
export function OutpostTicketDialog({ S, onAttach, onStart, onOpenConversation }: {
  S: CampState; onAttach?: (issue: Pick<TicketRef, "key" | "summary">) => void; onStart?: (start: TicketStart) => void; onOpenConversation: (id: string) => void;
}) {
  const { tickets, showing } = useTickets();
  const fresh = showing && "fresh" in showing ? showing.fresh : null;
  const t = showing && "key" in showing ? tickets.find((x) => x.key === showing.key) : undefined;
  const [editing, setEditing] = useState(!!fresh);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const projects = S.history.projects.filter((p) => p.id !== "general");
  const nameOf = (id?: string) => (id ? projects.find((p) => p.id === id)?.name ?? id : undefined);
  if (!showing) return null;
  const gone = !fresh && !t;

  async function move(status: TicketStatus) {
    if (!t || t.status === status) return;
    setError("");
    try { await updateTicket(t.key, { status }); } catch (e) { setError(errorText(e)); }
  }
  async function remove() {
    if (!t || !await ask({ title: `Delete ${t.key}?`, body: `“${t.title}” is deleted for good, and its key isn't used again.`, action: "Delete ticket", danger: true })) return;
    try { await removeTicket(t.key); closeTicket(); } catch (e) { setError(errorText(e)); }
  }
  async function copy() {
    if (!t) return;
    try { await navigator.clipboard.writeText(ticketMarkdown(t, nameOf(t.project))); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard here */ }
  }
  async function save(input: TicketInput) {
    setBusy(true); setError("");
    try {
      if (t) { await updateTicket(t.key, input); setEditing(false); }
      else { const made = await createTicket(input); showTicket(made.key); setEditing(false); }
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  const worked = t ? S.history.conversations.filter((c) => c.ticket === t.key) : [];
  const title = t ? `${t.key}: ${t.title}` : "New ticket";
  return (
    <Dialog className="dialog file-view jira-ticket outpost-ticket" label={title} onClose={closeTicket}>
        <header className="file-head">
          {t ? <><span className="jira-key">{t.key}</span><b>{t.title}</b></> : <b>{gone ? "That ticket isn't there any more" : "New ticket"}</b>}
          {t && !editing && (
            <span className="ticket-moves" role="group" aria-label="Status">
              {STATUS_ORDER.map((s) => <button key={s} type="button" className={cx("jira-chip", t.status === s && "on")} aria-pressed={t.status === s} onClick={() => void move(s)}>{STATUS_NAMES[s]}</button>)}
            </span>
          )}
          <button type="button" className="hist-icon" aria-label="Close the ticket" title="Close (Esc)" onClick={closeTicket}>×</button>
        </header>
        {error && <div className="form-error" role="alert">{error}</div>}
        {gone ? <div className="file-body"><div className="meta">It was deleted, maybe in another tab.</div></div>
          : editing || !t ? (
            <TicketForm key={t?.key ?? "new"} start={t ?? fresh ?? {}} projects={projects} busy={busy} onSave={save}
              onCancel={() => (t ? setEditing(false) : closeTicket())} saveLabel={t ? "Save" : "File the ticket"} />
          ) : (
            <>
              <div className="file-body jira-body">
                <dl className="jira-facts">
                  {([["Status", STATUS_NAMES[t.status]], ["Priority", t.priority], ["Project", nameOf(t.project) ?? "None"], ["Filed", when(t.created)],
                    ["Started", t.started && when(t.started)], ["Done", t.done && when(t.done)]] as [string, string | undefined][])
                    .filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                </dl>
                {t.labels.length > 0 && <div className="jira-labels">{t.labels.map((l) => <span key={l} className="jira-label">{l}</span>)}</div>}
                {t.from && (
                  <div className="meta ticket-from">
                    {t.from.kind === "note" ? <>Made from your note <b>{t.from.title || "Untitled"}</b></>
                      : t.from.kind === "report" ? <>Made from the bug report <b>{t.from.title || "Untitled"}</b> (<code>{t.from.id}</code>, in the Browser panel's reports)</>
                      : <>Made from {t.from.kind === "plan" ? "a plan in" : "the conversation"} <button type="button" className="linkish" onClick={() => { closeTicket(); onOpenConversation(t.from!.id); }}>{t.from.title || "a conversation"}</button></>}
                  </div>
                )}
                <h3>Acceptance criteria{t.criteria.length ? ` (${t.criteria.length})` : ""}</h3>
                {t.criteria.length ? <ul className="jira-criteria">{t.criteria.map((c, i) => <li key={i}>{c}</li>)}</ul> : <div className="meta">None yet: say what done means, so the {w("crew")} can check its work against it.</div>}
                <h3>Description</h3>
                {t.description ? <Markdown text={t.description} /> : <div className="meta">No description.</div>}
                {worked.length > 0 && (
                  <>
                    <h3>Worked on in</h3>
                    <ul className="jira-children">
                      {worked.map((c) => (
                        <li key={c.id}><button type="button" onClick={() => { closeTicket(); onOpenConversation(c.id); }}>
                          <span className="jira-summary">{c.title}</span><span className="meta">{when(c.updated)}</span>
                        </button></li>
                      ))}
                    </ul>
                  </>
                )}
                {t.status === "done" && worked.length > 0 && <TicketDebrief ticketKey={t.key} stamp={tickets} />}
              </div>
              <div className="dialog-actions">
                <button type="button" className="hist-icon" aria-label="Delete this ticket" title="Delete this ticket" onClick={remove}><Icon name="trash" /></button>
                <button type="button" className="hist-icon" aria-label={copied ? "Copied" : "Copy the ticket"} title="Copy the ticket, as Markdown" onClick={copy}><Icon name={copied ? "check" : "copy"} /></button>
                <button type="button" className="btn ticket-edit" onClick={() => setEditing(true)}>Edit</button>
                {onAttach && <button type="button" className="btn" title="Attach this ticket to the message you're writing" onClick={() => { onAttach({ key: t.key, summary: t.title }); closeTicket(); }}>Attach to message</button>}
                {onStart && <button type="button" className="btn primary" title="Pick this ticket up: check what done means, say where and who, and start" onClick={() => { closeTicket(); onStart({ key: t.key, summary: t.title }); }}>Start work…</button>}
              </div>
            </>
          )}
    </Dialog>
  );
}

// Writing a ticket, new or one that's there: what it is, what done means, and the rest.
// A new one can start from one of your notes or a plan you were sent: the form fills at once from
// its text (roughTicket), then from the model's write-up of it, which changes only what you haven't.
type Fields = { title: string; criteria: string; description: string; labels: string; priority: string; project: string };
type StartSource = { text: string; kind: "note" | "plan"; title: string; project?: string; from: TicketFrom };
function TicketForm({ start, projects, busy, onSave, onCancel, saveLabel }: {
  start: TicketInput | OutpostTicket; projects: { id: string; name: string }[]; busy: boolean; onSave: (input: TicketInput) => void; onCancel: () => void; saveLabel: string;
}) {
  const list = (v: string | string[] | undefined, sep: string) => (Array.isArray(v) ? v.join(sep) : v ?? "");
  const [f, setF] = useState<Fields>({ title: start.title ?? "", criteria: list(start.criteria, "\n"), description: start.description ?? "",
    labels: list(start.labels, ", "), priority: start.priority ?? "", project: start.project ?? "" });
  const field = (k: keyof Fields) => (ev: { target: { value: string } }) => setF((x) => ({ ...x, [k]: ev.target.value }));
  const isNew = !("key" in start);
  const [from, setFrom] = useState<TicketFrom | undefined>(isNew ? start.from : undefined);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const submit = () => onSave({ ...f, priority: f.priority || null, project: f.project || null, ...(from ? { from } : {}) });

  // What a new ticket can start from: your notes, and the plans ready to start.
  const { notes, loaded: notesLoaded } = useNotes();
  const [plans, setPlans] = useState<PlanSource[] | null>(null);
  useEffect(() => {
    if (!isNew) return;
    if (!notesLoaded) void loadNotes();
    let gone = false;
    loadPlans().then((p) => { if (!gone) setPlans(p); }, () => { if (!gone) setPlans([]); });
    return () => { gone = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const shownNotes = useMemo(() => notes.filter((n) => n.title.trim() || n.text.trim()).sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 40), [notes]);
  const [picked, setPicked] = useState("");
  const [source, setSource] = useState<StartSource | null>(null);
  // How the filling went: writing (the model's at it), written, kept (from the ticket on the note), or what went wrong.
  const [fill, setFill] = useState<{ state: "writing" | "written" | "kept" | "failed"; error?: string } | null>(null);
  const filled = useRef<Partial<Fields>>({}); // what was last put in each field, to tell your changes from ours
  const asking = useRef(0);
  const now = useRef(f);
  now.current = f;
  function put(next: Partial<Fields>, keepYours: boolean) {
    const out = { ...now.current };
    for (const [k, v] of Object.entries(next) as [keyof Fields, string][]) {
      if (keepYours && out[k] !== (filled.current[k] ?? "")) continue; // changed since it was filled in: it's yours
      out[k] = v; filled.current[k] = v;
    }
    now.current = out;
    setF(out);
  }
  async function write(src: StartSource) {
    const n = ++asking.current;
    setFill({ state: "writing" });
    try {
      const d = await draftTicket(src.text, src.kind, src.title, src.project);
      if (n !== asking.current) return;
      put({ title: d.title, criteria: d.criteria.join("\n"), description: d.description, ...(d.priority ? { priority: d.priority } : {}), ...(d.labels?.length ? { labels: d.labels.join(", ") } : {}) }, true);
      setFill({ state: "written" });
    } catch (e) { if (n === asking.current) setFill({ state: "failed", error: errorText(e) }); }
  }
  function choose(value: string) {
    setPicked(value);
    asking.current++;
    const [kind, id] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
    let src: StartSource | null = null;
    if (kind === "note") {
      const n = notes.find((x) => x.id === id);
      if (n) src = { text: [n.title.trim(), n.text.trim()].filter(Boolean).join("\n\n"), kind: "note", title: titleOf(n), project: n.idea?.project, from: { kind: "note", id: n.id, title: titleOf(n) } };
    } else if (kind === "plan") {
      const p = plans?.find((x) => x.id === id);
      if (p) src = { text: p.body, kind: "plan", title: p.conversationTitle, project: p.project, from: { kind: "plan", id: p.conversation, title: p.conversationTitle } };
    }
    setSource(src); setFrom(src?.from ?? (isNew ? start.from : undefined));
    if (!src) { setFill(null); return; }
    const project = src.project && projects.some((p) => p.id === src.project) ? { project: src.project } : {};
    // A note the Scout already wrote up as a ticket (from the project's code) is used as it is.
    const kept = src.kind === "note" ? notes.find((x) => x.id === id)?.ticket : undefined;
    if (kept && !kept.stale) {
      filled.current = {};
      put({ title: kept.title, criteria: kept.criteria.join("\n"), description: kept.description, ...project }, false);
      setFill({ state: "kept" });
      return;
    }
    const r = roughTicket(src.text, src.title);
    filled.current = {};
    put({ title: r.title, criteria: r.criteria.join("\n"), description: r.description, ...project }, false);
    void write(src);
  }
  const split = () => { if (!source) return; closeTicket(); turnIntoTickets({ text: source.text, kind: source.kind, title: source.title, project: source.project, from: source.from }); };
  const what = source?.kind === "plan" ? "plan" : "note";
  const offer = isNew && (shownNotes.length > 0 || !!plans?.length);

  return (
    <form className="ticket-form" onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
      <div className="file-body">
        {offer && (
          <div className="ticket-start">
            <label className="field"><span>Start from <small>one of your notes or a plan ready to start: {outpostName()} fills in what it can</small></span>
              <select value={picked} onChange={(ev) => choose(ev.target.value)}>
                <option value="">Nothing: write it from scratch</option>
                {shownNotes.length > 0 && <optgroup label="Your notes">{shownNotes.map((n) => <option key={n.id} value={`note:${n.id}`}>{titleOf(n)} · {when(n.updated)}</option>)}</optgroup>}
                {!!plans?.length && <optgroup label="Plans ready to start">{plans.map((p) => <option key={p.id} value={`plan:${p.id}`}>{p.conversationTitle} · approved {when(p.time)}</option>)}</optgroup>}
              </select>
            </label>
            {fill && (
              <div className="meta ticket-fill" role="status">
                {fill.state === "writing" ? <>Filled in from the {what}’s text; {outpostName()} is writing the rest…</>
                  : fill.state === "written" ? <>Written up from the {what}. Check it over: anything you change is yours.</>
                  : fill.state === "kept" ? <>From the ticket written up on this note.</>
                  : <span title={fill.error}>Filled in from the {what}’s text only: {outpostName()} couldn’t write the rest just now. <button type="button" className="linkish" onClick={() => source && void write(source)}>Try again</button></span>}
                {source && <> <button type="button" className="linkish" title={`Split the ${what} into several tickets, and choose which to file`} onClick={split}>Make several tickets of it instead</button></>}
              </div>
            )}
          </div>
        )}
        <label className="field"><span>Title</span>
          <input ref={first} required maxLength={200} placeholder="The thing to build, in a few words" value={f.title} onChange={field("title")} />
        </label>
        <div className="ticket-form-row">
          <label className="field"><span>Priority</span>
            <select value={f.priority} onChange={field("priority")}>
              <option value="">None</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
            </select>
          </label>
          <label className="field"><span>Project</span>
            <select value={f.project} onChange={field("project")}>
              <option value="">None</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="field ticket-labels"><span>Labels</span>
            <input placeholder="ui, onboarding" value={f.labels} onChange={field("labels")} />
          </label>
        </div>
        <label className="field"><span>Acceptance criteria <small>one per line</small></span>
          <textarea rows={4} placeholder={"It follows the system's light or dark setting\nIt can be forced on in Settings"} value={f.criteria} onChange={field("criteria")} />
        </label>
        <label className="field"><span>Description <small>Markdown</small></span>
          <textarea rows={7} placeholder="Why it's wanted, what's known, links…" value={f.description} onChange={field("description")} />
        </label>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy || !f.title.trim()}>{busy ? "Saving…" : saveLabel}</button>
      </div>
    </form>
  );
}
