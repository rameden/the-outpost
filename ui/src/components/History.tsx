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
import { api, errorText, SLOW_API_TIMEOUT_MS, storeGet, storeSet } from "../services/api.service.ts";
import { activityOf, type View } from "../feed/conversation.ts";
import type { Need } from "../utils/needs.ts";
import { inboxLabel, NO_INBOX, type InboxCount } from "../utils/inbox.ts";
import { runningCount } from "../feed/reducer.ts";
import { exportConversation } from "../feed/exportMarkdown.ts";
import { useFeed, type FeedStore } from "../feed/store.ts";
import { cClass, crewName, cx, when } from "../utils/format.ts";
import { Drawer } from "./bits.tsx";
import { Button, Count, Dot, EmptyState, Icon as PartIcon, Input, LinkButton, Menu, MenuItem, MenuLabel, MenuSeparator, NavItem, NavList, NavSection, Popover, Rail, Spinner } from "../parts/parts.tsx";
import type { RailSide } from "./Zones.tsx";
import type { CampState, Conversation, Footprint, History as HistoryData, Project } from "../types/camp.ts";
import { FootprintList, footprintEmpty } from "./Footprint.tsx";
type Category = NonNullable<Project["categories"]>[number];
import { ask, Confirm } from "./Confirm.tsx";
import { Presence } from "./Presence.tsx";
import { complain, tell } from "./StatusLine.tsx";
import { say } from "../services/bus.service.ts";
import { addressOf } from "../utils/address.ts";
import { MoveOutpost } from "./MoveOutpost.tsx";

import { w } from "../utils/words.ts";
import { doneLast, doneSays } from "../utils/projects.ts";
import { hook } from "../velocity/controls.ts";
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

// A quiet "⋯" button with a menu under it. A pick, a click anywhere else, or Escape closes it.
function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button ref={btn} variant="quiet" small icon="more" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open}
        onClick={(ev) => { ev.stopPropagation(); setOpen((v) => !v); }} />
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} placement="bottom-end">
        <Menu label={label}>{children}</Menu>
      </Popover>
    </>
  );
}

// How long ago, as the row's quiet word: now, 12m, 5h, 2d, 3w, 1y. The whole date is in the row's tooltip.
export function age(iso: string, now = Date.now()): string {
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(min)) return "";
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
  const days = Math.floor(min / (24 * 60));
  return days < 7 ? `${days}d` : days < 365 ? `${Math.floor(days / 7)}w` : `${Math.floor(days / 365)}y`;
}

// What a row says at its right, as NavItem draws it: the decisions waiting as the square count at the row's end,
// and before it the quiet words (something running, in green; otherwise what the caller gives: a mark, how long ago).
function marks({ running, needs, children }: { running?: boolean; needs?: number; children?: ReactNode }) {
  return {
    ...(needs ? { count: needs, needs: true, countTitle: `${needs} waiting for your decision` } : {}),
    running,
    aside: running || children ? <>{children}{running && <span title="Something is running here">running</span>}</> : undefined,
  };
}

// The slim tab History leaves behind while it's closed.
export function HistoryRail({ onShow, side = "start" }: { onShow: () => void; side?: RailSide }) {
  return <Rail side={side} icon="list" label="Workspace" aria-label="Show the workspace" title="Show your conversations, projects, tickets and wiki" onClick={onShow} />;
}

