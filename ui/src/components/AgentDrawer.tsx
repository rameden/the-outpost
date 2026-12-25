// One crew member's page, as a drawer: chat with them, their runs and each run's steps, their
// memory (editable), the files they've made, and what they are (tools, skills, stats).
//
// It's the catalog's AgentDrawer card: a Drawer with Tabs, Bubbles and ToolLines for the chat, a
// Composer at the foot, and each run a small ruled card with a Pill for how it ended.

import { costWords } from "../../../src/shared/runners.ts";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { say } from "../services/bus.service.ts";
import { api, errorText, outputUrl } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { liveEnd, liveKey, type CrewStatus } from "../feed/reducer.ts";
import { useFeed, type FeedStore, type RunEvent } from "../feed/store.ts";
import { cClass, clock, dayLabel, isImagePath, kTok, leadName, plural, shortModel, spaced, stripFrontmatter, took, when, moneySaid, moneyShort } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import type { AgentDetail, CampEvent, CampState, SendResult, Transcript, TranscriptPart } from "../types/camp.ts";
import type { OpenPicker } from "./Crew.tsx";
import { Clamp, Empty } from "./bits.tsx";
import { partCrew, ringOf } from "./CrewPicture.tsx";
import { Bubble, Button, Composer, Drawer, LinkButton, NavItem, NavList, Pill, Tabs, TextArea, ToolLine, type Crew as PartCrew } from "../parts/parts.tsx";
import { VelocitySpot } from "../velocity/spot.tsx";
import { About } from "./About.tsx";
import { streakLine } from "../utils/crewbadges.ts";

import { w, a as an, atCamp } from "../utils/words.ts";
export type AgentTab = "chat" | "runs" | "memory" | "outputs" | "about";
// The colour a part draws them in: their own if they're one of the seven, and otherwise the class of a
// member you added (cClass), which the drawer and their bubbles carry.
const TABS: [AgentTab, string][] = [["chat", "Chat"], ["runs", "Runs"], ["memory", "Memory"], ["outputs", "Outputs"], ["about", "About"]];
const sourceLabel = (source: string): string | undefined => ({ user: "You", direct: "You", discord: "You (Discord)", brief: `${leadName()}'s brief`, job: "Scheduled job" } as Record<string, string>)[source];

// ---------- A run's steps: what they were asked, what they said, each tool call and its result ----------
const short = (v: unknown, n = 600) => { const t = typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? ""; return t.length > n ? t.slice(0, n) + "…" : t; };

function transcriptSteps(s: Transcript) {
  const steps: { label: string; text: string; tool?: string; mono?: boolean }[] = []; // tool: its name, for a call
  for (const m of s.messages ?? []) {
    const parts: TranscriptPart[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content ?? [];
    for (const p of parts) {
      if (p.type === "text" && p.text?.trim()) steps.push({ label: m.role === "user" ? "Asked" : "Said", text: short(p.text.replace(/^\(Sent directly by the user[^)]*\)\s*/, ""), 1500) });
      else if (p.type === "tool_use" || p.type === "server_tool_use") steps.push({ label: `Used ${p.name}`, text: short(p.input), tool: p.name ?? "tool", mono: true });
      else if (p.type === "tool_result") steps.push({ label: "Got back", text: short(Array.isArray(p.content) ? p.content.map((c) => c.text ?? `[${c.type}]`).join("\n") : p.content ?? ""), mono: true });
      else if (p.type === "image" || p.type === "document") steps.push({ label: "Attached", text: `[${p.type}]` });
    }
  }
  return steps;
}

