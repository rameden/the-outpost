// The Memory page's lines: what the crew remembers, and your say over it. (Settings → Memory's switches are
// MemoryPage.tsx; the cards for what's waiting, which the Inbox lists, are ProposalCard.tsx.)
//
// At the top, whatever is waiting for you: a tidied version of a memory that's filling up, or
// something from a run that might be worth keeping. Nothing there has been applied. Then the
// note about you that the whole crew shares (yours to write), each crew member's own memory, and
// each project's notes. Each place shows its rules apart from its notes (MemoryRules.tsx), then every
// note with where it came from, how much of it a prompt still loads, a way to forget one line or
// make it a rule, and ways to ask for a tidy or to find duplicates now (the rule engine's finder on that
// place, as the night shift runs it: what it finds goes to the Inbox, or is made on its own where the levels allow).

import { useEffect, useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { SAME_TWICE, sendOnce } from "../services/sendonce.service.ts";
import { say } from "../services/bus.service.ts";
import { cClass, crewName, cx, dayOrText } from "../utils/format.ts";
import type { CampState, FindReport, MemoryLine, MemoryPlace } from "../types/camp.ts";
import { findLine } from "./findLine.ts";
import { Banner, Button, TextArea, Count, Gauge, SettingsActions, SettingsNote, SettingsSub, WarnNote } from "../parts/parts.tsx";
import { PrSource } from "../components/PrSource.tsx";
import { MemoryRules } from "./MemoryRules.tsx";
import { AutoChanges } from "./AutoChanges.tsx";
import { MemoryArchive } from "./MemoryArchive.tsx";

// How many notes a place has archived, when the camp's state carries it.
const archivedCount = (m: MemoryPlace) => (m as MemoryPlace & { archived?: number }).archived;

import { w } from "../utils/words.ts";
const HOW: Record<string, string> = { get remember() { return `the ${w("crew")} noted it`; }, feedback: "your feedback", suggestion: "a suggestion you approved", you: "you", tidy: "a shorter version you approved", auto: "kept on its own" };

// Where a line came from: the conversation (a link to it), or how it got here, and who wrote it
// when that isn't plain from the place (a project's notes).
function Origin({ line, where }: { line: MemoryLine; where: string }) {
  const o = line.origin;
  if (!o) return null;
  return (
    <span className="mem-origin">
      {HOW[o.how] ?? o.how}
      {o.agent && !where.startsWith("agent:") && <>, by {crewName(o.agent)}</>}
      {o.source && <>, from <PrSource source={o.source} /></>}
      {o.thread && <>, in <Button variant="quiet" small title="Open that conversation" onClick={() => say({ do: "open-conversation", id: o.thread! })}>{o.title || "a conversation"}</Button></>}
    </span>
  );
}

// Shared note rows: newest first, with inline edit, Make a rule, and Forget.
function NoteList({ m, busy, setBusy, setError, refresh }: { m: MemoryPlace; busy: string; setBusy: (s: string) => void; setError: (s: string) => void; refresh: () => void }) {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<{ line: string; text: string } | null>(null);
  const lists = m.kind !== "about";
  const newest = [...m.lines].reverse();
  const shown = all ? newest : newest.slice(0, 8);
  const forget = async (line: MemoryLine) => {
    setBusy(line.text); setError("");
    try { await api("/api/memory/forget", { where: m.where, line: line.text }); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  // Make a rule from this note: the smallest model words it generally, and the draft waits in this
  // place's Rules, to edit and approve. Approved, it takes the note's place.
  const makeRule = async (line: MemoryLine) => {
    setBusy(line.text); setError("");
    try { await api("/api/rules/from-note", { where: m.where, line: line.text }); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  const saveEdit = async () => {
    if (!editing) return;
    setBusy(`edit:${editing.line}`); setError("");
    try {
      await api("/api/memory/edit", { where: m.where, line: editing.line, text: editing.text.trim() });
      setEditing(null);
      refresh();
    } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  return (
    <>
      <ul className="mem-lines" aria-label="Notes">
        {shown.map((l, i) => {
          const isEditing = editing?.line === l.text;
          return (
            <li key={`${l.date}|${l.text}|${i}`} className={cx(!l.loaded && "unloaded")}>
              <div>
                <span>{l.text}</span>
                <small>{l.date && <time dateTime={l.date}>{dayOrText(l.date)}</time>}<Origin line={l} where={m.where} />{!l.loaded && <span className="mem-out">{lists ? "only when relevant" : "not loaded"}</span>}</small>
                {isEditing && (
                  <div className="rule-edit">
                    <TextArea rows={2} value={editing.text} aria-label={`Edit note: ${l.text}`} onChange={(ev) => setEditing({ line: editing.line, text: ev.target.value })} />
                    <div className="mem-wait-actions">
                      <Button small variant="primary" disabled={!!busy || !editing.text.trim() || editing.text.trim() === l.text} onClick={() => void saveEdit()}>Save</Button>
                      <Button variant="quiet" small disabled={!!busy} onClick={() => setEditing(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </div>
              {!isEditing && (
                <>
                  <Button variant="quiet" small className="mem-make" aria-label={`Edit: ${l.text}`} title="Edit this note's words" disabled={!!busy} onClick={() => { setError(""); setEditing({ line: l.text, text: l.text }); }}>Edit</Button>
                  <Button variant="quiet" small className="mem-make" aria-label={`Make a rule: ${l.text}`} title="Draft a rule from this note, to edit and approve. A rule is loaded in every prompt." disabled={!!busy} onClick={() => void makeRule(l)}>{busy === l.text ? "Drafting…" : "Make a rule"}</Button>
                  <Button variant="quiet" small icon="x" className="mem-forget" aria-label={`Forget: ${l.text}`} title="Forget this line" disabled={!!busy} onClick={() => void forget(l)} />
                </>
              )}
            </li>
          );
        })}
      </ul>
      {newest.length > shown.length && <Button variant="quiet" small onClick={() => setAll(true)}>Show {newest.length - shown.length} older</Button>}
    </>
  );
}

// How much of a place a prompt loads: the catalog's small Gauge, with the characters as its figure. It turns
// amber at 80% (filling), and says full once lines no longer fit (unloaded) and only then.
function MemMeter({ m, title }: { m: MemoryPlace; title: string }) {
  return (
    <div className="mem-meter" title={title}>
      <Gauge small label="Characters a prompt loads" value={m.size / m.limit} full={m.unloaded > 0 ? 0 : 2}
        figure={`${m.size.toLocaleString()} of ${m.limit.toLocaleString()} characters`} />
    </div>
  );
}

// A caution about memory (it has outgrown what a prompt loads, a draft leaves something out): a WarnNote,
// said as it appears. ProposalCard.tsx's cards use it too.
export const MemWarn = ({ children }: { children: ReactNode }) => <div className="mem-warn" role="status"><WarnNote>{children}</WarnNote></div>;

function Place({ m, S, refresh, waiting }: { m: MemoryPlace; S: CampState; refresh: () => void; waiting: boolean }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const lists = m.kind !== "about";
  // A crew member's memory goes by the name and colour they have now (the pack that's on). No emoji leads
  // the name: their picture is in the rail beside this.
  const c = m.kind === "agent" ? (S.characters ?? []).find((x) => `agent:${x.id}` === m.where) : undefined;
  const name = c ? `${c.name}'s memory` : m.name;
  const [found, setFound] = useState("");
  const find = async () => {
    setBusy("find"); setError(""); setFound("");
    try { setFound(findLine(await sendOnce<FindReport>("/api/rules/find", { where: m.where }, SAME_TWICE))); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  const tidy = async () => {
    setBusy("tidy"); setError("");
    try { await sendOnce("/api/memory/tidy", { where: m.where }, SAME_TWICE); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  return (
    <section className={cx("mem-place", m.kind === "agent" && cClass(c?.name ?? m.name.replace(/'s memory$/, "")))} aria-label={name}>
      <div className="mem-place-head">
        <h4>{name}</h4>
        <MemMeter m={m} title={lists ? `A prompt loads up to ${m.limit.toLocaleString()} characters of notes: the newest, and older ones that bear on the request.` : `A prompt loads the newest ${m.limit.toLocaleString()} characters.`} />
        {m.lines.length >= 4 && <Button small disabled={!!busy || waiting} title={waiting ? "A shorter version is already waiting in the Inbox" : "Have the smallest model draft a merged version, for you to approve"} onClick={tidy}>{busy === "tidy" ? "Drafting…" : "Tidy…"}</Button>}
        {m.lines.length >= 2 && <Button small disabled={!!busy} title="Look for notes here that say the same thing, or that a rule already says, and propose a merge or a rule" onClick={find}>{busy === "find" ? "Looking…" : "Find duplicates"}</Button>}
      </div>
      {found && <div className="meta mem-found" role="status" aria-label="What Find duplicates found">{found}</div>}
      {m.unloaded > 0 && (lists
        ? <MemWarn>This no longer all fits in a prompt. {m.unloaded} older {m.unloaded === 1 ? "line is" : "lines are"} loaded only when a request is about {m.unloaded === 1 ? "it" : "them"} (recall can still find {m.unloaded === 1 ? "it" : "them"}). Make a line a rule to load it every time; a shorter version makes room.</MemWarn>
        : <MemWarn>The oldest {m.unloaded} {m.unloaded === 1 ? "line no longer fits" : "lines no longer fit"} in a prompt, so the {w("crew")} doesn't start with {m.unloaded === 1 ? "it" : "them"} (recall can still find {m.unloaded === 1 ? "it" : "them"}). A shorter version makes room.</MemWarn>)}
      <MemoryRules m={m} S={S} refresh={refresh} />
      <div className="mem-sub-head"><h5>Notes</h5></div>
      {!m.lines.length && <div className="meta">{m.kind === "about" ? `Nothing yet. Write what's true of you whoever you're working with, or let the ${w("crew")} note it as they learn.` : "Nothing remembered yet."}</div>}
      {m.lines.length > 0 && <NoteList m={m} busy={busy} setBusy={setBusy} setError={setError} refresh={refresh} />}
      <MemoryArchive where={m.where} count={archivedCount(m)} refresh={refresh} />
      {error && <Banner tone="bad" title={error} />}
    </section>
  );
}

function AboutYou({ m, S, refresh, waiting }: { m: MemoryPlace; S: CampState; refresh: () => void; waiting: boolean }) {
  const current = m.raw ?? "";
  const [text, setText] = useState(current);
  const [seen, setSeen] = useState(current);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState("");
  const [found, setFound] = useState("");
  const [error, setError] = useState("");
  // The crew added to it (or a suggestion was approved) while you weren't editing: show that.
  useEffect(() => { if (current !== seen && text === seen) { setText(current); setSeen(current); } }, [current]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setError("");
    try { await api("/api/memory/about", { text }); setSeen(text); setSaved(true); refresh(); } catch (e) { setError(errorText(e)); }
  };
  const find = async () => {
    setBusy("find"); setError(""); setFound("");
    try { setFound(findLine(await sendOnce<FindReport>("/api/rules/find", { where: m.where }, SAME_TWICE))); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  const tidy = async () => {
    setBusy("tidy"); setError("");
    try { await sendOnce("/api/memory/tidy", { where: m.where }, SAME_TWICE); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  return (
    <section className="mem-place" aria-label="About you">
      <div className="mem-place-head">
        <h4>About you</h4>
        <MemMeter m={m} title={`A prompt loads the newest ${m.limit.toLocaleString()} characters.`} />
        {m.lines.length >= 4 && <Button small disabled={!!busy || waiting} title={waiting ? "A shorter version is already waiting in the Inbox" : "Have the smallest model draft a merged version, for you to approve"} onClick={tidy}>{busy === "tidy" ? "Drafting…" : "Tidy…"}</Button>}
        {m.lines.length >= 2 && <Button small disabled={!!busy} title="Look for notes here that say the same thing, or that a rule already says, and propose a merge or a rule" onClick={find}>{busy === "find" ? "Looking…" : "Find duplicates"}</Button>}
      </div>
      {found && <div className="meta mem-found" role="status" aria-label="What Find duplicates found">{found}</div>}
      {m.unloaded > 0 && <MemWarn>The oldest {m.unloaded} {m.unloaded === 1 ? "line no longer fits" : "lines no longer fit"} in a prompt, so the {w("crew")} doesn't start with {m.unloaded === 1 ? "it" : "them"} (recall can still find {m.unloaded === 1 ? "it" : "them"}). A shorter version makes room.</MemWarn>}
      <MemoryRules m={m} S={S} refresh={refresh} />
      <div className="mem-sub-head"><h5>Notes</h5></div>
      <SettingsNote>One short note that every {w("crew")} member starts with: how you like answers, what you call things, what never to do. Write it here, one line each; the {w("crew")} can add to it too, and you can take any line out.</SettingsNote>
      <TextArea className="mem-about" rows={Math.min(10, Math.max(3, text.split("\n").length + 1))} value={text} aria-label="About you" placeholder={"- Keep answers short, and lead with the answer.\n- I work in Eastern time."}
        onChange={(ev) => { setText(ev.target.value); setSaved(false); }} />
      <SettingsActions>
        <Button small variant="primary" disabled={text === seen} onClick={save}>Save</Button>
        {saved && text === seen && <span className="work-done" role="status">Saved. The {w("crew")} starts with it from their next run.</span>}
      </SettingsActions>
      {m.lines.length > 0 && <NoteList m={m} busy={busy} setBusy={setBusy} setError={setError} refresh={refresh} />}
      <MemoryArchive where={m.where} count={archivedCount(m)} refresh={refresh} />
      {error && <Banner tone="bad" title={error} />}
    </section>
  );
}

// The lines themselves, for the Memory page: what's waiting, you, each crew member's own memory
// and each project's notes. where: only that place ("about", "agent:<id>", "project:<id>"), as
// Memory → By member shows one; what changed on its own is shown above it there, not here.
// onOpenInbox: where what's waiting for you is answered (Activity → Inbox); here it's a count and the way there.
export function MemoryLines({ S, refresh, where, onOpenInbox }: { S: CampState; refresh: () => void; where?: string; onOpenInbox?: () => void }) {
  const places = S.memory ?? [];
  // (Changes to the rules are shown with the place they're for, below.)
  const waiting = (S.memoryProposals ?? []).filter((p) => p.kind !== "rule" && (!where || (p.where ?? "") === where));
  const about = !where || where === "about" ? places.find((p) => p.kind === "about") : undefined;
  const shown = places.filter((p) => p.kind !== "about" && (!where || p.where === where));
  return (
    <>
      {!where && <AutoChanges auto={S.memoryAuto} refresh={refresh} />}
      {waiting.length > 0 && (
        <section aria-label="Waiting for you">
          <SettingsSub>Waiting for you <Count needs>{waiting.length}</Count></SettingsSub>
          <SettingsNote>
            {waiting.length === 1 ? "1 suggestion about this memory is" : `${waiting.length} suggestions about this memory are`} waiting for your say. Nothing is kept or changed until you approve it.{" "}
            {onOpenInbox && <Button variant="quiet" small onClick={onOpenInbox}>Answer {waiting.length === 1 ? "it" : "them"} in the Inbox</Button>}
          </SettingsNote>
        </section>
      )}
      {about && <AboutYou m={about} S={S} refresh={refresh} waiting={(S.memoryProposals ?? []).some((p) => p.kind === "tidy" && p.where === about.where)} />}
      {shown.map((m) => <Place key={m.where} m={m} S={S} refresh={refresh} waiting={(S.memoryProposals ?? []).some((p) => p.kind === "tidy" && p.where === m.where)} />)}
      {!shown.length && !about && <div className="hist-empty">Nothing is remembered here yet.</div>}
    </>
  );
}
