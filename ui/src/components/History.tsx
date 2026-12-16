// History, down the left side: your conversations with the camp, filed under projects.
//
// "New conversation" gives you a clean page, so unrelated work stays out of each other's
// context; picking a conversation shows just that one, and what you send there continues it.
// "Projects" opens the page that lists your projects (that page's "New project" button, or the
// + on this row, opens the project dialog). "All runs" is everything at once, scheduled jobs
// included. Clicking a project's name opens that project's page.
// A dot marks a conversation with something running; a number, decisions waiting on you.
// A project can have folders of its own (Copy, Dev, R&D…) to sort its conversations into: made from
// the project's ⋯ menu, filled by dragging a conversation onto one or from the conversation's ⋯ menu.

import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { api, errorText, storeGet, storeSet } from "../services/api.service.ts";
import { activityOf, type View } from "../feed/conversation.ts";
import type { Need } from "../utils/needs.ts";
import { inboxLabel, NO_INBOX, type InboxCount } from "../utils/inbox.ts";
import { runningCount } from "../feed/reducer.ts";
import { exportConversation } from "../feed/exportMarkdown.ts";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { cClass, crewName, cx, when } from "../utils/format.ts";
import { Drawer, Icon } from "./bits.tsx";
import type { CampState, Conversation, Footprint, History as HistoryData, Project } from "../types/camp.ts";
import { FootprintList, footprintEmpty } from "./Footprint.tsx";
type Category = NonNullable<Project["categories"]>[number];
import { ask } from "./Confirm.tsx";
import { usePopover } from "../hooks/usePopover.ts";
import { complain, tell } from "./StatusLine.tsx";
import { say } from "../services/bus.service.ts";
import { addressOf } from "../utils/address.ts";
import { MoveOutpost } from "./MoveOutpost.tsx";

import { w } from "../utils/words.ts";
import { doneLast, doneSays } from "../utils/projects.ts";
const GENERAL = "general";
const CHAT_DRAG = "application/x-outpost-conversation"; // a conversation being dragged, kept apart from a project's "text/plain"
const SHOWN = 5; // conversations listed under a project before "View all"

// A conversation's address (address.ts), for anyone who can already sign in to this outpost:
// it says which conversation, and nothing that lets anyone in.
async function copyLink(id: string) {
  const link = location.origin + addressOf({ kind: "conversation", id });
  try { await navigator.clipboard.writeText(link); say({ do: "tell", text: "Copied the link to this conversation." }); }
  catch { complain(`Couldn't copy from here. The link is ${link}`); }
}

// A "⋯" button with a small menu under it. Closes on a click anywhere else, or Escape.
function Menu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const { open, setOpen, box } = usePopover();
  return (
    <span className="hist-menu" ref={box}>
      <button type="button" className="hist-icon" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
        onClick={(ev) => { ev.stopPropagation(); setOpen((v) => !v); }}>⋯</button>
      {open && <div className="hist-pop" role="menu" onClick={(ev) => ev.stopPropagation()}>{children(() => setOpen(false))}</div>}
    </span>
  );
}

// The slim tab History leaves behind while it's closed.
export function HistoryRail({ onShow }: { onShow: () => void }) {
  return (
    <button type="button" className="zone-rail" aria-label="Show the workspace" title="Show your conversations, projects, tickets and wiki" onClick={onShow}>
      <Icon name="list" /><span>Workspace</span>
    </button>
  );
}