// A "show the steps" button and, once opened, the steps themselves (loaded on first open): a label and
// what was said or sent, one row each. With `lines`, a tool call is the catalog's ToolLine, as in the chat.
function useTranscript(agentId: string, file: string | undefined, closedLabel: string, lines?: PartCrew) {
  const [state, setState] = useState<"closed" | "loading" | "open" | "failed">("closed");
  const [steps, setSteps] = useState<ReturnType<typeof transcriptSteps>>([]);
  async function toggle() {
    if (state === "open") return setState("closed");
    if (!file) return;
    setState("loading");
    try {
      setSteps(transcriptSteps(await api<Transcript>(`/api/agent/session?id=${encodeURIComponent(agentId)}&file=${encodeURIComponent(file)}`)));
      setState("open");
    } catch { setState("failed"); }
  }
  const label = state === "open" ? "Hide steps" : state === "loading" ? "Loading…" : state === "failed" ? "Couldn't load" : closedLabel;
  const view = state !== "open" ? null : (
    <div className="agent-steps">
      {steps.map((s, i) => (s.tool && lines
        ? <ToolLine key={i} tool={s.tool} input={s.text} crew={lines} />
        : <div key={i} className="agent-step"><b>{s.label}</b><pre className={s.mono ? "mono" : undefined}>{s.text}</pre></div>))}
      {!steps.length && <div className="pc-meta">No steps recorded.</div>}
    </div>
  );
  return { label, toggle, view };
}

// ---------- Chat ----------
// Work happening right now, shown under the saved conversation until the run ends and is saved.
type LiveItem =
  | { kind: "you"; id: number; text: string }
  | { kind: "note"; id: number; text: string }
  | { kind: "brief"; id: number }
  | { kind: "agent"; id: number; text: string; streaming: boolean }
  | { kind: "tool"; id: number; tool: string; input: string };
type Live = { items: LiveItem[]; open: Record<string, number>; next: number };
type LiveAction = { type: "clear" } | { type: "you"; text: string; note?: string } | { type: "event"; event: CampEvent; briefed: boolean }
  | { type: "events"; events: readonly { event: CampEvent; briefed: boolean }[] } | { type: "seed"; events: readonly RunEvent[] };
const noLive: Live = { items: [], open: {}, next: 1 };

function liveReducer(s: Live, a: LiveAction): Live {
  if (a.type === "clear") return noLive;
  if (a.type === "events") return a.events.reduce((st, { event, briefed }) => liveReducer(st, { type: "event", event, briefed }), s);
  // Opened partway through a run: replay what it has done so far.
  if (a.type === "seed") return a.events.reduce((st, { event, briefed, you }) =>
    liveReducer(you ? liveReducer(st, { type: "you", text: you }) : st, { type: "event", event, briefed }), noLive);
  if (a.type === "you") {
    const items: LiveItem[] = [...s.items, { kind: "you", id: s.next, text: a.text }];
    if (a.note) items.push({ kind: "note", id: s.next + 1, text: a.note });
    return { ...s, items, next: s.next + 2 };
  }
  const e = a.event;
  let { items, open, next } = s;
  if (e.type === "dispatch" && a.briefed) items = [...items, { kind: "brief", id: next++ }];
  if (e.type === "text_delta") {
    const key = liveKey(e);
    if (open[key]) items = items.map((it) => (it.id === open[key] && it.kind === "agent" ? { ...it, text: it.text + e.delta } : it));
    else { open = { ...open, [key]: next }; items = [...items, { kind: "agent", id: next++, text: e.delta, streaming: true }]; }
  }
  if (e.type === "text") {
    const key = liveKey(e);
    if (open[key]) items = items.map((it) => (it.id === open[key] && it.kind === "agent" ? { ...it, text: e.text, streaming: false } : it));
    else items = [...items, { kind: "agent", id: next++, text: e.text, streaming: false }];
    const { [key]: _done, ...rest } = open;
    open = rest;
  }
  // A tool call, a retry after a cut-off reply, Auto switching model: the feed's rule (liveEnd).
  const end = liveEnd(e);
  if (end && "who" in e && typeof e.who === "string" && open[liveKey(e)]) {
    const { [liveKey(e)]: id, ...rest } = open;
    open = rest;
    items = end === "drop" ? items.filter((it) => it.id !== id) : items.map((it) => (it.id === id && it.kind === "agent" ? { ...it, streaming: false } : it));
  }
  if (e.type === "tool") items = [...items, { kind: "tool", id: next++, tool: e.tool, input: e.input }];
  return { items, open, next };
}

