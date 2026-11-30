// The Tickets page: Mae's own tickets, for work that isn't tracked in Jira, and (when Jira is
// connected) the tickets the camp's Jira filter pulls in, as one set of cards. An Outpost ticket
// carries Mae's mark; the Mae / Jira chips narrow the page to one or the other.
//
// Outpost tickets: starting work on one moves it to In progress, and its pull request merging moves
// it to Done; you can move it either way yourself, and delete one from its card (the bin, or the
// Delete key), after saying yes. An Outpost ticket opens over whatever page you're
// on (MaeTicketDialog.tsx), so a note that was filed as one can open it too. Notes and plans become
// tickets through DraftTicketsDialog.tsx: the small model splits the text into pieces of work, and
// you choose which to file.
//
// Jira tickets: which ones is one setting for the whole camp, kept with the Jira account under
// Settings → Connectors; the page says which filter is in use and links there. Narrowing what's
// on the page never asks Jira again. A Jira card opens the whole ticket (JiraTicket.tsx), and
// the cards can be grouped under their epics. Nothing here writes to Jira.

import { KeptNote } from "./KeptNote.tsx";
import { useEffect, useMemo, useState } from "react";
import { errorText, storeGet, storeSet } from "../services/api.service.ts";
import { cx, leadName, when } from "../utils/format.ts";
import { Presence } from "./Presence.tsx";
import type { CampState, JiraCard, JiraPull, JiraRef, MaeTicket, TicketStatus } from "../types/camp.ts";
import { STATUS_NAMES, STATUS_ORDER, loadTickets, newTicket, removeTicket, showTicket, updateTicket, useTickets } from "../stores/tickets.store.ts";
import { ask } from "./Confirm.tsx";
import { Icon } from "./bits.tsx";
import { useCached } from "../services/cache.service.ts";
import { Bone, Lines, Skeleton } from "./Skeleton.tsx";
import { JiraFilter, filterName } from "./JiraFilter.tsx";
import { JiraTicket, pillOf, type TicketStart } from "./JiraPage.tsx";
import { MaeMark } from "./MaeLogo.tsx";

import { w } from "../utils/words.ts";
import { quietFor } from "../../../src/shared/ticketstate.ts";
const DONE_SHOWN = 12; // The Outpost's Done grows for ever: the latest few, and the rest on asking
const SOURCE_KEY = "camp-tickets-source";
const EPIC_KEY = "camp-jira-by-epic";
// What's being worked on first, then what's waiting, then what's done; each kind keeps its own order within.
const RANK: Record<TicketStatus, number> = { doing: 0, todo: 1, done: 2 };

// One card on the page, whichever kind of ticket it is.
type Card =
  | { source: "mae"; key: string; title: string; group: TicketStatus; labels: string[]; text: string; mae: MaeTicket }
  | { source: "jira"; key: string; title: string; group: TicketStatus; labels: string[]; text: string; jira: JiraCard };
type Source = "" | "mae" | "jira";

// onAttach: put a ticket on the message being written. refresh: re-read the camp's state after the
// Jira filter is kept (the filter is set here; the connection itself is Settings → Connectors). onStart: pick a ticket up (the kickoff stepper, on that
// ticket). onKickoff: the stepper from its first step.
type PageProps = {
  S: CampState;
  onAttach: (issue: Pick<JiraRef, "key" | "summary">) => void;
  refresh: () => void;
  openKey?: string | null; // a Jira ticket to open on arriving (picked in the command palette)
  onOpened?: () => void;
  onStart: (start: TicketStart) => void;
  onKickoff?: () => void;
};