const BUILDING_MS = 2000; // how long between two asks while the camp's search index is being built
const TROUBLE_MS = 10_000; // and while it couldn't be built or used, or the last ask failed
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
  const [found, setFound] = useState<{ query: string; results: { id: string; snippet: string }[]; building?: boolean; trouble?: string; failed?: string } | null>(null);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return void setFound(null);
    let current = true;
    let t: ReturnType<typeof setTimeout>;
    const ask = () => {
      api<{ results: { id: string; snippet: string }[]; building?: boolean; trouble?: string }>(`/api/history/search?q=${encodeURIComponent(q)}`)
        .then((r) => {
          if (!current) return;
          setFound({ query: q, results: r.results, building: r.building, trouble: r.trouble });
          // Some may be missing: asked again until the index is there.
          if (r.building || r.trouble) t = setTimeout(ask, r.building ? BUILDING_MS : TROUBLE_MS);
        }, (e) => {
          if (!current) return;
          // What the last ask for the same words found stays up, with what it said of itself.
          setFound((had) => ({ ...(had?.query === q ? had : { query: q, results: [] }), failed: errorText(e) }));
          t = setTimeout(ask, TROUBLE_MS);
        });
    };
    t = setTimeout(ask, 180);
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
    <Input className="hist-field" autoFocus aria-label={label} placeholder="Folder name" value={naming.name} maxLength={60}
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
  // Done conversations sit under an Archived header in their folder or project, folded until you open it.
  const [archivedOpen, setArchivedOpen] = useState<string[]>(() => { try { return JSON.parse(storeGet("camp-archived-open") ?? "[]") as string[]; } catch { return []; } });
  function toggleArchived(key: string) {
    setArchivedOpen((list) => {
      const next = list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
      storeSet("camp-archived-open", JSON.stringify(next.slice(-200)));
      return next;
    });
  }
  function toggleAgent(key: string) {
    setAgentsOpen((list) => {
      const next = list.includes(key) ? list.filter((x) => x !== key) : [...list, key];
      storeSet("camp-agents-open", JSON.stringify(next.slice(-100)));
      return next;
    });
  }

  // What needs you in each conversation, other than a decision (which has its own count).
  const waits = new Map<string, Need[]>();
  for (const n of needs ?? []) if (n.kind !== "decision" && n.kind !== "held") waits.set(n.conversation, [...(waits.get(n.conversation) ?? []), n]);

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

  // Deleting one. The question is up at once; what the conversation left behind is read while it
  // shows (that can take a while), and Delete waits for it. What's listed goes with it; if it
  // can't be read, only the conversation goes. Once you've said yes it stays up, busy, until it's gone.
  // footprint: undefined while it's being read, null when it couldn't be.
  const [deleting, setDeleting] = useState<{ id: string; title: string; footprint?: Footprint | null; busy?: boolean } | null>(null);
  const deletingRef = useRef(deleting);
  const setDeletingNow = (d: typeof deleting) => { deletingRef.current = d; setDeleting(d); };
  const askDelete = (c: Conversation) => {
    const asked = { id: c.id, title: c.title };
    setDeletingNow(asked);
    void api<Footprint>(`/api/conversation/footprint?id=${encodeURIComponent(c.id)}`, undefined, { timeoutMs: SLOW_API_TIMEOUT_MS }).catch(() => null)
      .then((f) => { if (deletingRef.current === asked) setDeletingNow({ ...asked, footprint: f }); }); // not if it was cancelled meanwhile
  };
  const confirmDelete = async () => {
    const d = deletingRef.current;
    if (!d || d.busy || d.footprint === undefined) return;
    setDeletingNow({ ...d, busy: true });
    const gone = await change({ action: "conversation.remove", id: d.id, clean: !!d.footprint && !footprintEmpty(d.footprint) });
    setDeletingNow(null);
    if (gone && selected === d.id) setView({ kind: "new" });
  };

  // grouped: it sits under its crew member's name already, so the title doesn't repeat it.
  const row = (c: Conversation, grouped = false) => {
    const a = activity[c.id];
    const li = cx("hist-row", carrying?.id === c.id && "dragging", c.done && "done");
    if (renaming?.id === c.id) return (
      <li key={c.id} className={li}>
        <Input className="hist-field" autoFocus aria-label="Rename this conversation" value={renaming.title} maxLength={200}
          onFocus={(ev) => ev.currentTarget.select()} onChange={(ev) => setRenaming({ id: c.id, title: ev.target.value })} onBlur={() => finishRename(true)}
          onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); finishRename(true); } else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); finishRename(false); } }} />
      </li>
    );
    return (
      <NavItem key={c.id} {...hook("conversation", c.id)} thread={a?.running ? "live" : "idle"} current={selected === c.id ? "page" : undefined} title={`${c.title}\n${when(c.updated)}`}
        onClick={() => setView({ kind: "conversation", id: c.id })}
        row={{ className: li, draggable: true,
          onDragStart: (ev) => { ev.stopPropagation(); ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData(CHAT_DRAG, c.id); setCarrying(c); },
          onDragEnd: () => { setCarrying(null); setDropInto(null); } }}
        {...marks({ running: a?.running, needs: a?.needs, children: (c.via === "slack" || (!a?.needs && waits.get(c.id)?.length) || !a?.running) && <>
          {c.via === "slack" && <span className="hist-via" title="Started from Slack: answers are posted back in its Slack thread">Slack</span>}
          {!a?.needs && waits.get(c.id)?.map((n) => <span key={n.key} className={cx("hist-mark", n.kind)} title={n.says}>{n.kind === "pr" ? "PR" : n.kind === "failed" ? "!" : <Dot color="var(--accent)" />}</span>)}
          {!a?.running && <span className="hist-age" aria-hidden="true">{age(c.updated)}</span>}
        </> })}
        after={<RowMenu label={`Options for ${c.title}`}>
          <MenuItem onClick={() => setRenaming({ id: c.id, title: c.title })}>Rename…</MenuItem>
          {c.done
            ? <MenuItem title="Back among the open ones. Its ticket closing won't mark it again." onClick={() => void change({ action: "conversation.done", id: c.id, done: false })}>Not done</MenuItem>
            : <MenuItem title="Moves it under Archived in its folder or project. Replying in it takes the mark off." onClick={() => void change({ action: "conversation.done", id: c.id, done: true })}>Mark as done</MenuItem>}
          <MenuItem onClick={() => void copyLink(c.id)}>Copy link</MenuItem>
          <MenuItem title="Save what you asked and the answers you saw, as a Markdown file" onClick={() => exportConversation(c).catch((e) => complain(errorText(e)))}>Export as markdown</MenuItem>
          <MenuLabel>Folder</MenuLabel>
          {(projects.find((p) => p.id === c.project)?.categories ?? []).filter((f) => f.id !== c.category).map((f) => (
            <MenuItem key={f.id} icon="folder" onClick={() => fileChat(c, f.id)}>{f.name}</MenuItem>
          ))}
          {c.category && <MenuItem onClick={() => fileChat(c, "")}>Take out of its folder</MenuItem>}
          <MenuItem onClick={() => newFolder(c.project, c.id)}>New folder…</MenuItem>
          {projects.filter((p) => p.id !== c.project).length > 0 && <MenuLabel>Move to</MenuLabel>}
          {projects.filter((p) => p.id !== c.project).map((p) => (
            <MenuItem key={p.id} onClick={() => void change({ action: "conversation.move", id: c.id, project: p.id })}>{p.name}</MenuItem>
          ))}
          <MenuItem onClick={() => setMoving({ id: c.id, title: c.title })}>Move to another outpost…</MenuItem>
          <MenuSeparator />
          <MenuItem danger onClick={() => askDelete(c)}>Delete…</MenuItem>
        </RowMenu>}>
        {c.done && !a?.running && <span className="hist-done" title={doneSays(c.done)}><PartIcon name="check" /><span className="pc-sr">{doneSays(c.done)}</span></span>}
        {c.direct && !grouped ? `${crewName(c.agent)} · ` : ""}{c.title}
      </NavItem>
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
    const own = loose.filter((c) => !c.direct && !c.done);
    const ownDone = loose.filter((c) => !c.direct && c.done);
    const byAgent = new Map<string, Conversation[]>();
    for (const c of loose) if (c.direct) byAgent.set(c.agent, [...(byAgent.get(c.agent) ?? []), c]);
    // The newest few, plus the one you're in if it's further down.
    const shown = own.filter((c, i) => i < SHOWN || c.id === selected);
    const onPage = view.kind === "project" && view.id === p.id;
    // The done ones of a folder, or of the project's loose conversations, under one header.
    const archived = (key: string, chats: Conversation[], where: string) => {
      if (!chats.length) return null;
      const here = chats.some((c) => c.id === selected);
      const isOpen = archivedOpen.includes(key) || here; // the one you're in is never hidden from you
      return (
        <NavItem key={key} icon={isOpen ? "chevron" : "chevronRight"} row={{ className: "hist-group hist-archived" }}
          aria-expanded={isOpen} disabled={here && !archivedOpen.includes(key)} count={chats.length}
          title={`${chats.length} done ${chats.length === 1 ? "conversation" : "conversations"} in ${where}${here && !archivedOpen.includes(key) ? " (open because you're in one)" : ""}`}
          onClick={() => toggleArchived(key)}
          after={isOpen ? <NavList>{chats.map((c) => row(c))}</NavList> : null}>
          Archived
        </NavItem>
      );
    };
    const group = ([agent, chats]: [string, Conversation[]]) => {
      const key = `${p.id}:${agent}`;
      const who = S?.characters.find((c) => c.id === agent);
      const name = who?.name ?? crewName(agent);
      const here = chats.some((c) => c.id === selected);
      const isOpen = agentsOpen.includes(key) || here; // the one you're in is never hidden from you
      const running = chats.some((c) => activity[c.id]?.running);
      const needs = chats.reduce((n, c) => n + (activity[c.id]?.needs ?? 0), 0);
      return (
        <NavItem key={key} icon={isOpen ? "chevron" : "chevronRight"} row={{ className: cx("hist-group", who && cClass(who.name)) }}
          aria-expanded={isOpen} disabled={here && !agentsOpen.includes(key)} count={chats.length} {...marks({ running, needs })}
          title={`${chats.length} ${chats.length === 1 ? "chat" : "chats"} with ${name} in ${p.name}${here && !agentsOpen.includes(key) ? " (open because you're in one)" : ""}`}
          onClick={() => toggleAgent(key)}
          after={isOpen ? <NavList>{chats.map((c) => row(c, true))}</NavList> : null}>
          {name}
        </NavItem>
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
      const drop = {
        onDragOver: (ev: DragEvent) => {
          if (!takes(ev)) return;
          ev.preventDefault(); ev.stopPropagation();
          ev.dataTransfer.dropEffect = "move";
          if (dropFolder !== key) setDropFolder(key);
          setDropInto(null);
        },
        onDragLeave: (ev: DragEvent) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setDropFolder((d) => (d === key ? null : d)); },
        onDrop: (ev: DragEvent) => {
          if (!takes(ev) || !carrying) return;
          ev.preventDefault(); ev.stopPropagation();
          if (carrying.project === p.id) fileChat(carrying, f.id); else void dropInFolder(carrying, p.id, f.id);
          setCarrying(null); setDropFolder(null); setDropInto(null);
        },
      };
      const inside = isOpen && (chats.length
        ? <NavList>{chats.filter((c) => !c.done).map((c) => row(c))}{archived(`${key}:archived`, chats.filter((c) => c.done), f.name)}</NavList>
        : <div className="hist-empty"><EmptyState quiet title="Drag a conversation here, or file one from its ⋯ menu." /></div>);
      if (naming?.category === f.id) return <li key={key} className="hist-group hist-folder" {...drop}>{nameField(`Rename the folder ${f.name}`)}{inside}</li>;
      return (
        <NavItem key={key} icon={isOpen ? "chevron" : "chevronRight"} row={{ className: cx("hist-group", "hist-folder", dropFolder === key && "drop-into"), ...drop }}
          aria-expanded={isOpen} disabled={here && foldersClosed.includes(key)} count={chats.length} {...marks({ running, needs })}
          title={`${chats.length} ${chats.length === 1 ? "conversation" : "conversations"} in ${f.name}${here && foldersClosed.includes(key) ? " (open because you're in one)" : ""}`}
          onClick={() => toggleFolder(key)}
          after={<>
            <RowMenu label={`Options for the folder ${f.name}`}>
              <MenuItem onClick={() => setNaming({ project: p.id, category: f.id, name: f.name })}>Rename…</MenuItem>
              <MenuSeparator />
              <MenuItem danger onClick={async () => {
                if (await ask({ title: `Delete the folder "${f.name}"?`, body: chats.length ? `Its ${chats.length === 1 ? "conversation stays" : `${chats.length} conversations stay`} in ${p.name}, out of any folder.` : "It's empty.", action: "Delete folder", danger: true }))
                  void change({ action: "category.remove", id: p.id, category: f.id });
              }}>Delete folder</MenuItem>
            </RowMenu>
            {inside}
          </>}>
          <PartIcon name="folder" /> {f.name}
        </NavItem>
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
        <NavSection className="hist-project-head" draggable title="Drag to reorder"
          onDragStart={(ev) => { ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", p.id); setDragging(p.id); }}
          onDragEnd={() => { setDragging(null); setDropAt(null); }}
          label={<LinkButton {...hook("project", p.id)} icon={false} className="hist-project-name" aria-current={onPage ? "page" : undefined} onClick={() => setView({ kind: "project", id: p.id })}
            title={`Open ${p.name}${p.links?.length ? ` (${p.links.map((l) => `links/${l}/`).join(", ")})` : ""}`}>
            {p.pinned && <PartIcon name="pin" />}<span>{p.name}</span>
          </LinkButton>}
          actions={<span className="hist-head-tools">
            {!open && list.length > 0 && <span title={`${list.length} ${list.length === 1 ? "conversation" : "conversations"} folded away`} aria-hidden="true"><Count>{list.length}</Count></span>}
            <Button variant="quiet" small icon={open ? "chevron" : "chevronRight"} aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} ${p.name}'s conversations${open || !list.length ? "" : ` (${list.length})`}`}
              title={open ? "Hide its conversations" : "Show its conversations"} onClick={() => toggle(p.id)} />
            <RowMenu label={`Options for ${p.name}`}>
              <MenuItem onClick={() => onEditProject(p)}>Edit…</MenuItem>
              <MenuItem onClick={() => newFolder(p.id)}>New folder…</MenuItem>
              {up && <MenuItem onClick={() => reorder(p.id, up.id, false)}>Move up</MenuItem>}
              {down && <MenuItem onClick={() => reorder(p.id, down.id, true)}>Move down</MenuItem>}
              {p.id !== GENERAL && <MenuItem onClick={() => void change({ action: "project.pin", id: p.id, pinned: !p.pinned })}>{p.pinned ? "Unpin" : "Pin to the top"}</MenuItem>}
              {p.id !== GENERAL && <MenuSeparator />}
              {p.id !== GENERAL && (
                <MenuItem danger onClick={async () => {
                  if (await ask({ title: `Delete the project "${p.name}"?`, body: "Its conversations move to General. The folder itself isn't touched.", action: "Delete project", danger: true }) && await change({ action: "project.remove", id: p.id }) && onPage) setView({ kind: "projects" });
                }}>Delete project</MenuItem>
              )}
            </RowMenu>
            <Button variant="quiet" small icon="plus" aria-label={`New conversation in ${p.name}`} title={`New conversation in ${p.name}`}
              onClick={() => setView({ kind: "new", project: p.id })} />
          </span>} />
        {open && (list.length || cats.length || adding
          ? <NavList label={p.name}>
              {/* Chats in no folder first, then the folders under them. */}
              {shown.map((c) => row(c))}{[...byAgent].map(group)}
              {cats.map(folder)}
              {archived(`${p.id}::archived`, ownDone, p.name)}
              {adding && <li className="hist-group hist-folder">{nameField(`Name the new folder in ${p.name}`)}</li>}
            </NavList>
          : <div className="hist-empty"><EmptyState quiet title="No conversations yet." /></div>)}
        {open && own.length > shown.length && (
          <Button variant="quiet" small className="hist-all" onClick={() => setView({ kind: "project", id: p.id })}>View all {list.length}</Button>
        )}
      </section>
    );
  };

  const here = (on: boolean) => (on ? "page" as const : undefined);
  const panel = (
    <aside className={cx("history", navOpen && "nav-open")} id="history-panel" aria-label="Workspace">
      <nav className="hist-nav">
        {/* Search is always a box at the top, ready to type in; Esc or × clears it. */}
        <div className="hist-find">
          <Input value={query} placeholder="Search titles and what was said…" aria-label="Search conversations"
            onChange={(ev) => setQuery(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Escape") setQuery(""); }} />
          {query && <Button variant="quiet" small icon="x" aria-label="Clear the search" title="Clear the search (Esc)" onClick={() => setQuery("")} />}
        </div>
        {/* As the NavList card has it: a bordered button over the list, not one of its rows. */}
        <Button {...hook("new")} icon="plus" className="hist-new" aria-current={here(view.kind === "new" && (!view.project || view.project === S?.history.defaultProject))} onClick={() => setView({ kind: "new", project: S?.history.defaultProject })}>
          New conversation
        </Button>
        <NavList label="Places">
          {onStartTicket && (
            <NavItem icon="flag" title="Pick up a ticket: choose it, check its details, say where and who, and start" onClick={onStartTicket}>Start a ticket</NavItem>
          )}
          <NavItem icon="folder" current={here(view.kind === "projects")} onClick={() => setView({ kind: "projects" })}
            after={<Button variant="quiet" small icon="plus" aria-label="Create project" title="Create project" onClick={onNewProject} />}>
            Projects
          </NavItem>
          <NavItem {...hook("tickets")} icon="checklist" current={here(view.kind === "tickets")} onClick={() => setView({ kind: "tickets" })}
            title={S?.jira?.connected || S?.linear?.connected ? `Your own tickets, and ${[S.jira?.connected && "Jira", S.linear?.connected && "Linear"].filter(Boolean).join(" and ")}'s` : "Your own tickets: work to do, being done, and done"}>
            Tickets
          </NavItem>
          <NavItem icon="activity" current={here(view.kind === "activity")}
            title={inbox.total ? `${inboxLabel(inbox)}: open the Inbox` : `What the ${w("camp")} has spent and been doing: usage, stats, automatic work, scheduled jobs and the inbox`}
            {...(inbox.total > 0 ? { count: inbox.total, needs: inbox.waiting > 0, countTitle: `${inbox.total} in the inbox` } : {})}
            onClick={() => setView(inbox.total ? { kind: "activity", tab: "inbox" } : { kind: "activity" })}>
            Activity
          </NavItem>
          <NavItem {...hook("memory")} icon="layers" current={here(view.kind === "memory")} title={`What the ${w("crew")} remembers, and the ${w("camp")}'s wiki`} onClick={() => setView({ kind: "memory" })}>
            Memory
          </NavItem>
          <NavItem icon="list" current={here(view.kind === "all")} title="Every run in one feed as it happens, scheduled jobs included" onClick={() => setView({ kind: "all" })}
            aside={running > 0 && `${running} running`} running>
            All runs
          </NavItem>
        </NavList>
      </nav>
      <div className="hist-projects">
        {found ? (
          <>
            {found.results.length === 0 && <div className="hist-empty">{found.failed
              ? <EmptyState quiet title={`The search for "${found.query}" didn't come back.`}>{found.failed} This looks again by itself.</EmptyState>
              : <EmptyState quiet title={found.building || found.trouble ? `Nothing yet mentions "${found.query}".` : `Nothing mentions "${found.query}".`} />}</div>}
            {found.building && <p className="hist-building" role="status">The search index is still being built, so some may be missing. This looks again by itself.</p>}
            {found.trouble && <p className="hist-building" role="status">Only conversations with exactly these words are found, so some may be missing. {found.trouble} This looks again by itself.</p>}
            {found.failed && found.results.length > 0 && <p className="hist-building" role="status">These are from the last search that came back. Looking again failed: {found.failed} This tries again by itself.</p>}
            <NavList label="Found">
              {found.results.map((r) => {
                const c = history?.conversations.find((x) => x.id === r.id);
                if (!c) return null;
                const p = projects.find((x) => x.id === c.project), f = p?.categories?.find((x) => x.id === c.category);
                return (
                  <NavItem key={r.id} current={here(selected === r.id)} row={{ className: "hist-row hist-found" }} title={c.title} onClick={() => setView({ kind: "conversation", id: r.id })}>
                    {c.title}<small>{f ? `${p?.name} / ${f.name}` : p?.name} · {r.snippet}</small>
                  </NavItem>
                );
              })}
            </NavList>
          </>
        ) : projects.map(section)}
      </div>
    </aside>
  );
  const body = (
    <>
      <Rail side="flat" icon="list" label="Menu" className="hist-narrow-toggle" aria-expanded={navOpen} aria-controls="history-panel" onClick={() => setNavOpen((o) => !o)} />
      {/* Behind the open menu on a narrow window: a press there closes it (so does Esc). */}
      {navOpen && <div className="hist-scrim" aria-hidden="true" onClick={() => setNavOpen(false)} />}
      {panel}
      <Presence>{deleting && (
        <Confirm title={`Delete "${deleting.title}"?`} action="Delete" danger busy={deleting.busy} ready={deleting.footprint !== undefined}
          onConfirm={() => void confirmDelete()} onCancel={() => setDeletingNow(null)}>
          {deleting.footprint === undefined ? <Spinner label="Looking at what it left behind…" />
            : deleting.footprint ? <FootprintList f={deleting.footprint} />
            : <p>The {w("crew")}'s files and its record in the {w("camp")} folder stay.</p>}
        </Confirm>
      )}</Presence>
      {moving && <MoveOutpost id={moving.id} title={moving.title} onMoved={moved} onClose={() => setMoving(null)} />}
    </>
  );
  return onHide
    ? <Drawer icon="list" label="Workspace" onHide={onHide} hideLabel="Hide the workspace" hideTitle="Hide the workspace. Its tab brings it back.">{body}</Drawer>
    : body;
});