// Memoised, like each live item below: a reply streaming in redraws only its own bubble, not the
// whole conversation above it.
const SessionBubbles = memo(function SessionBubbles({ a, s }: { a: AgentDetail; s: AgentDetail["sessions"][number] }) {
  const steps = useTranscript(a.id, s.file, "How they did it", partCrew(a.id));
  const fromYou = ["user", "direct", "discord"].includes(s.source);
  return (
    <>
      <Bubble from={fromYou ? "you" : "brief"}>{fromYou ? s.task : `${sourceLabel(s.source) ?? s.source}: ${s.task}`}</Bubble>
      <Bubble from="agent" crew={partCrew(a.id)} meta={<>
        <span>{clock(s.time)}</span>
        {s.status !== "done" && <Pill tone="bad">{spaced(s.status)}</Pill>}
        <LinkButton inherit icon={false} onClick={steps.toggle}>{steps.label}</LinkButton>
      </>}>
        <Markdown text={s.result || "(no reply)"} />
        {steps.view}
      </Bubble>
    </>
  );
});

const LiveBubble = memo(function LiveBubble({ it, crew }: { it: LiveItem; crew: PartCrew }) {
  return it.kind === "you" ? <Bubble from="you">{it.text}</Bubble>
    : it.kind === "note" ? <div className="agent-day">{it.text}</div>
    : it.kind === "brief" ? <Bubble from="brief">The {leadName()} sent them on {an("quest")}…</Bubble>
    : it.kind === "tool" ? <ToolLine tool={it.tool} input={it.input} crew={crew} />
    : <Bubble from="agent" crew={crew}><Markdown text={it.text} className={it.streaming ? "live" : undefined} /></Bubble>;
});

function Chat({ a, live }: { a: AgentDetail; live: LiveItem[] }) {
  let lastDay = "";
  return (
    <div className="agent-chat">
      {!a.sessions.length && !live.length && <Empty title="No conversations yet">Say hello: ask the {a.name} who they are, or give them something from their line of work.</Empty>}
      {a.sessions.map((s) => {
        const day = dayLabel(s.time);
        const header = day !== lastDay ? <div className="agent-day">{day}</div> : null;
        lastDay = day;
        return <Fragment key={s.file}>{header}<SessionBubbles a={a} s={s} /></Fragment>;
      })}
      {live.map((it) => <LiveBubble key={it.id} it={it} crew={partCrew(a.id)} />)}
    </div>
  );
}