export function TicketsPage({ S, onAttach, refresh, openKey, onOpened, onStart, onKickoff }: PageProps) {
  const jiraOn = !!S.jira?.connected;
  const { tickets: mae, loaded, error: maeError } = useTickets();
  useEffect(() => { if (!loaded) void loadTickets(); }, [loaded]);

  // Ask Jira for what the filter matches: on arriving, when the filter is changed in Settings, and on Refresh.
  // What it matched last is kept (under the filter it was for), shown at once and asked for again behind it.
  const filter = S.jira?.filter ?? "";
  const { data, at, error: jiraError, refreshing: busy, refetch: load } = useCached<JiraPull>(jiraOn ? "/api/jira/tickets" : null, { key: `/api/jira/tickets#${filter}` });
  const pull = data ?? null;

  const [words, setWords] = useState("");       // narrowing what's on the page
  const [source, setSourceNow] = useState<Source>(() => { const s = storeGet(SOURCE_KEY); return s === "mae" || s === "jira" ? s : ""; });
  const setSource = (s: Source) => { setSourceNow(s); storeSet(SOURCE_KEY, s); };
  const [group, setGroup] = useState<TicketStatus | "">("");
  const [type, setType] = useState("");         // Jira's issue types: Outpost tickets have none
  const [epic, setEpic] = useState("");          // an epic's key, or "none" for tickets in no epic
  const [project, setProject] = useState("");    // the camp's projects: Jira tickets are in none
  const [byEpic, setByEpic] = useState(() => storeGet(EPIC_KEY) === "1");
  const [allDone, setAllDone] = useState(false);
  const [editFilter, setEditFilter] = useState(false);
  const [moved, setMoved] = useState(""); // said aloud to a screen reader after a card is moved or deleted
  const [open, setOpen] = useState<string | null>(null); // the Jira ticket open over the page
  useEffect(() => { if (openKey) { setOpen(openKey); onOpened?.(); } }, [openKey, onOpened]);
  const projects = S.history.projects.filter((p) => p.id !== "general");
  const nameOf = (id?: string) => (id ? projects.find((p) => p.id === id)?.name ?? id : undefined);

  const jira = useMemo(() => (jiraOn ? pull?.tickets ?? [] : []), [jiraOn, pull]);
  const all = useMemo<Card[]>(() => {
    const ours: Card[] = mae.map((t) => ({ source: "mae", key: t.key, title: t.title, group: t.status, labels: t.labels, mae: t,
      text: `${t.key} ${t.title} ${t.labels.join(" ")} ${t.priority ?? ""} ${t.description} mae` }));
    const theirs: Card[] = jira.map((t) => ({ source: "jira", key: t.key, title: t.summary, group: t.group, labels: t.labels, jira: t,
      text: `${t.key} ${t.summary} ${t.assignee ?? ""} ${t.labels.join(" ")} ${t.status ?? ""} ${t.epic?.key ?? ""} ${t.epic?.summary ?? ""} jira` }));
    return [...ours, ...theirs].sort((a, b) => RANK[a.group] - RANK[b.group]);
  }, [mae, jira]);
  const types = useMemo(() => [...new Set(jira.map((t) => t.type).filter((t): t is string => !!t))].sort(), [jira]);
  // The epics the Jira tickets on the page are in, the busiest first.
  const epics = useMemo(() => {
    const by = new Map<string, { key: string; summary: string; type: string | null; n: number }>();
    for (const t of jira) if (t.epic) by.set(t.epic.key, { ...t.epic, n: (by.get(t.epic.key)?.n ?? 0) + 1 });
    return [...by.values()].sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  }, [jira]);

  // A filter a ticket has nothing for leaves it out: a type or an epic means Jira's, a project means Mae's.
  const fits = (c: Card) => {
    if (type && (c.source !== "jira" || c.jira.type !== type)) return false;
    if (epic && (c.source !== "jira" || (epic === "none" ? !!c.jira.epic : c.jira.epic?.key !== epic))) return false;
    if (project && (c.source !== "mae" || (project === "none" ? !!c.mae.project : c.mae.project !== project))) return false;
    const w = words.toLowerCase().split(/\s+/).filter(Boolean);
    return w.every((x) => c.text.toLowerCase().includes(x));
  };
  const whose = all.filter((c) => !source || c.source === source);
  const counts = { todo: 0, doing: 0, done: 0 }; // what the status chips count: whose they are, and nothing narrower
  for (const c of whose) counts[c.group]++;
  const shown = whose.filter((c) => fits(c) && (!group || c.group === group));
  const narrowed = !!(words.trim() || group || type || epic || project);
  // Done Outpost tickets pile up: unless Done is asked for, the latest few.
  const doneMae = shown.flatMap((c) => (c.source === "mae" && c.group === "done" ? [c.mae] : []));
  const cut = !allDone && group !== "done" && doneMae.length > DONE_SHOWN;
  const kept = cut ? new Set(doneMae.sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, DONE_SHOWN).map((t) => t.key)) : null;
  const drawn = kept ? shown.filter((c) => c.source !== "mae" || c.group !== "done" || kept.has(c.key)) : shown;

  // Grouped: one section per epic, then the tickets that are in none (Mae's among them).
  const grouped = byEpic && epics.length > 0 && source !== "mae";
  type Section = { epic: (typeof epics)[number] | null; list: Card[]; titled: boolean };
  let sections: Section[] = [{ epic: null, list: drawn, titled: false }];
  if (grouped) {
    const loose = drawn.filter((c) => c.source === "mae" || !c.jira.epic);
    sections = epics.map((e) => ({ epic: e, list: drawn.filter((c) => c.source === "jira" && c.jira.epic?.key === e.key), titled: true })).filter((x) => x.list.length);
    if (loose.length) sections.push({ epic: null, list: loose, titled: true });
  }
  // Deleting an Outpost ticket from its card, once you've said yes. Focus goes on to the card that
  // takes its place (or the one before, if it was the last), so the keyboard isn't left nowhere.
  const remove = async (card: Extract<Card, { source: "mae" }>) => {
    if (!await ask({ title: `Delete ${card.key}?`, body: `“${card.title}” is deleted for good, and its key isn't used again.`, action: "Delete ticket", danger: true })) return;
    const list = [...document.querySelectorAll<HTMLElement>(".tickets-page .jira-card")];
    const at = list.findIndex((c) => c.dataset.key === card.key);
    const after = list[at + 1]?.dataset.key ?? list[at - 1]?.dataset.key;
    try {
      await removeTicket(card.key);
      setMoved(`${card.key} deleted`);
      if (after) document.querySelector<HTMLElement>(`.tickets-page .jira-card[data-key="${after}"]`)?.focus();
    } catch (e) { setMoved(errorText(e)); }
  };
  // Keyboard on the board: the arrows walk the cards (up and down to the nearest card in the next row),
  // Shift+Left / Shift+Right move an Outpost ticket back or on a state, and Delete (or Backspace)
  // deletes one, asking first. Enter opens a card (it's a button).
  const WORKFLOW: TicketStatus[] = ["todo", "doing", "done"];
  const onBoardKey = (ev: React.KeyboardEvent<HTMLElement>) => {
    const k = ev.key;
    const el = (ev.target as HTMLElement).closest<HTMLElement>(".jira-card");
    if (!el) return;
    if ((k === "Delete" || k === "Backspace") && !ev.shiftKey && !ev.altKey && !ev.metaKey && !ev.ctrlKey) {
      const card = drawn.find((c) => c.key === el.dataset.key);
      if (card?.source !== "mae") return;
      ev.preventDefault();
      void remove(card);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(k)) return;
    if (ev.shiftKey && (k === "ArrowLeft" || k === "ArrowRight")) {
      const card = drawn.find((c) => c.key === el.dataset.key);
      if (card?.source !== "mae") return;
      ev.preventDefault();
      const to = WORKFLOW[WORKFLOW.indexOf(card.group) + (k === "ArrowRight" ? 1 : -1)];
      if (!to) { setMoved(`${card.key} is already ${k === "ArrowRight" ? "at the last state" : "at the first state"}`); return; }
      updateTicket(card.key, { status: to }).then(() => setMoved(`${card.key} moved to ${STATUS_NAMES[to]}`), (e) => setMoved(errorText(e)));
      return;
    }
    const cardsNow = [...(ev.currentTarget.closest(".tickets-page") ?? document).querySelectorAll<HTMLElement>(".jira-card")];
    const at = cardsNow.indexOf(el);
    let next: HTMLElement | undefined;
    if (k === "ArrowRight") next = cardsNow[at + 1];
    else if (k === "ArrowLeft") next = cardsNow[at - 1];
    else {
      const me = el.getBoundingClientRect();
      const rows = cardsNow.map((c) => ({ c, r: c.getBoundingClientRect() })).filter(({ r }) => (k === "ArrowDown" ? r.top > me.top + 4 : r.top < me.top - 4));
      if (k === "ArrowUp") rows.reverse();
      const row = rows[0]?.r.top;
      next = rows.filter(({ r }) => Math.abs(r.top - row) < 4).sort((a, b) => Math.abs(a.r.left - me.left) - Math.abs(b.r.left - me.left))[0]?.c;
    }
    if (next) { ev.preventDefault(); next.focus(); }
  };
  const clear = () => { setWords(""); setGroup(""); setType(""); setEpic(""); setProject(""); setSource(""); };

  const maeCount = all.filter((c) => c.source === "mae").length;
  const jiraCount = all.length - maeCount;
  const jiraShown = jiraOn && source !== "mae";
  const nothing = loaded && !maeCount && (!jiraOn || (pull && !jiraCount));
  return (
    <div className="feed proj-page jira-page tickets-page">
      <header className="proj-head">
        <div>
          <h2>Tickets</h2>
          <div className="meta">The Outpost's own tickets, for work that isn't in Jira: starting work on one moves it to In progress, and its pull request merging moves it to Done.</div>
          {jiraOn && <div className="meta">Jira: {S.jira?.siteUrl?.replace(/^https?:\/\//, "")}{S.jira?.displayName ? ` · ${S.jira.displayName}` : ""} · {(() => {
            const jw = S.settings?.jiraWrite;
            const at = ([["start", "started"], ["review", "ready to look over"], ["pr", "pull request opened"], ["merged", "merged"]] as const).filter(([m]) => jw?.moments?.[m] !== false).map(([, said]) => said);
            return jw?.on && at.length ? `the ${w("camp")} comments on a ticket as its work moves along (${at.join(", ")}).` : "read-only: nothing here changes a ticket.";
          })()}</div>}
        </div>
        <div className="proj-actions">
          {onKickoff && <button type="button" className="btn small" title="Pick up a ticket: choose it, check its details, say where and who, and start" onClick={onKickoff}>Start a ticket…</button>}
          {jiraOn && <button type="button" className="btn small" disabled={busy} title="Ask Jira again" onClick={() => load()}>{busy ? "Asking Jira…" : "Refresh"}</button>}
          <button type="button" className="btn small primary" onClick={() => newTicket(project && project !== "none" ? { project } : {})}><Icon name="plus" /> New ticket</button>
        </div>
      </header>

      {jiraShown && (
        <div className="proj-about jira-using">
          <span><span className="section-label">Jira shows</span> {filterName(filter) ?? <code>{filter}</code>}</span>
          <button type="button" className="linkish" aria-expanded={editFilter} aria-controls="jira-filter-box" title={`Which tickets are pulled in is a setting for the whole ${w("camp")}, kept with the Jira account`} onClick={() => setEditFilter((on) => !on)}>{editFilter ? "Hide the filter" : "Change the filter"}</button>
        </div>
      )}
      {jiraShown && editFilter && <div id="jira-filter-box" className="proj-about"><JiraFilter kept={filter} refresh={refresh} /></div>}
      {maeError && <div className="form-error" role="alert">{maeError}</div>}
      {jiraShown && jiraError && (pull ? <KeptNote at={at} error={jiraError} /> : <div className="form-error" role="alert">{jiraError}</div>)}

      {all.length > 0 && (
        <div className="jira-narrow" role="group" aria-label="Narrow what's shown">
          <input aria-label="Narrow by words" className="hist-search" placeholder={jiraOn ? "Narrow by key, words, person or label…" : "Narrow by key, words or label…"} value={words} onChange={(ev) => setWords(ev.target.value)} />
          {jiraOn && (
            <span className="ticket-sources" role="group" aria-label="Whose tickets">
              <button type="button" className={cx("jira-chip", source === "mae" && "on")} aria-pressed={source === "mae"} title="Only the Outpost's own tickets" onClick={() => setSource(source === "mae" ? "" : "mae")}><MaeMark />Outpost <small>{maeCount}</small></button>
              <button type="button" className={cx("jira-chip", source === "jira" && "on")} aria-pressed={source === "jira"} title="Only the tickets from Jira" onClick={() => setSource(source === "jira" ? "" : "jira")}>Jira <small>{jiraCount}</small></button>
            </span>
          )}
          {STATUS_ORDER.filter((g) => counts[g] > 0 || group === g).map((g) => (
            <button key={g} type="button" className={cx("jira-chip", group === g && "on")} aria-pressed={group === g} onClick={() => setGroup(group === g ? "" : g)}>{STATUS_NAMES[g]} <small>{counts[g]}</small></button>
          ))}
          {/* The selects sit together and stay on one line: an epic's name can be long, and would otherwise push its dropdown down a row. */}
          {((jiraShown && (types.length > 1 || epics.length > 0)) || (source !== "jira" && maeCount > 0 && projects.length > 0)) && (
            <span className="jira-selects">
              {jiraShown && types.length > 1 && (
                <select aria-label="Type" value={type} onChange={(ev) => setType(ev.target.value)}>
                  <option value="">Every type</option>
                  {types.map((t) => <option key={t}>{t}</option>)}
                </select>
              )}
              {jiraShown && epics.length > 0 && (
                <select aria-label="Epic" value={epic} title={epics.find((e) => e.key === epic)?.summary} onChange={(ev) => setEpic(ev.target.value)}>
                  <option value="">Every epic</option>
                  {epics.map((e) => <option key={e.key} value={e.key}>{e.key} · {e.summary} ({e.n})</option>)}
                  <option value="none">In no epic</option>
                </select>
              )}
              {source !== "jira" && maeCount > 0 && projects.length > 0 && (
                <select aria-label="Project" title={`The ${w("camp")} project an Outpost ticket is filed under`} value={project} onChange={(ev) => setProject(ev.target.value)}>
                  <option value="">Every project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  <option value="none">In no project</option>
                </select>
              )}
            </span>
          )}
          {jiraShown && epics.length > 0 && (
            <button type="button" className={cx("jira-chip", byEpic && "on")} aria-pressed={byEpic} title="Put the Jira cards under the epic each is in"
              onClick={() => setByEpic((on) => { storeSet(EPIC_KEY, on ? "0" : "1"); return !on; })}>Group by epic</button>
          )}
          <span className="meta jira-count">{narrowed || source ? `${shown.length} of ${all.length}` : `${all.length} ${all.length === 1 ? "ticket" : "tickets"}`}{jiraShown && pull?.more ? " (Jira's first 60: narrow the filter for the rest)" : ""}</span>
        </div>
      )}

      {(!loaded || (jiraShown && !pull && !jiraError)) && (
        <Skeleton label={!loaded ? "Loading the tickets…" : "Asking Jira…"} className="proj-grid jira-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="proj-card jira-card skeleton-card"><Bone w="40%" /><Lines n={2} /><Bone w="30%" /></div>
          ))}
        </Skeleton>
      )}
      {nothing && (
        <div className="hist-empty tickets-empty">
          <b>No tickets yet.</b>
          <span>Write one with New ticket, turn a note or a plan into tickets (Turn into tickets, on the note or the plan), or ask the {leadName()} to file them.{jiraOn ? " Jira's filter matches nothing right now." : ""}</span>
        </div>
      )}
      {all.length > 0 && !shown.length && <div className="hist-empty">Nothing on the page matches. <button type="button" className="linkish" onClick={clear}>Show them all</button></div>}
      {sections.map((sec) => (
        <section key={sec.epic?.key ?? "none"} className="jira-section" aria-label={sec.titled ? (sec.epic ? `${sec.epic.key}: ${sec.epic.summary}` : "In no epic") : undefined}>
          {sec.titled && (sec.epic ? (
            <button type="button" className="jira-epic-head" title="Open this epic" onClick={() => setOpen(sec.epic!.key)}>
              <span className="jira-key">{sec.epic.key}</span><b>{sec.epic.summary || sec.epic.type || "Epic"}</b><span className="meta">{sec.list.length} {sec.list.length === 1 ? "ticket" : "tickets"} here</span>
            </button>
          ) : <div className="jira-epic-head loose"><b>In no epic</b><span className="meta">{sec.list.length} {sec.list.length === 1 ? "ticket" : "tickets"}</span></div>)}
          <div className="proj-grid jira-grid" onKeyDown={onBoardKey}>
            {sec.list.map((c) => c.source === "mae" ? (
              // The bin sits beside the card's button, not in it (a button can't hold another), over its bottom corner.
              <div key={c.key} className="ticket-card-wrap">
              <button type="button" className="proj-card jira-card ticket-card" data-key={c.key} aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight Delete" aria-label={`${c.key}: ${c.title}`} title="Enter opens it. Shift and the left or right arrow move it back or on a state. Delete deletes it" onClick={() => showTicket(c.key)}>
                <span className="jira-card-top"><MaeMark title="Outpost ticket" /><span className="jira-key">{c.key}</span>{c.mae.priority && <span className={cx("ticket-priority", c.mae.priority)}>{c.mae.priority}</span>}<span className={pillOf(c.group)}>{STATUS_NAMES[c.group]}</span></span>
                <b>{c.title}</b>
                <Labels list={c.labels} />
                <span className="meta">{[nameOf(c.mae.project), c.mae.criteria.length ? `${c.mae.criteria.length} ${c.mae.criteria.length === 1 ? "criterion" : "criteria"}` : "", changed(c.mae.updated, c.group === "done")].filter(Boolean).join(" · ")}</span>
              </button>
              <button type="button" className="hist-icon ticket-card-del" aria-label={`Delete ${c.key}`} title="Delete this ticket" onClick={() => void remove(c)}><Icon name="trash" /></button>
              </div>
            ) : (
              <button key={c.key} type="button" className="proj-card jira-card" data-key={c.key} aria-label={`${c.key}: ${c.title}`} onClick={() => setOpen(c.key)}>
                <span className="jira-card-top"><span className="jira-key">{c.key}</span>{c.jira.type && <span className="meta">{c.jira.type}</span>}<span className={pillOf(c.group)}>{c.jira.status ?? STATUS_NAMES[c.group]}</span></span>
                <b>{c.title}</b>
                {c.jira.epic && !sec.titled && <span className="jira-epic" title={`In ${c.jira.epic.type ?? "its parent"} ${c.jira.epic.key}`}><Icon name="bookmark" />{c.jira.epic.key}{c.jira.epic.summary ? ` · ${c.jira.epic.summary}` : ""}</span>}
                <Labels list={c.labels} />
                <span className="meta">{[c.jira.priority, c.jira.assignee ?? "Unassigned", c.jira.updated ? changed(c.jira.updated, c.group === "done") : ""].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <div className="sr-only" role="status" aria-live="polite">{moved}</div>
      {cut && <button type="button" className="linkish tickets-more" onClick={() => setAllDone(true)}>Show all {doneMae.length} done Outpost tickets</button>}
      <Presence>{open && <JiraTicket key={open} id={open} summary={jira.find((t) => t.key === open)?.summary ?? epics.find((e) => e.key === open)?.summary ?? ""}
        onClose={() => setOpen(null)} onOpen={setOpen} onAttach={(i) => { onAttach(i); setOpen(null); }} onStart={(st) => { setOpen(null); onStart(st); }} />}</Presence>
    </div>
  );
}

// When a ticket last changed, and for one that isn't done and hasn't moved in a while, how long
// it's been quiet in plain words ("quiet for 5 months") instead of a date that looks like this week's.
const changed = (updated: string, done: boolean, now?: Date) => quietFor(updated, done, now) ?? `changed ${when(updated)}`;

const Labels = ({ list }: { list: string[] }) => (list.length > 0
  ? <span className="jira-labels">{list.slice(0, 4).map((l) => <span key={l} className="jira-label">{l}</span>)}{list.length > 4 && <span className="meta">+{list.length - 4}</span>}</span>
  : null);
