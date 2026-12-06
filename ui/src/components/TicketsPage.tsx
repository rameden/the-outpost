// The Tickets page: The Outpost's own tickets, for work that isn't tracked in Jira or Linear, and (when either
// is connected) the tickets each one's filter pulls in, as one set of cards. An Outpost ticket
// carries the Outpost's mark; the Outpost / Jira / Linear chips narrow the page to one of them.
//
// Outpost tickets: starting work on one moves it to In progress, and its pull request merging moves
// it to Done; you can move it either way yourself, and delete one from its card (the bin, or the
// Delete key), after saying yes. An Outpost ticket opens over whatever page you're
// on (OutpostTicketDialog.tsx), so a note that was filed as one can open it too. Notes and plans become
// tickets through DraftTicketsDialog.tsx: the small model splits the text into pieces of work, and
// you choose which to file.
//
// Jira tickets and Linear issues: which ones is one setting per tracker for the whole camp, kept
// with its account under Settings → Connectors; the page says which filter is in use and can change
// it. Both trackers' issues come back in the same shapes, so a card is drawn, narrowed and opened the
// same way whichever it's from, and opens the whole ticket from its own tracker (TrackerTicket in
// JiraPage.tsx); the cards can be grouped under their epics (a Linear issue's parent). A card carries
// its tracker, since Linear's ENG-12 looks just like a Jira key. Narrowing what's on the page never
// asks either again. Nothing here writes to them.

import { KeptNote } from "./KeptNote.tsx";
import { useEffect, useMemo, useState } from "react";
import { errorText, storeGet, storeSet } from "../services/api.service.ts";
import { cx, leadName, when } from "../utils/format.ts";
import { Presence } from "./Presence.tsx";
import type { CampState, TicketCard, JiraPull, TicketRef, LinearPull, OutpostTicket, TicketStatus } from "../types/camp.ts";
import { STATUS_NAMES, STATUS_ORDER, loadTickets, newTicket, removeTicket, showTicket, updateTicket, useTickets } from "../stores/tickets.store.ts";
import { ask } from "./Confirm.tsx";
import { Icon } from "./bits.tsx";
import { useCached } from "../services/cache.service.ts";
import { Bone, Lines, Skeleton } from "./Skeleton.tsx";
import { JiraFilter, filterName } from "./JiraFilter.tsx";
import { LinearFilter } from "./LinearConnection.tsx";
import { TrackerTicket, pillOf, type TicketStart } from "./JiraPage.tsx";
import { OutpostMark } from "./OutpostLogo.tsx";
import { TRACKERS, type TicketAt, type Tracker } from "../utils/tracker.ts";

import { w } from "../utils/words.ts";
import { quietFor } from "../../../src/shared/ticketstate.ts";
const DONE_SHOWN = 12; // The Outpost's Done grows for ever: the latest few, and the rest on asking
const SOURCE_KEY = "camp-tickets-source";
const EPIC_KEY = "camp-jira-by-epic";
// What's being worked on first, then what's waiting, then what's done; each kind keeps its own order within.
const RANK: Record<TicketStatus, number> = { doing: 0, todo: 1, done: 2 };
const TRACKER_LIST = Object.keys(TRACKERS) as Tracker[];

// One card on the page, whichever kind of ticket it is. id: unique on the page (a tracker's key can
// be the same as another tracker's), and what the board's keys find a card by.
type Card =
  | { source: "outpost"; id: string; key: string; title: string; group: TicketStatus; labels: string[]; text: string; own: OutpostTicket }
  | { source: Tracker; id: string; key: string; title: string; group: TicketStatus; labels: string[]; text: string; t: TicketCard };
type Source = "" | "outpost" | Tracker;
type Epic = { tracker: Tracker; key: string; summary: string; type: string | null; n: number };
const epicId = (e: { tracker: Tracker; key: string }) => `${e.tracker}:${e.key}`;