// ---------- Runs ----------
function Run({ a, q }: { a: AgentDetail; q: AgentDetail["runs"][number] }) {
  const steps = useTranscript(a.id, q.session, "Show steps");
  const u = q.usage;
  const ok = q.status === "done";
  return (
    <li className="agent-run">
      <div className="agent-run__top">
        <Pill tone={ok ? "done" : "bad"}>{spaced(q.status)}</Pill>
        {q.kind === "job" ? `Job: ${q.job ?? "scheduled"}` : q.kind === "velocity" ? "Velocity" : q.kind === "expedition" ? w("Expedition") : w("Quest")}
        <time>{when(q.time)}</time>
      </div>
      <div className="agent-run__meta">
        <b>{costWords(q.runtime, moneySaid(q.cost, q.guessedUsd))}</b> · {took(q.seconds)} · {q.turns} {plural(q.turns, "turn")} · {kTok(u.input + u.cacheRead + u.cacheWrite)} in · {kTok(u.output)} out · {shortModel(q.model)} · {q.effort ?? "default"}
      </div>
      <Clamp><b>Asked</b> {q.task}</Clamp>
      <Clamp><b>Result</b> {q.result}</Clamp>
      {q.session ? <div><LinkButton icon={false} onClick={steps.toggle}>{steps.label}</LinkButton></div> : <p className="agent-note">Steps weren't recorded for this older run.</p>}
      {steps.view}
    </li>
  );
}

// ---------- Memory ----------
function Memory({ a, onOpenMemory }: { a: AgentDetail; onOpenMemory: () => void }) {
  const [text, setText] = useState(a.memory);
  const [kept, setKept] = useState(a.memory); // what's saved: Save is off until the text differs from it
  const [saved, setSaved] = useState("");
  async function save() {
    try { await api("/api/agent/memory", { id: a.id, text }); setKept(text); setSaved("Saved."); }
    catch (e) { setSaved(errorText(e)); }
  }
  return (
    <>
      <p className="agent-note">What the {a.name} remembers between sessions, loaded into every run. They add to it with their remember tool; edit here to correct or remove things. Their name, role, and personality aren't stored here and can't change.</p>
      <TextArea className="pc-mono-area agent-memory" aria-label={`${a.name}'s memory`} value={text} onChange={(ev) => { setText(ev.target.value); setSaved(""); }} />
      <div className="agent-saverow">
        <Button small variant="primary" disabled={text === kept} onClick={() => void save()}>Save memory</Button>
        <span role="status">{saved}</span>
        <LinkButton title="Their lines, one by one, on the Memory page" onClick={onOpenMemory}>Open in Memory</LinkButton>
      </div>
    </>
  );
}

// ---------- Outputs ----------
function OutputView({ a, path, onBack }: { a: AgentDetail; path: string; onBack: () => void }) {
  const image = isImagePath(path);
  const [file, setFile] = useState<{ text?: string; binary?: boolean; size?: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (image) return;
    let gone = false;
    api<{ text?: string; binary?: boolean; size?: number }>(`/api/agent/output?id=${encodeURIComponent(a.id)}&path=${encodeURIComponent(path)}`).then(
      (r) => { if (!gone) setFile(r); },
      (e) => { if (!gone) setError(errorText(e)); },
    );
    return () => { gone = true; };
  }, [a.id, path, image]);
  return (
    <div className="agent-viewer">
      <div className="agent-viewer__head"><Button small variant="quiet" icon="back" onClick={onBack}>Files</Button><code title={path}>{path}</code></div>
      {image ? <img src={outputUrl(a.id, path)} alt={path} />
        : error ? <p className="agent-note">{error}</p>
        : !file ? <p className="agent-note">Loading…</p>
        : file.binary ? <p className="agent-note">Binary file ({Math.round((file.size ?? 0) / 1024)} KB), open it from {path}.</p>
        : /\.md$/i.test(path) ? <Markdown text={stripFrontmatter(file.text ?? "")} />
        : <pre>{file.text}</pre>}
    </div>
  );
}

function Outputs({ a }: { a: AgentDetail }) {
  const [open, setOpen] = useState<string | null>(null);
  if (open) return <OutputView a={a} path={open} onBack={() => setOpen(null)} />;
  if (!a.outputs.length) return <Empty title="No files yet">Files the {a.name} makes for you land in camp/agents/{a.id}/outputs/.</Empty>;
  const prefix = `camp/agents/${a.id}/outputs/`;
  return (
    <NavList label={`Files the ${a.name} has made`}>
      {a.outputs.map((f) => (
        <NavItem key={f.path} icon={isImagePath(f.path) ? "image" : "file"} aside={`${Math.max(1, Math.round(f.size / 1024))} KB · ${when(f.modified)}`} onClick={() => setOpen(f.path)}>
          {f.path.replace(prefix, "")}
        </NavItem>
      ))}
    </NavList>
  );
}

