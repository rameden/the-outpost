// The Side panel: questions asked on the side of a conversation (/btw, or "Ask on the side" on a
// card that's working), and their answers. A small model reads the conversation, and the work
// that's going, and answers here: nothing is said to the crew and nothing joins the conversation
// unless you add an answer to it (the next turn reads it as a note) or send it to the run as a steer.

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { SideTurn } from "../../../src/stores/threads.store.ts";
import { api, errorText } from "../services/api.service.ts";
import { Icon } from "../components/bits.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { w } from "../utils/words.ts";
import { closeSide, loadSide, openSide, setSide, useSideThread, type SideOpen } from "./side.ts";

type Answered = { side: SideTurn[] };

// On a card that's working: open the panel for its conversation.
export function AskOnSide({ thread }: { thread: string }) {
  return (
    <button type="button" className="linkish side-ask" title={`Ask about this without interrupting it: a small model reads the conversation and what the ${w("crew")} has done so far`}
      onClick={() => openSide(thread)}>Ask on the side</button>
  );
}

// Under a run's card: the side answers you added to the conversation after it, which the next turn reads.
export function SideNotes({ thread, after }: { thread: string; after: string }) {
  const notes = useSideThread(thread)?.filter((s) => s.added && s.after === after) ?? [];
  if (!notes.length) return null;
  return (
    <div className="side-notes">
      {notes.map((s) => (
        <section key={s.id} className="side-added" aria-label="Added from a side question">
          <small>Added from a side question. The next turn reads it.</small>
          <div className="side-added-q">{s.question}</div>
          <div className="side-a"><Markdown text={s.answer} /></div>
        </section>
      ))}
    </div>
  );
}

// live: the conversation's run that's going now, if one is (an answer can be sent to it as a steer).
export function SidePanel({ open, live }: { open: SideOpen; live?: string }) {
  const { thread } = open;
  const turns = useSideThread(thread);
  const setTurns = useCallback((side: SideTurn[]) => setSide(thread, side), [thread]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [steered, setSteered] = useState<Set<string>>(new Set());
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // The thread as it stands now (what's kept from an earlier look may be behind).
  useEffect(() => { setError(""); loadSide(thread).catch((e) => setError(errorText(e))); }, [thread]);

  const ask = useCallback(async (question: string) => {
    const q = question.trim();
    if (!q) return;
    setBusy(true); setError("");
    try { setTurns((await api<Answered>("/api/side", { thread, text: q })).side); setText(""); }
    catch (e) { setError(errorText(e)); }
    setBusy(false);
  }, [thread, setTurns]);
  // Opened with a question (/btw <question>): it's asked at once, once.
  const asked = useRef(0);
  useEffect(() => {
    if (open.ask && asked.current !== open.n) { asked.current = open.n; void ask(open.ask); }
    else input.current?.focus();
  }, [open.ask, open.n, ask]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "end" }); }, [turns]);

  const act = async (body: Record<string, unknown>) => {
    setError("");
    try { setTurns((await api<Answered>("/api/side", { thread, ...body })).side); }
    catch (e) { setError(errorText(e)); }
  };
  const steer = async (s: SideTurn) => {
    setError("");
    try { await api("/api/steer", { id: live, text: `From a question I asked on the side ("${s.question}"), for you to take into account:\n\n${s.answer}` }); setSteered((had) => new Set(had).add(s.id)); }
    catch (e) { setError(errorText(e)); }
  };
  const submit = (ev: FormEvent) => { ev.preventDefault(); void ask(text); };
  const waiting = busy || !!turns?.some((s) => s.status === "running");

  return (
    <aside className="side-panel" aria-label="Side questions">
      <header className="side-head">
        <h3>Side</h3>
        <small>Asked here, it doesn't interrupt the work.</small>
        <button type="button" className="icon-btn" aria-label="Close the Side panel" title="Close" onClick={closeSide}><Icon name="x" /></button>
      </header>
      <div className="side-turns">
        {turns?.length === 0 && <p className="side-empty">Ask about this conversation, or about what the {w("crew")} is doing right now. A small model reads both and answers here. It can read files and the web, and can't change anything.</p>}
        {turns?.map((s) => (
          <section key={s.id} className="side-turn">
            <div className="side-q">{s.question}</div>
            {s.status === "running"
              ? <div className="side-wait" role="status">Reading the conversation… <button type="button" className="linkish" onClick={() => void act({ action: "stop", id: s.id })}>Stop</button></div>
              : <div className="side-a">{s.answer.trim() ? <Markdown text={s.answer} /> : <em>{s.status === "stopped" ? "Stopped before it answered." : "No answer."}</em>}</div>}
            {s.status === "stopped" && s.answer.trim() && <small className="side-note">Stopped part-way.</small>}
            {s.status === "done" && (
              <div className="side-acts">
                {s.added
                  ? <span className="side-note"><Icon name="check" /> Added to the conversation</span>
                  : <button type="button" className="btn small" title="Put this answer into the conversation as a note. The next turn reads it; no run is started." onClick={() => void act({ action: "add", id: s.id })}>Add to conversation</button>}
                {live && (steered.has(s.id)
                  ? <span className="side-note"><Icon name="check" /> Sent as a steer</span>
                  : <button type="button" className="btn small" title={`Say this answer to the ${w("crew")} now: they read it on their next step`} onClick={() => void steer(s)}>Send as steer</button>)}
              </div>
            )}
          </section>
        ))}
        <div ref={end} />
      </div>
      {error && <div className="side-error" role="alert">{error}</div>}
      <form className="side-form" onSubmit={submit}>
        <textarea ref={input} rows={2} value={text} placeholder={turns?.length ? "Ask a follow-up on the side…" : "Ask on the side…"} aria-label="Ask on the side"
          onChange={(ev) => setText(ev.target.value)}
          onKeyDown={(ev) => { if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) { ev.preventDefault(); void ask(text); } }} />
        <button type="submit" className="btn small primary" disabled={!text.trim() || waiting}>Ask</button>
      </form>
    </aside>
  );
}