// onAttach: put a ticket on the message being written. refresh: re-read the camp's state after a
// tracker's filter is kept (the filter is set here; the connection itself is Settings → Connectors). onStart: pick a ticket up (the kickoff stepper, on that
// ticket). onKickoff: the stepper from its first step.
type PageProps = {
  S: CampState;
  onAttach: (issue: Pick<TicketRef, "key" | "summary">, tracker?: Tracker) => void;
  refresh: () => void;
  openTicket?: TicketAt | null; // a Jira or Linear ticket to open on arriving (picked in the command palette)
  onOpened?: () => void;
  onStart: (start: TicketStart) => void;
  onKickoff?: () => void;
};

// What one tracker's filter pulls in: asked for on arriving, when the filter is changed in Settings,
// and on Refresh. What it matched last is kept (under the filter it was for), shown at once and asked
// for again behind it.
function usePull(tracker: Tracker, on: boolean, filter: string) {
  const api = TRACKERS[tracker].api;
  const { data, at, error, refreshing, refetch } = useCached<JiraPull | LinearPull>(on ? `${api}/tickets` : null, { key: `${api}/tickets#${filter}` });
  return { pull: on ? data ?? null : null, at, error: on ? error : "", busy: refreshing, load: refetch };
}

export function TicketsPage({ S, onAttach, refresh, openTicket, onOpened, onStart, onKickoff }: PageProps) {
  const on: Record<Tracker, boolean> = { jira: !!S.jira?.connected, linear: !!S.linear?.connected };
  const anyOn = on.jira || on.linear;
  const { tickets: own, loaded, error: ownError } = useTickets();
  useEffect(() => { if (!loaded) void loadTickets(); }, [loaded]);

  const jqlFilter = S.jira?.filter ?? "";
  const pulls: Record<Tracker, ReturnType<typeof usePull>> = {
    jira: usePull("jira", on.jira, jqlFilter),
    linear: usePull("linear", on.linear, JSON.stringify(S.linear?.filter ?? {})),
  };
  const busy = TRACKER_LIST.some((t) => pulls[t].busy);

  const [words, setWords] = useState("");       // narrowing what's on the page
  // "mae": the Outpost's own tickets, as kept before the app was called Outpost.
  const [source, setSourceNow] = useState<Source>(() => { const kept = storeGet(SOURCE_KEY), s = kept === "mae" ? "outpost" : kept; return s === "outpost" || s === "jira" || s === "linear" ? s : ""; });
  const setSource = (s: Source) => { setSourceNow(s); storeSet(SOURCE_KEY, s); };
  const [group, setGroup] = useState<TicketStatus | "">("");
  const [type, setType] = useState("");         // a tracker's issue types: Outpost tickets have none
  const [epic, setEpic] = useState("");          // an epic's id (tracker:key), or "none" for tickets in no epic
  const [project, setProject] = useState("");    // the camp's projects: a tracker's tickets are in none
  const [byEpic, setByEpic] = useState(() => storeGet(EPIC_KEY) === "1");
  const [allDone, setAllDone] = useState(false);
  const [editFilter, setEditFilter] = useState<Tracker | null>(null);
  const [moved, setMoved] = useState(""); // said aloud to a screen reader after a card is moved or deleted
  const [open, setOpen] = useState<TicketAt | null>(null); // the tracker's ticket open over the page
  useEffect(() => { if (openTicket) { setOpen(openTicket); onOpened?.(); } }, [openTicket, onOpened]);
  const projects = S.history.projects.filter((p) => p.id !== "general");
  const nameOf = (id?: string) => (id ? projects.find((p) => p.id === id)?.name ?? id : undefined);

  // A source a tracker that's been unlinked since can't be narrowed to.
  const src: Source = source && source !== "outpost" && !on[source] ? "" : source;
  const jiraPull = pulls.jira.pull, linearPull = pulls.linear.pull;
  const theirs = useMemo(() => [
    ...(jiraPull?.tickets ?? []).map((t) => ({ tracker: "jira" as const, t })),
    ...(linearPull?.tickets ?? []).map((t) => ({ tracker: "linear" as const, t })),
  ], [jiraPull, linearPull]);
  const all = useMemo<Card[]>(() => {
    const ours: Card[] = own.map((t) => ({ source: "outpost", id: t.key, key: t.key, title: t.title, group: t.status, labels: t.labels, own: t,
      text: `${t.key} ${t.title} ${t.labels.join(" ")} ${t.priority ?? ""} ${t.description} outpost` }));
    const cards: Card[] = theirs.map(({ tracker, t }) => ({ source: tracker, id: `${tracker}:${t.key}`, key: t.key, title: t.summary, group: t.group, labels: t.labels, t,
      text: `${t.key} ${t.summary} ${t.assignee ?? ""} ${t.labels.join(" ")} ${t.status ?? ""} ${t.epic?.key ?? ""} ${t.epic?.summary ?? ""} ${tracker}` }));
    return [...ours, ...cards].sort((a, b) => RANK[a.group] - RANK[b.group]);
  }, [own, theirs]);
  const shownTheirs = theirs.filter((x) => !src || x.tracker === src);
  const types = useMemo(() => [...new Set(shownTheirs.map((x) => x.t.type).filter((t): t is string => !!t))].sort(), [shownTheirs]);
  // The epics the trackers' tickets on the page are in, the busiest first.
  const epics = useMemo(() => {
    const by = new Map<string, Epic>();
    for (const { tracker, t } of shownTheirs) if (t.epic) { const id = epicId({ tracker, key: t.epic.key }); by.set(id, { ...t.epic, tracker, n: (by.get(id)?.n ?? 0) + 1 }); }
    return [...by.values()].sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  }, [shownTheirs]);
  const epicOf = (c: Card) => (c.source !== "outpost" && c.t.epic ? epicId({ tracker: c.source, key: c.t.epic.key }) : null);

  // A filter a ticket has nothing for leaves it out: a type or an epic means a tracker's, a project means the Outpost's.
  const fits = (c: Card) => {
    if (type && (c.source === "outpost" || c.t.type !== type)) return false;
    if (epic && (c.source === "outpost" || (epic === "none" ? !!c.t.epic : epicOf(c) !== epic))) return false;
    if (project && (c.source !== "outpost" || (project === "none" ? !!c.own.project : c.own.project !== project))) return false;
    const w = words.toLowerCase().split(/\s+/).filter(Boolean);
    return w.every((x) => c.text.toLowerCase().includes(x));
  };
  const whose = all.filter((c) => !src || c.source === src);
  const counts = { todo: 0, doing: 0, done: 0 }; // what the status chips count: whose they are, and nothing narrower
  for (const c of whose) counts[c.group]++;
  const shown = whose.filter((c) => fits(c) && (!group || c.group === group));
  const narrowed = !!(words.trim() || group || type || epic || project);
  // Done Outpost tickets pile up: unless Done is asked for, the latest few.
  const doneOwn = shown.flatMap((c) => (c.source === "outpost" && c.group === "done" ? [c.own] : []));
  const cut = !allDone && group !== "done" && doneOwn.length > DONE_SHOWN;
  const kept = cut ? new Set(doneOwn.sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, DONE_SHOWN).map((t) => t.key)) : null;
  const drawn = kept ? shown.filter((c) => c.source !== "outpost" || c.group !== "done" || kept.has(c.key)) : shown;

  // Grouped: one section per epic, then the tickets that are in none (the Outpost's among them).
  const grouped = byEpic && epics.length > 0 && src !== "outpost";
  type Section = { epic: Epic | null; list: Card[]; titled: boolean };
  let sections: Section[] = [{ epic: null, list: drawn, titled: false }];
  if (grouped) {
    const loose = drawn.filter((c) => !epicOf(c));
    sections = epics.map((e) => ({ epic: e, list: drawn.filter((c) => epicOf(c) === epicId(e)), titled: true })).filter((x) => x.list.length);
    if (loose.length) sections.push({ epic: null, list: loose, titled: true });
  }
  // Deleting an Outpost ticket from its card, once you've said yes. Focus goes on to the card that
  // takes its place (or the one before, if it was the last), so the keyboard isn't left nowhere.
  const remove = async (card: Extract<Card, { source: "outpost" }>) => {
    if (!await ask({ title: `Delete ${card.key}?`, body: `“${card.title}” is deleted for good, and its key isn't used again.`, action: "Delete ticket", danger: true })) return;
    const list = [...document.querySelectorAll<HTMLElement>(".tickets-page .jira-card")];
    const at = list.findIndex((c) => c.dataset.key === card.id);
    const after = list[at + 1]?.dataset.key ?? list[at - 1]?.dataset.key;
    try {
      await removeTicket(card.key);
      setMoved(`${card.key} deleted`);
      if (after) document.querySelector<HTMLElement>(`.tickets-page .jira-card[data-key="${CSS.escape(after)}"]`)?.focus();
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
      const card = drawn.find((c) => c.id === el.dataset.key);
      if (card?.source !== "outpost") return;
      ev.preventDefault();
      void remove(card);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(k)) return;
    if (ev.shiftKey && (k === "ArrowLeft" || k === "ArrowRight")) {
      const card = drawn.find((c) => c.id === el.dataset.key);
      if (card?.source !== "outpost") return;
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

  const countOf = (s: Source) => all.filter((c) => c.source === s).length;
  const ownCount = countOf("outpost");
  // The trackers whose cards are on the page: linked, and not narrowed away.
  const shownTrackers = TRACKER_LIST.filter((t) => on[t] && (!src || src === t));
  const both = on.jira && on.linear;
  const nothing = loaded && !ownCount && (!anyOn || TRACKER_LIST.every((t) => !on[t] || (pulls[t].pull && !countOf(t))));
  const waiting = shownTrackers.filter((t) => !pulls[t].pull && !pulls[t].error);
  const writes = (t: Tracker) => {
    const jw = S.settings?.[TRACKERS[t].write];
    const at = ([["start", "started"], ["review", "ready to look over"], ["pr", "pull request opened"], ["merged", "merged"]] as const).filter(([m]) => jw?.moments?.[m] !== false).map(([, said]) => said);
    return jw?.on && at.length ? `the ${w("camp")} comments on ${t === "linear" ? "an issue" : "a ticket"} as its work moves along (${at.join(", ")}).` : `read-only: nothing here changes ${t === "linear" ? "an issue" : "a ticket"}.`;
  };
  const whoIn: Record<Tracker, string> = {
    jira: [S.jira?.siteUrl?.replace(/^https?:\/\//, ""), S.jira?.displayName].filter(Boolean).join(" · "),
    linear: [S.linear?.who?.organization, S.linear?.who?.name].filter(Boolean).join(" · "),
  };
  const filterShown: Record<Tracker, React.ReactNode> = {
    jira: filterName(jqlFilter) ?? <code>{jqlFilter}</code>,
    linear: linearPull && "words" in linearPull ? linearPull.words : "",
  };
  const openSummary = (at: TicketAt) => theirs.find((x) => x.tracker === at.tracker && x.t.key === at.key)?.t.summary ?? epics.find((e) => e.tracker === at.tracker && e.key === at.key)?.summary ?? "";
  return (
    <div className="feed proj-page jira-page tickets-page">
      <header className="proj-head">
        <div>
          <h2>Tickets</h2>
          <div className="meta">The Outpost's own tickets, for work that isn't in {both ? "Jira or Linear" : on.linear ? "Linear" : "Jira"}: starting work on one moves it to In progress, and its pull request merging moves it to Done.</div>
          {TRACKER_LIST.filter((t) => on[t]).map((t) => <div key={t} className="meta">{TRACKERS[t].name}: {whoIn[t] ? `${whoIn[t]} · ` : ""}{writes(t)}</div>)}
        </div>
        <div className="proj-actions">
          {onKickoff && <button type="button" className="btn small" title="Pick up a ticket: choose it, check its details, say where and who, and start" onClick={onKickoff}>Start a ticket…</button>}
          {anyOn && <button type="button" className="btn small" disabled={busy} title={`Ask ${TRACKER_LIST.filter((t) => on[t]).map((t) => TRACKERS[t].name).join(" and ")} again`}
            onClick={() => { for (const t of TRACKER_LIST) if (on[t]) void pulls[t].load(); }}>{busy ? "Asking…" : "Refresh"}</button>}
          <button type="button" className="btn small primary" onClick={() => newTicket(project && project !== "none" ? { project } : {})}><Icon name="plus" /> New ticket</button>
        </div>
      </header>

      {shownTrackers.map((t) => (
        <div key={t} className="proj-about jira-using">
          <span><span className="section-label">{TRACKERS[t].name} shows</span> {filterShown[t]}</span>
          <button type="button" className="linkish" aria-expanded={editFilter === t} aria-controls={`${t}-filter-box`} title={`Which ${TRACKERS[t].noun}s are pulled in is a setting for the whole ${w("camp")}, kept with the ${TRACKERS[t].name} account`}
            onClick={() => setEditFilter((x) => (x === t ? null : t))}>{editFilter === t ? "Hide the filter" : "Change the filter"}</button>
        </div>
      ))}
      {editFilter && shownTrackers.includes(editFilter) && (
        <div id={`${editFilter}-filter-box`} className="proj-about">
          {editFilter === "jira" ? <JiraFilter kept={jqlFilter} refresh={refresh} /> : S.linear?.filter && <LinearFilter kept={S.linear.filter} refresh={refresh} />}
        </div>
      )}
      {ownError && <div className="form-error" role="alert">{ownError}</div>}
      {shownTrackers.map((t) => pulls[t].error && (pulls[t].pull
        ? <KeptNote key={t} at={pulls[t].at} error={`${TRACKERS[t].name}: ${pulls[t].error}`} />
        : <div key={t} className="form-error" role="alert">{TRACKERS[t].name}: {pulls[t].error}</div>))}

      {all.length > 0 && (
        <div className="jira-narrow" role="group" aria-label="Narrow what's shown">
          <input aria-label="Narrow by words" className="hist-search" placeholder={anyOn ? "Narrow by key, words, person or label…" : "Narrow by key, words or label…"} value={words} onChange={(ev) => setWords(ev.target.value)} />
          {anyOn && (
            <span className="ticket-sources" role="group" aria-label="Whose tickets">
              <button type="button" className={cx("jira-chip", src === "outpost" && "on")} aria-pressed={src === "outpost"} title="Only the Outpost's own tickets" onClick={() => setSource(src === "outpost" ? "" : "outpost")}><OutpostMark />Outpost <small>{ownCount}</small></button>
              {TRACKER_LIST.filter((t) => on[t]).map((t) => (
                <button key={t} type="button" className={cx("jira-chip", src === t && "on")} aria-pressed={src === t} title={`Only the ${TRACKERS[t].noun}s from ${TRACKERS[t].name}`} onClick={() => { setSource(src === t ? "" : t); setEpic(""); setType(""); }}>{TRACKERS[t].name} <small>{countOf(t)}</small></button>
              ))}
            </span>
          )}
          {STATUS_ORDER.filter((g) => counts[g] > 0 || group === g).map((g) => (
            <button key={g} type="button" className={cx("jira-chip", group === g && "on")} aria-pressed={group === g} onClick={() => setGroup(group === g ? "" : g)}>{STATUS_NAMES[g]} <small>{counts[g]}</small></button>
          ))}
          {/* The selects sit together and stay on one line: an epic's name can be long, and would otherwise push its dropdown down a row. */}
          {((shownTrackers.length > 0 && (types.length > 1 || epics.length > 0)) || ((!src || src === "outpost") && ownCount > 0 && projects.length > 0)) && (
            <span className="jira-selects">
              {shownTrackers.length > 0 && types.length > 1 && (
                <select aria-label="Type" value={type} onChange={(ev) => setType(ev.target.value)}>
                  <option value="">Every type</option>
                  {types.map((t) => <option key={t}>{t}</option>)}
                </select>
              )}
              {shownTrackers.length > 0 && epics.length > 0 && (
                <select aria-label="Epic" value={epic} title={epics.find((e) => epicId(e) === epic)?.summary} onChange={(ev) => setEpic(ev.target.value)}>
                  <option value="">Every epic</option>
                  {epics.map((e) => <option key={epicId(e)} value={epicId(e)}>{e.key} · {e.summary} ({e.n}){both ? ` · ${TRACKERS[e.tracker].name}` : ""}</option>)}
                  <option value="none">In no epic</option>
                </select>
              )}
              {(!src || src === "outpost") && ownCount > 0 && projects.length > 0 && (
                <select aria-label="Project" title={`The ${w("camp")} project an Outpost ticket is filed under`} value={project} onChange={(ev) => setProject(ev.target.value)}>
                  <option value="">Every project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  <option value="none">In no project</option>
                </select>
              )}
            </span>
          )}
          {shownTrackers.length > 0 && epics.length > 0 && (
            <button type="button" className={cx("jira-chip", byEpic && "on")} aria-pressed={byEpic} title="Put the cards from Jira or Linear under the epic (or parent issue) each is in"
              onClick={() => setByEpic((on) => { storeSet(EPIC_KEY, on ? "0" : "1"); return !on; })}>Group by epic</button>
          )}
          <span className="meta jira-count">{narrowed || src ? `${shown.length} of ${all.length}` : `${all.length} ${all.length === 1 ? "ticket" : "tickets"}`}
            {shownTrackers.filter((t) => pulls[t].pull?.more).map((t) => ` (${TRACKERS[t].name}'s first 60: narrow the filter for the rest)`).join("")}</span>
        </div>
      )}

      {(!loaded || waiting.length > 0) && (
        <Skeleton label={!loaded ? "Loading the tickets…" : `Asking ${waiting.map((t) => TRACKERS[t].name).join(" and ")}…`} className="proj-grid jira-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="proj-card jira-card skeleton-card"><Bone w="40%" /><Lines n={2} /><Bone w="30%" /></div>
          ))}
        </Skeleton>
      )}
      {nothing && (
        <div className="hist-empty tickets-empty">
          <b>No tickets yet.</b>
          <span>Write one with New ticket, turn a note or a plan into tickets (Turn into tickets, on the note or the plan), or ask the {leadName()} to file them.{TRACKER_LIST.filter((t) => on[t]).map((t) => ` ${TRACKERS[t].name}'s filter matches nothing right now.`).join("")}</span>
        </div>
      )}
      {all.length > 0 && !shown.length && <div className="hist-empty">Nothing on the page matches. <button type="button" className="linkish" onClick={clear}>Show them all</button></div>}
      {sections.map((sec) => (
        <section key={sec.epic ? epicId(sec.epic) : "none"} className="jira-section" aria-label={sec.titled ? (sec.epic ? `${sec.epic.key}: ${sec.epic.summary}` : "In no epic") : undefined}>
          {sec.titled && (sec.epic ? (
            <button type="button" className="jira-epic-head" title="Open this epic" onClick={() => setOpen({ key: sec.epic!.key, tracker: sec.epic!.tracker })}>
              <span className="jira-key">{sec.epic.key}</span><b>{sec.epic.summary || sec.epic.type || "Epic"}</b><span className="meta">{sec.list.length} {sec.list.length === 1 ? "ticket" : "tickets"} here</span>
            </button>
          ) : <div className="jira-epic-head loose"><b>In no epic</b><span className="meta">{sec.list.length} {sec.list.length === 1 ? "ticket" : "tickets"}</span></div>)}
          <div className="proj-grid jira-grid" onKeyDown={onBoardKey}>
            {sec.list.map((c) => c.source === "outpost" ? (
              // The bin sits beside the card's button, not in it (a button can't hold another), over its bottom corner.
              <div key={c.id} className="ticket-card-wrap">
              <button type="button" className="proj-card jira-card ticket-card" data-key={c.id} aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight Delete" aria-label={`${c.key}: ${c.title}`} title="Enter opens it. Shift and the left or right arrow move it back or on a state. Delete deletes it" onClick={() => showTicket(c.key)}>
                <span className="jira-card-top"><OutpostMark title="Outpost ticket" /><span className="jira-key">{c.key}</span>{c.own.priority && <span className={cx("ticket-priority", c.own.priority)}>{c.own.priority}</span>}<span className={pillOf(c.group)}>{STATUS_NAMES[c.group]}</span></span>
                <b>{c.title}</b>
                <Labels list={c.labels} />
                <span className="meta">{[nameOf(c.own.project), c.own.criteria.length ? `${c.own.criteria.length} ${c.own.criteria.length === 1 ? "criterion" : "criteria"}` : "", changed(c.own.updated, c.group === "done")].filter(Boolean).join(" · ")}</span>
              </button>
              <button type="button" className="hist-icon ticket-card-del" aria-label={`Delete ${c.key}`} title="Delete this ticket" onClick={() => void remove(c)}><Icon name="trash" /></button>
              </div>
            ) : (
              <button key={c.id} type="button" className={cx("proj-card jira-card", `from-${c.source}`)} data-key={c.id} aria-label={`${c.key}: ${c.title}${both ? `, in ${TRACKERS[c.source].name}` : ""}`} onClick={() => setOpen({ key: c.key, tracker: c.source })}>
                <span className="jira-card-top"><span className="jira-key">{c.key}</span>{both && <span className="meta">{TRACKERS[c.source].name}</span>}{c.t.type && <span className="meta">{c.t.type}</span>}<span className={pillOf(c.group)}>{c.t.status ?? STATUS_NAMES[c.group]}</span></span>
                <b>{c.title}</b>
                {c.t.epic && !sec.titled && <span className="jira-epic" title={`In ${c.t.epic.type ?? "its parent"} ${c.t.epic.key}`}><Icon name="bookmark" />{c.t.epic.key}{c.t.epic.summary ? ` · ${c.t.epic.summary}` : ""}</span>}
                <Labels list={c.labels} />
                <span className="meta">{[c.t.priority, c.t.assignee ?? "Unassigned", c.t.updated ? changed(c.t.updated, c.group === "done") : ""].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <div className="sr-only" role="status" aria-live="polite">{moved}</div>
      {cut && <button type="button" className="linkish tickets-more" onClick={() => setAllDone(true)}>Show all {doneOwn.length} done Outpost tickets</button>}
      <Presence>{open && <TrackerTicket key={`${open.tracker}:${open.key}`} id={open.key} tracker={open.tracker} summary={openSummary(open)}
        onClose={() => setOpen(null)} onOpen={(key) => setOpen({ key, tracker: open.tracker })} onAttach={(i, tracker) => { onAttach(i, tracker); setOpen(null); }} onStart={(st) => { setOpen(null); onStart(st); }} />}</Presence>
    </div>
  );
}

// When a ticket last changed, and for one that isn't done and hasn't moved in a while, how long
// it's been quiet in plain words ("quiet for 5 months") instead of a date that looks like this week's.
const changed = (updated: string, done: boolean, now?: Date) => quietFor(updated, done, now) ?? `changed ${when(updated)}`;

const Labels = ({ list }: { list: string[] }) => (list.length > 0
  ? <span className="jira-labels">{list.slice(0, 4).map((l) => <span key={l} className="jira-label">{l}</span>)}{list.length > 4 && <span className="meta">+{list.length - 4}</span>}</span>
  : null);