// needs: what's waiting on you (needs.ts), for the marks beside a conversation's title.
// onStartTicket: open the ticket kickoff stepper.
export const History = memo(function History({ S, store, view, setView, patch, onNewProject, onEditProject, onHide, needs, inbox = NO_INBOX, onStartTicket }: {
  needs?: Need[]; onStartTicket?: () => void;
  inbox?: InboxCount; // everything waiting on you (inbox.ts): the count on Activity, which then opens on its Inbox
  S: CampState | null; store: FeedStore; view: View; setView: (v: View) => void; patch: (fn: (s: CampState) => CampState) => void;
  onNewProject: () => void; onEditProject: (p: Project) => void;
  onHide?: () => void; // clicking History's rail closes it
}) {
  const activity = useFeed(store, activityOf);
  const running = useFeed(store, runningCount);
  const [query, setQuery] = useState("");
  // On a narrow window the history is a drawer behind a Menu bar (styles/responsive.css): shut until asked,
  // and shut again when you go somewhere or press Esc.
  const [navOpen, setNavOpen] = useState(false);
  const viewKey = JSON.stringify(view);
  useEffect(() => setNavOpen(false), [viewKey]);
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setNavOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);
  // Search looks inside conversations too (their requests and answers), so it asks the camp.
  const [found, setFound] = useState<{ query: string; results: { id: string; snippet: string }[] } | null>(null);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return void setFound(null);
    let current = true;
    const t = setTimeout(() => {
      api<{ results: { id: string; snippet: string }[] }>(`/api/history/search?q=${encodeURIComponent(q)}`)
        .then((r) => { if (current) setFound({ query: q, results: r.results }); }, () => { if (current) setFound({ query: q, results: [] }); });
    }, 180);
    return () => { current = false; clearTimeout(t); };
  }, [query]);
  const [closed, setClosed] = useState<string[]>(() => { try { return JSON.parse(storeGet("camp-projects-closed") ?? "[]") as string[]; } catch { return []; } });
  const history = S?.history;

  const grouped = useMemo(() => {
    const by = new Map<string, Conversation[]>();
    for (const c of history?.conversations ?? []) by.set(c.project, [...(by.get(c.project) ?? []), c]);
    // Done ones sink to the bottom of their project, and so of each folder and group in it.
    for (const [id, list] of by) by.set(id, doneLast(list));
    return by;
  }, [history]);

  // Every change goes to the camp and comes back as the new list.
  async function change(body: Record<string, unknown>): Promise<boolean> {
    try {
      const r = await api<{ history: HistoryData; cleaned?: { removed: number; kept: string[] } }>("/api/history", body);
      patch((s) => ({ ...s, history: r.history }));
      if (r.cleaned?.kept.length) complain(`Left as it was: ${r.cleaned.kept.join("; ")}`);
      return true;
    } catch (e) { complain(errorText(e)); return false; }
  }

  function toggle(id: string) {
    setClosed((list) => {
      const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      storeSet("camp-projects-closed", JSON.stringify(next));
      return next;
    });
  }

  const selected = view.kind === "conversation" ? view.id : null;
  const projects = history?.projects ?? [];

  // Projects can be dragged into the order you want, within their part of the list (General and
  // pinned ones on top, the rest below), or moved a step at a time from their ⋯ menu.
  const tier = (p: Project) => (p.id === GENERAL || p.pinned ? 0 : 1);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  function reorder(id: string, target: string, after: boolean) {
    if (id === target) return;
    const rest = projects.filter((p) => p.id !== id);
    const moved = projects.find((p) => p.id === id);
    const at = rest.findIndex((p) => p.id === target);
    if (!moved || at < 0) return;
    const next = [...rest.slice(0, at + (after ? 1 : 0)), moved, ...rest.slice(at + (after ? 1 : 0))];
    if (next.every((p, i) => p.id === projects[i].id)) return;
    patch((s) => ({ ...s, history: { ...s.history, projects: next } })); // show it at once; the camp's answer follows
    void change({ action: "project.order", ids: next.map((p) => p.id) });
  }
  // A conversation can be dragged onto another project to move it there, as "Move to" in its ⋯ menu does.
  const [carrying, setCarrying] = useState<Conversation | null>(null);
  const [dropInto, setDropInto] = useState<string | null>(null);
  function moveChat(c: Conversation, to: string) {
    if (c.project === to) return;
    patch((s) => ({ ...s, history: { ...s.history, conversations: s.history.conversations.map((x) => (x.id === c.id ? { ...unfiled(x), project: to } : x)) } })); // at once; the camp's answer follows
    void change({ action: "conversation.move", id: c.id, project: to });
  }

  // Folders within a project. A conversation is in one of them or loose in its project; "" takes it out.
  const unfiled = ({ category: _, ...rest }: Conversation): Conversation => rest;
  function fileChat(c: Conversation, category: string) {
    if ((c.category ?? "") === category) return;
    patch((s) => ({ ...s, history: { ...s.history, conversations: s.history.conversations.map((x) => (x.id === c.id ? (category ? { ...x, category } : unfiled(x)) : x)) } }));
    void change({ action: "conversation.category", id: c.id, category });
  }
  // Onto a folder of another project: it moves there first, then goes in.
  async function dropInFolder(c: Conversation, project: string, category: string) {
    if (c.project !== project && !await change({ action: "conversation.move", id: c.id, project })) return;
    await change({ action: "conversation.category", id: c.id, category });
  }
  // Folders start open; the ones you fold stay folded, in this browser.
  const [foldersClosed, setFoldersClosed] = useState<string[]>(() => { try { return JSON.parse(storeGet("camp-folders-closed") ?? "[]") as string[]; } catch { return []; } });
  function toggleFolder(key: string) {
    setFoldersClosed((list) => {
      const next = list.includes(key) ? list.filter((x) => x !== key) : [...list, key];
      storeSet("camp-folders-closed", JSON.stringify(next.slice(-200)));
      return next;
    });
  }
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  // Naming a folder happens in the list itself, as renaming a conversation does. file: a conversation
  // to put in the new folder once it's made ("New folder…" in that conversation's menu).
  const [naming, setNamingNow] = useState<{ project: string; category?: string; name: string; file?: string } | null>(null);
  const namingRef = useRef(naming);
  const setNaming = (n: typeof naming) => { namingRef.current = n; setNamingNow(n); };
  async function finishNaming(keep: boolean) {
    const n = namingRef.current;
    if (!n) return;
    setNaming(null);
    const name = n.name.trim();
    if (!keep || !name) return;
    if (n.category) { void change({ action: "category.rename", id: n.project, category: n.category, name }); return; }
    try {
      const r = await api<{ history: HistoryData; category?: string }>("/api/history", { action: "category.add", id: n.project, name });
      patch((s) => ({ ...s, history: r.history }));
      if (n.file && r.category) await change({ action: "conversation.category", id: n.file, category: r.category });
    } catch (e) { complain(errorText(e)); }
  }
  const nameField = (label: string) => naming && (
    <input className="hist-search hist-folder-name" autoFocus aria-label={label} placeholder="Folder name" value={naming.name} maxLength={60}
      onFocus={(ev) => ev.currentTarget.select()} onChange={(ev) => setNaming({ ...naming, name: ev.target.value })} onBlur={() => void finishNaming(true)}
      onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); void finishNaming(true); } else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); void finishNaming(false); } }} />
  );
  function newFolder(project: string, file?: string) {
    if (closed.includes(project)) toggle(project); // so you can see where it goes
    setNaming({ project, name: "", ...(file ? { file } : {}) });
  }
  const neighbour = (p: Project, step: -1 | 1) => {
    const same = projects.filter((x) => tier(x) === tier(p));
    return same[same.indexOf(p) + step];
  };

  // Chats you had with one crew member directly are kept together under the project, behind
  // that crew member's name; they open when you click it (and stay open, in this browser).
  const [agentsOpen, setAgentsOpen] = useState<string[]>(() => { try { return JSON.parse(storeGet("camp-agents-open") ?? "[]") as string[]; } catch { return []; } });
  function toggleAgent(key: string) {
    setAgentsOpen((list) => {
      const next = list.includes(key) ? list.filter((x) => x !== key) : [...list, key];
      storeSet("camp-agents-open", JSON.stringify(next.slice(-100)));
      return next;
    });
  }

  // What needs you in each conversation, other than a decision (which has its own count).
  const marks = new Map<string, Need[]>();
  for (const n of needs ?? []) if (n.kind !== "decision" && n.kind !== "held") marks.set(n.conversation, [...(marks.get(n.conversation) ?? []), n]);

  // Renaming happens in the row itself: Enter keeps it, Escape leaves it as it was.
  const [renaming, setRenamingNow] = useState<{ id: string; title: string } | null>(null);
  const renamingRef = useRef(renaming);
  const setRenaming = (r: { id: string; title: string } | null) => { renamingRef.current = r; setRenamingNow(r); };
  const finishRename = (keep: boolean) => {
    const r = renamingRef.current; // read here, so Enter followed by the field losing focus keeps it once
    if (!r) return;
    setRenaming(null);
    if (keep && r && r.title.trim()) void change({ action: "conversation.rename", id: r.id, title: r.title });
  };

  // Moving one to another outpost on this machine: a dialog of its own (MoveOutpost.tsx).
  const [moving, setMoving] = useState<{ id: string; title: string } | null>(null);
  const moved = (h: HistoryData, to: string) => {
    const was = moving;
    setMoving(null);
    patch((s) => ({ ...s, history: h }));
    if (was && selected === was.id) setView({ kind: "new" });
    tell(store, `Moved "${was?.title}" to ${to}.`);
  };

  // grouped: it sits under its crew member's name already, so the title doesn't repeat it.
  const row = (c: Conversation, grouped = false) => {
    const a = activity[c.id];
    return (
      <li key={c.id} className={cx("hist-row", selected === c.id && "selected", carrying?.id === c.id && "dragging", c.done && "done")}
        draggable={renaming?.id !== c.id}
        onDragStart={(ev) => { ev.stopPropagation(); ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData(CHAT_DRAG, c.id); setCarrying(c); }}
        onDragEnd={() => { setCarrying(null); setDropInto(null); }}>
        {renaming?.id === c.id
          ? <input className="hist-search" autoFocus aria-label="Rename this conversation" value={renaming.title} maxLength={200}
              onFocus={(ev) => ev.currentTarget.select()} onChange={(ev) => setRenaming({ id: c.id, title: ev.target.value })} onBlur={() => finishRename(true)}
              onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); finishRename(true); } else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); finishRename(false); } }} />
          : (
          <button type="button" className="hist-open" title={`${c.title}\n${when(c.updated)}`} aria-current={selected === c.id ? "page" : undefined}
            onClick={() => setView({ kind: "conversation", id: c.id })}>
            {a?.running && <span className="dot live" title="Something is running here" />}
            {c.done && !a?.running && <span className="done-check" title={doneSays(c.done)}><Icon name="check" /><span className="sr-only">{doneSays(c.done)}</span></span>}
            <span className="hist-title">{c.direct && !grouped ? `${crewName(c.agent)} · ` : ""}{c.title}</span>
            {c.via === "slack" && <span className="meta" style={{ flex: "none", fontSize: 11 }} title="Started from Slack: answers are posted back in its Slack thread">Slack</span>}
            {a?.needs ? <span className="hist-needs" title={`${a.needs} waiting for your decision`}>{a.needs}</span> : null}
            {!a?.needs && marks.get(c.id)?.map((n) => (
              <span key={n.key} className={cx("hist-mark", n.kind)} title={n.says}>{n.kind === "pr" ? "PR" : n.kind === "failed" ? "!" : ""}<span className="sr-only">{n.says}</span></span>
            ))}
          </button>
          )}
        <Menu label={`Options for ${c.title}`}>{(close) => (
          <>
            <button type="button" role="menuitem" onClick={() => { close(); setRenaming({ id: c.id, title: c.title }); }}>Rename…</button>
            {c.done
              ? <button type="button" role="menuitem" title="Back among the open ones. Its ticket closing won't mark it again." onClick={() => { close(); void change({ action: "conversation.done", id: c.id, done: false }); }}>Not done</button>
              : <button type="button" role="menuitem" title="Moves it to the bottom of its project, faded. Replying in it takes the mark off." onClick={() => { close(); void change({ action: "conversation.done", id: c.id, done: true }); }}>Mark as done</button>}
            <button type="button" role="menuitem" onClick={() => { close(); void copyLink(c.id); }}>Copy link</button>
            <button type="button" role="menuitem" title="Save what you asked and the answers you saw, as a Markdown file" onClick={() => { close(); exportConversation(c).catch((e) => complain(errorText(e))); }}>Export as markdown</button>
            <div className="hist-pop-label">Folder</div>
            {(projects.find((p) => p.id === c.project)?.categories ?? []).filter((f) => f.id !== c.category).map((f) => (
              <button key={f.id} type="button" role="menuitem" onClick={() => { close(); fileChat(c, f.id); }}><Icon name="folder" /> {f.name}</button>
            ))}
            {c.category && <button type="button" role="menuitem" onClick={() => { close(); fileChat(c, ""); }}>Take out of its folder</button>}
            <button type="button" role="menuitem" onClick={() => { close(); newFolder(c.project, c.id); }}>New folder…</button>
            {projects.filter((p) => p.id !== c.project).length > 0 && <div className="hist-pop-label">Move to</div>}
            {projects.filter((p) => p.id !== c.project).map((p) => (
              <button key={p.id} type="button" role="menuitem" onClick={() => { close(); void change({ action: "conversation.move", id: c.id, project: p.id }); }}>{p.name}</button>
            ))}
            <button type="button" role="menuitem" onClick={() => { close(); setMoving({ id: c.id, title: c.title }); }}>Move to another outpost…</button>
            <div className="hist-pop-sep" />
            <button type="button" role="menuitem" className="danger" onClick={async () => {
              close();
              // What it left behind is listed first, and goes with it; if that can't be read, only the conversation goes.
              const f = await api<Footprint>(`/api/conversation/footprint?id=${encodeURIComponent(c.id)}`).catch(() => null);
              if (!await ask({ title: `Delete "${c.title}"?`, body: f ? undefined : `The ${w("crew")}'s files and its record in the ${w("camp")} folder stay.`, more: f && <FootprintList f={f} />, action: "Delete", danger: true })) return;
              if (await change({ action: "conversation.remove", id: c.id, clean: !!f && !footprintEmpty(f) }) && selected === c.id) setView({ kind: "new" });
            }}>Delete…</button>
          </>
        )}</Menu>
      </li>
    );
  };

  const section = (p: Project) => {
    const list = grouped.get(p.id) ?? [];
    const open = !closed.includes(p.id);
    // A conversation in one of the project's folders is listed in it; the rest are loose, above the folders.
    const cats = p.categories ?? [];
    const loose = list.filter((c) => !c.category || !cats.some((f) => f.id === c.category));
    // The Quartermaster's conversations are listed as they are; a direct chat with a crew member
    // goes in that crew member's group.
    const own = loose.filter((c) => !c.direct);
    const byAgent = new Map<string, Conversation[]>();
    for (const c of loose) if (c.direct) byAgent.set(c.agent, [...(byAgent.get(c.agent) ?? []), c]);
    // The newest few, plus the one you're in if it's further down.
    const shown = own.filter((c, i) => i < SHOWN || c.id === selected);
    const onPage = view.kind === "project" && view.id === p.id;
    const group = ([agent, chats]: [string, Conversation[]]) => {
      const key = `${p.id}:${agent}`;
      const who = S?.characters.find((c) => c.id === agent);
      const name = who?.name ?? crewName(agent);
      const here = chats.some((c) => c.id === selected);
      const isOpen = agentsOpen.includes(key) || here; // the one you're in is never hidden from you
      const running = chats.some((c) => activity[c.id]?.running);
      const needs = chats.reduce((n, c) => n + (activity[c.id]?.needs ?? 0), 0);
      return (
        <li key={key} className={cx("hist-agent", who && cClass(who.name))}>
          <button type="button" className="hist-agent-head" aria-expanded={isOpen} disabled={here && !agentsOpen.includes(key)}
            title={`${chats.length} ${chats.length === 1 ? "chat" : "chats"} with ${name} in ${p.name}${here && !agentsOpen.includes(key) ? " (open because you're in one)" : ""}`}
            onClick={() => toggleAgent(key)}>
            <span className="hist-agent-twist" aria-hidden="true"><Icon name={isOpen ? "chevron" : "chevronRight"} /></span>
            <span className="hist-agent-name">{name}</span>
            {running && <span className="dot live" title="Something is running here" />}
            <span className="hist-agent-count">{chats.length}</span>
            {needs ? <span className="hist-needs" title={`${needs} waiting for your decision`}>{needs}</span> : null}
          </button>
          {isOpen && <ul className="hist-list hist-agent-list">{chats.map((c) => row(c, true))}</ul>}
        </li>
      );
    };
    const folder = (f: Category) => {
      const key = `${p.id}:${f.id}`;
      const chats = list.filter((c) => c.category === f.id);
      const here = chats.some((c) => c.id === selected);
      const isOpen = !foldersClosed.includes(key) || here; // the one you're in is never hidden from you
      const running = chats.some((c) => activity[c.id]?.running);
      const needs = chats.reduce((n, c) => n + (activity[c.id]?.needs ?? 0), 0);
      const takes = (ev: DragEvent) => carrying && carrying.category !== f.id && ev.dataTransfer.types.includes(CHAT_DRAG);
      return (
        <li key={key} className={cx("hist-agent", "hist-folder", dropFolder === key && "drop-into")}
          onDragOver={(ev) => {
            if (!takes(ev)) return;
            ev.preventDefault(); ev.stopPropagation();
            ev.dataTransfer.dropEffect = "move";
            if (dropFolder !== key) setDropFolder(key);
            setDropInto(null);
          }}
          onDragLeave={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setDropFolder((d) => (d === key ? null : d)); }}
          onDrop={(ev) => {
            if (!takes(ev) || !carrying) return;
            ev.preventDefault(); ev.stopPropagation();
            if (carrying.project === p.id) fileChat(carrying, f.id); else void dropInFolder(carrying, p.id, f.id);
            setCarrying(null); setDropFolder(null); setDropInto(null);
          }}>
          {naming?.category === f.id ? nameField(`Rename the folder ${f.name}`) : (
            <div className="hist-folder-row">
              <button type="button" className="hist-agent-head" aria-expanded={isOpen} disabled={here && foldersClosed.includes(key)}
                title={`${chats.length} ${chats.length === 1 ? "conversation" : "conversations"} in ${f.name}${here && foldersClosed.includes(key) ? " (open because you're in one)" : ""}`}
                onClick={() => toggleFolder(key)}>
                <span className="hist-agent-twist" aria-hidden="true"><Icon name={isOpen ? "chevron" : "chevronRight"} /></span>
                <Icon name="folder" />
                <span className="hist-agent-name">{f.name}</span>
                {running && <span className="dot live" title="Something is running here" />}
                <span className="hist-agent-count">{chats.length}</span>
                {needs ? <span className="hist-needs" title={`${needs} waiting for your decision`}>{needs}</span> : null}
              </button>
              <Menu label={`Options for the folder ${f.name}`}>{(close) => (
                <>
                  <button type="button" role="menuitem" onClick={() => { close(); setNaming({ project: p.id, category: f.id, name: f.name }); }}>Rename…</button>
                  <div className="hist-pop-sep" />
                  <button type="button" role="menuitem" className="danger" onClick={async () => {
                    close();
                    if (await ask({ title: `Delete the folder "${f.name}"?`, body: chats.length ? `Its ${chats.length === 1 ? "conversation stays" : `${chats.length} conversations stay`} in ${p.name}, out of any folder.` : "It's empty.", action: "Delete folder", danger: true }))
                      void change({ action: "category.remove", id: p.id, category: f.id });
                  }}>Delete folder</button>
                </>
              )}</Menu>
            </div>
          )}
          {isOpen && (chats.length
            ? <ul className="hist-list hist-agent-list">{chats.map((c) => row(c))}</ul>
            : <div className="hist-empty hist-folder-empty">Drag a conversation here, or file one from its ⋯ menu.</div>)}
        </li>
      );
    };
    const adding = naming?.project === p.id && !naming.category;
    const up = neighbour(p, -1), down = neighbour(p, 1);
    // A conversation from another project moves here; one of this project's own, dropped outside its folders, comes out of its folder.
    const canTake = (ev: DragEvent) => carrying && (carrying.project !== p.id || !!carrying.category) && ev.dataTransfer.types.includes(CHAT_DRAG);
    const canDrop = (ev: DragEvent) => dragging && dragging !== p.id && tier(projects.find((x) => x.id === dragging) ?? p) === tier(p) && ev.dataTransfer.types.includes("text/plain");
    return (
      <section key={p.id} className={cx("hist-project", dragging === p.id && "dragging", dropAt?.id === p.id && (dropAt.after ? "drop-after" : "drop-before"), dropInto === p.id && "drop-into")}
        onDragOver={(ev) => {
          if (canTake(ev)) {
            ev.preventDefault();
            ev.dataTransfer.dropEffect = "move";
            if (dropInto !== p.id) setDropInto(p.id);
            return;
          }
          if (!canDrop(ev)) return;
          ev.preventDefault();
          ev.dataTransfer.dropEffect = "move";
          // Above the middle of its name row goes before it; anywhere lower, after it.
          const head = ev.currentTarget.querySelector(".hist-project-head")!.getBoundingClientRect();
          const after = ev.clientY > head.top + head.height / 2;
          if (dropAt?.id !== p.id || dropAt.after !== after) setDropAt({ id: p.id, after });
        }}
        onDragLeave={(ev) => {
          if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
          setDropAt((d) => (d?.id === p.id ? null : d));
          setDropInto((d) => (d === p.id ? null : d));
        }}
        onDrop={(ev) => {
          if (canTake(ev) && carrying) {
            ev.preventDefault();
            if (carrying.project === p.id) fileChat(carrying, ""); else moveChat(carrying, p.id);
            setCarrying(null); setDropInto(null);
            return;
          }
          if (!canDrop(ev) || !dragging) return;
          ev.preventDefault();
          reorder(dragging, p.id, dropAt?.id === p.id ? dropAt.after : true);
          setDragging(null); setDropAt(null);
        }}>
        <header className={cx("hist-project-head", onPage && "selected")} draggable title="Drag to reorder"
          onDragStart={(ev) => { ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", p.id); setDragging(p.id); }}
          onDragEnd={() => { setDragging(null); setDropAt(null); }}>
          <button type="button" className="hist-project-name" aria-current={onPage ? "page" : undefined} onClick={() => setView({ kind: "project", id: p.id })}
            title={`Open ${p.name}${p.links?.length ? ` (${p.links.map((l) => `links/${l}/`).join(", ")})` : ""}`}>
            <span>{p.pinned && <><Icon name="pin" /> </>}{p.name}</span>
          </button>
          {!open && list.length > 0 && <span className="hist-project-count" title={`${list.length} ${list.length === 1 ? "conversation" : "conversations"} folded away`} aria-hidden="true">{list.length}</span>}
          <button type="button" className="hist-icon hist-chevron" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${p.name}'s conversations${open || !list.length ? "" : ` (${list.length})`}`}
            title={open ? "Hide its conversations" : "Show its conversations"} onClick={() => toggle(p.id)}><Icon name={open ? "chevron" : "chevronRight"} /></button>
          <Menu label={`Options for ${p.name}`}>{(close) => (
            <>
              <button type="button" role="menuitem" onClick={() => { close(); onEditProject(p); }}>Edit…</button>
              <button type="button" role="menuitem" onClick={() => { close(); newFolder(p.id); }}>New folder…</button>
              {up && <button type="button" role="menuitem" onClick={() => { close(); reorder(p.id, up.id, false); }}>Move up</button>}
              {down && <button type="button" role="menuitem" onClick={() => { close(); reorder(p.id, down.id, true); }}>Move down</button>}
              {p.id !== GENERAL && (
                <button type="button" role="menuitem" onClick={() => { close(); void change({ action: "project.pin", id: p.id, pinned: !p.pinned }); }}>{p.pinned ? "Unpin" : "Pin to the top"}</button>
              )}
              {p.id !== GENERAL && (
                <button type="button" role="menuitem" className="danger" onClick={async () => {
                  close();
                  if (await ask({ title: `Delete the project "${p.name}"?`, body: "Its conversations move to General. The folder itself isn't touched.", action: "Delete project", danger: true }) && await change({ action: "project.remove", id: p.id }) && onPage) setView({ kind: "projects" });
                }}>Delete project</button>
              )}
            </>
          )}</Menu>
          <button type="button" className="hist-icon" aria-label={`New conversation in ${p.name}`} title={`New conversation in ${p.name}`}
            onClick={() => setView({ kind: "new", project: p.id })}>+</button>
        </header>
        {open && (list.length || cats.length || adding
          ? <ul className="hist-list">
              {/* Chats in no folder first, then the folders under them. */}
              {shown.map((c) => row(c))}{[...byAgent].map(group)}
              {cats.map(folder)}
              {adding && <li className="hist-agent hist-folder">{nameField(`Name the new folder in ${p.name}`)}</li>}
            </ul>
          : <div className="hist-empty">No conversations yet.</div>)}
        {open && own.length > shown.length && (
          <button type="button" className="hist-all" onClick={() => setView({ kind: "project", id: p.id })}>View all {list.length}</button>
        )}
      </section>
    );
  };

  const panel = (
    <aside className={cx("history", navOpen && "nav-open")} id="history-panel" aria-label="Workspace">
      <nav className="hist-nav">
        {/* Search is always a box at the top, ready to type in; Esc or × clears it. */}
        <div className="hist-search-row hist-search-top">
          <Icon name="search" />
          <input className="hist-search" value={query} placeholder="Search titles and what was said…" aria-label="Search conversations"
            onChange={(ev) => setQuery(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Escape") setQuery(""); }} />
          {query && <button type="button" className="hist-icon" aria-label="Clear the search" title="Clear the search (Esc)" onClick={() => setQuery("")}><Icon name="x" /></button>}
        </div>
        <div className="hist-top">
          <button type="button" className={cx("hist-nav-item", "hist-new", view.kind === "new" && (!view.project || view.project === S?.history.defaultProject) && "selected")} onClick={() => setView({ kind: "new", project: S?.history.defaultProject })}>
            <Icon name="plus" />New conversation
          </button>
        </div>
        {onStartTicket && (
          <button type="button" className="hist-nav-item hist-ticket" title="Pick up a ticket: choose it, check its details, say where and who, and start" onClick={onStartTicket}>
            <Icon name="flag" />Start a ticket
          </button>
        )}
        <div className={cx("hist-nav-row", view.kind === "projects" && "selected")}>
          <button type="button" className="hist-nav-item" aria-current={view.kind === "projects" ? "page" : undefined} onClick={() => setView({ kind: "projects" })}>
            <Icon name="folder" />Projects
          </button>
          <button type="button" className="hist-icon" aria-label="Create project" title="Create project" onClick={onNewProject}>+</button>
        </div>
        <button type="button" className={cx("hist-nav-item", view.kind === "tickets" && "selected")} aria-current={view.kind === "tickets" ? "page" : undefined}
          title={S?.jira?.connected || S?.linear?.connected ? `Your own tickets, and ${[S.jira?.connected && "Jira", S.linear?.connected && "Linear"].filter(Boolean).join(" and ")}'s` : "Your own tickets: work to do, being done, and done"} onClick={() => setView({ kind: "tickets" })}>
          <Icon name="check" />Tickets
        </button>
        <button type="button" className={cx("hist-nav-item", view.kind === "activity" && "selected")} aria-current={view.kind === "activity" ? "page" : undefined}
          title={inbox.total ? `${inboxLabel(inbox)}: open the Inbox` : `What the ${w("camp")} has spent and been doing: usage, stats, automatic work, scheduled jobs and the inbox`}
          onClick={() => setView(inbox.total ? { kind: "activity", tab: "inbox" } : { kind: "activity" })}>
          <Icon name="activity" />Activity{inbox.total > 0 && <span className="count needs" aria-label={`${inbox.total} in the inbox`}>{inbox.total}</span>}
        </button>
        <button type="button" className={cx("hist-nav-item", view.kind === "memory" && "selected")} aria-current={view.kind === "memory" ? "page" : undefined}
          title={`What the ${w("crew")} remembers, and the ${w("camp")}'s wiki`} onClick={() => setView({ kind: "memory" })}>
          <Icon name="layers" />Memory
        </button>
        <button type="button" className={cx("hist-nav-item", view.kind === "all" && "selected")} title="Every run in one feed as it happens, scheduled jobs included" onClick={() => setView({ kind: "all" })}>
          <Icon name="list" />All runs
          {running > 0 && <span className="hist-count">{running} running</span>}
        </button>
      </nav>
      <div className="hist-projects">
        {found ? (
          <>
            {found.results.length === 0 && <div className="hist-empty">Nothing mentions "{found.query}".</div>}
            <ul className="hist-list">
              {found.results.map((r) => {
                const c = history?.conversations.find((x) => x.id === r.id);
                if (!c) return null;
                return (
                  <li key={r.id} className={cx("hist-row", selected === r.id && "selected")}>
                    <button type="button" className="hist-open hist-found" title={c.title} onClick={() => setView({ kind: "conversation", id: r.id })}>
                      <span className="hist-title">{c.title}</span>
                      <small>{(() => { const p = projects.find((x) => x.id === c.project); const f = p?.categories?.find((x) => x.id === c.category); return f ? `${p?.name} / ${f.name}` : p?.name; })()} · {r.snippet}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : projects.map(section)}
      </div>
    </aside>
  );
  const body = (
    <>
      <button type="button" className="hist-narrow-toggle" aria-expanded={navOpen} aria-controls="history-panel" onClick={() => setNavOpen((o) => !o)}>
        <Icon name="list" /><span>Menu</span>
      </button>
      {navOpen && <button type="button" className="hist-scrim" aria-label="Close the menu" tabIndex={-1} onClick={() => setNavOpen(false)} />}
      {panel}
      {moving && <MoveOutpost id={moving.id} title={moving.title} onMoved={moved} onClose={() => setMoving(null)} />}
    </>
  );
  return onHide
    ? <Drawer icon="list" label="Workspace" onHide={onHide} hideLabel="Hide the workspace" hideTitle="Hide the workspace. Its tab brings it back.">{body}</Drawer>
    : body;
});