// ---------- The drawer ----------
// project: the project you're in when you open the page; a new chat from here is filed under it.
export function AgentDrawer({ agentId, tab, setTab, S, store, onOpenPicker, onClose, project }: {
  agentId: string; tab: AgentTab; setTab: (t: AgentTab) => void; S: CampState | null; store: FeedStore; project?: string;
  pickerOpen: boolean; onOpenPicker: OpenPicker; onClose: () => void;
}) {
  const [a, setA] = useState<AgentDetail | null>(null);
  const [error, setError] = useState("");
  const [live, dispatchLive] = useReducer(liveReducer, noLive);
  const [draft, setDraft] = useState("");
  const [hint, setHint] = useState("");
  // What's inside the part's own scrolling body: the body itself, and the drawer round it, are found from here.
  const inside = useRef<HTMLDivElement>(null);
  const body = { get current() { return inside.current?.parentElement ?? null; } };
  // The message box is the Composer's own: found in the drawer's foot when it's wanted.
  const input = { get current() { return inside.current?.closest(".pc-drawer")?.querySelector<HTMLTextAreaElement>(".pc-drawer__foot textarea") ?? null; } };
  const character = S?.characters.find((c) => c.id === agentId);
  const crew = useFeed(store, (s) => s.crew);

  // Load the page, and reload it (a moment later) when a run of theirs ends or their records change.
  const clearLive = useRef(false);
  // Their events as they arrive, put on the page together when the feed store next tells React
  // (once a frame or so), not one redraw for every few words. Clearing or replaying the run drops
  // what's waiting: those events are either gone with it or in the replay already.
  const queued = useRef<{ event: CampEvent; briefed: boolean }[]>([]);
  const following = useRef<string | null>(null); // whose live work this page is showing (set once their page has loaded)
  const load = useCallback(async () => {
    try {
      const data = await api<AgentDetail>(`/api/agent?id=${encodeURIComponent(agentId)}`);
      setA(data);
      setError("");
      if (clearLive.current) { clearLive.current = false; queued.current = []; dispatchLive({ type: "clear" }); } // the finished run is in the saved conversation now
      // First load: they may be partway through a run, so show it from the start, and follow it from here.
      if (following.current !== data.name) { following.current = data.name; queued.current = []; dispatchLive({ type: "seed", events: store.runSoFar(data.name) }); }
    } catch (e) { setError(errorText(e)); }
  }, [agentId, store]);
  useEffect(() => { setA(null); following.current = null; queued.current = []; dispatchLive({ type: "clear" }); void load(); }, [load]);

  const now = useRef({ a, tab });
  now.current = { a, tab };
  // Their badges are on About: with it open, the ones that were new to you have been in front of
  // you, and the camp is told once. (The shelf keeps its dots until this page is read again.)
  const unseen = !!a?.badges?.earned.some((e) => !e.seen);
  const told = useRef("");
  useEffect(() => {
    if (tab !== "about" || !unseen || !a || told.current === a.id) return;
    told.current = a.id;
    void api("/api/crew-badges/seen", { id: a.id }).catch(() => { told.current = ""; });
  }, [tab, unseen, a]);
  useEffect(() => { if (!unseen) told.current = ""; }, [unseen]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reload = (finished: boolean) => { if (finished) clearLive.current = true; clearTimeout(timer); timer = setTimeout(load, 500); };
    const off = store.onEvent((e) => {
      const { tab } = now.current;
      const who = following.current;
      if (!who) return; // not loaded yet: the first load picks this up from the store's run so far
      const mine = "who" in e && e.who === who;
      if (e.type === "expedition_end" || (e.type === "return" && mine)) return reload(true);
      if (e.type === "changed" && (e.what === "memory" || e.what === "settings" || e.what === "log")) {
        if (tab !== "memory") reload(e.what === "log"); // don't reload under an edit in progress
        return;
      }
      if (mine) queued.current.push({ event: e, briefed: store.lastSource() !== "direct" });
    });
    const flush = store.subscribe(() => {
      if (!queued.current.length) return;
      const events = queued.current;
      queued.current = [];
      dispatchLive({ type: "events", events });
    });
    return () => { off(); flush(); clearTimeout(timer); };
  }, [store, load]);


  const loaded = !!a;
  useEffect(() => { if (loaded) (tab === "chat" ? input.current : inside.current?.closest(".pc-drawer")?.querySelector<HTMLElement>('button[aria-label="Close"]'))?.focus(); }, [loaded, agentId]);

  // Chat opens at the latest message, and follows new ones unless you've scrolled up.
  const sessions = a?.sessions;
  useLayoutEffect(() => { if (tab === "chat" && body.current) body.current.scrollTop = body.current.scrollHeight; }, [sessions, tab]);
  useLayoutEffect(() => {
    const el = body.current;
    if (el && tab === "chat" && el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight;
  }, [live, tab]);

  const isQm = agentId === "quartermaster";
  // One send at a time: a second Enter while the first is still on its way would start two runs.
  const sendingNow = useRef(false);
  const [sending, setSending] = useState(false);
  async function send() {
    const text = draft.trim();
    if (!text || !a || sendingNow.current) return;
    sendingNow.current = true;
    setSending(true);
    try {
      const r = await sendOnce<SendResult>("/api/send", { text: isQm ? text : `@${a.id} ${text}`, chat: !isQm, project });
      setDraft((now) => (now.startsWith(draft) ? now.slice(draft.length) : now)); // keep anything typed while it was sending
      setHint("");
      dispatchLive({ type: "you", text, note: r.position > 0 ? `Queued (#${r.position}): starts when one of the running ${w("expeditions")} finishes` : undefined });
      setTimeout(() => { if (body.current) body.current.scrollTop = body.current.scrollHeight; }, 0);
    } catch (e) { setHint(errorText(e)); }
    finally { sendingNow.current = false; setSending(false); }
  }

  const name = a?.name ?? character?.name ?? "";
  const st: CrewStatus = crew[name] ?? { status: "idle", line: "" };
  const status = st.status === "active" ? (st.line || "Working…") : st.status === "waiting" ? "Waiting for your OK" : atCamp();

  const id = a?.id ?? character?.id;
  const emoji = a?.emoji ?? character?.emoji;
  // Their streak goes beside the level, and About counts the badges that are new to you until you've opened it.
  const streak = a?.badges ? streakLine(a.badges.streak, a.badges.counts.best) : "";
  const newBadges = a?.badges ? new Set(a.badges.earned.filter((e) => !e.seen).map((e) => e.badge)).size : 0;

  return (
    <div className="agent-drawer">
      <div className="drawer-backdrop" onClick={onClose} />
      <Drawer className={cClass(name) || undefined} crew={partCrew(id)} name={name} role={a?.role ?? character?.role} onClose={onClose}
        tools={<VelocitySpot />/* Velocity's button, while it's on (velocity/spot.tsx) */}
        {...ringOf(id, emoji)}
        {...(a ? {
          status: st.status, statusLine: status,
          model: `${shortModel(a.model)} · ${a.effort}`, modelCustom: a.overridden, onModel: (button) => { if (character) onOpenPicker(character, button); },
          level: `Lv ${Math.floor(a.xp / 50) + 1} · ${a.xp} XP${streak ? ` · ${streak}` : ""}`,
          runs: a.stats.runs, done: a.stats.successRate ?? undefined, cost: moneyShort(a.stats.cost, a.stats.guessed),
        } : {})}
        tabs={a ? <Tabs label={`${name}'s page`} tabs={TABS.map(([id, label]) => ({ id, label, ...(id === "runs" && a.stats.runs > 0 ? { count: a.stats.runs } : id === "about" && newBadges > 0 ? { count: newBadges } : {}) }))} value={tab} onChange={(t) => setTab(t as AgentTab)} /> : undefined}
        foot={tab === "chat" ? (
          <>
            <Composer enterSends maxHeight={180} placeholder={isQm ? `Ask the ${leadName()}…` : `Message the ${name}…`} value={draft} onChange={setDraft} onSend={() => void send()} sending={sending} />
            <p className="agent-hint">
              {hint || (isQm
                ? `Starts ${an("expedition")}. You'll approve the plan in the main feed. Enter to send.`
                : `Goes straight to the ${name}, skipping the ${leadName()}. It continues your last chat with them if that was in the past 6 hours. Enter to send.`)}
            </p>
          </>
        ) : undefined}>
        <div ref={inside}>
          {!a ? (error ? <Empty title="Couldn't load">{error}</Empty> : <p className="agent-note">Loading…</p>)
            : tab === "chat" ? <Chat a={a} live={live.items} />
            : tab === "runs" ? (a.runs.length
              ? <ul className="agent-runs">{a.runs.map((q, i) => <Run key={`${q.time}-${i}`} a={a} q={q} />)}</ul>
              : <Empty title="No runs yet">Every time the {a.name} works, the run shows up here with its cost, time, and steps.</Empty>)
            : tab === "memory" ? <Memory key={a.id} a={a} onOpenMemory={() => { onClose(); say({ do: "command", name: "memory", arg: a.id }); }} />
            : tab === "outputs" ? <Outputs a={a} />
            : <About a={a} />}
        </div>
      </Drawer>
    </div>
  );
}
