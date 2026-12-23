// The crew's background processes (a dev server, a watcher: bash with background: true), as the
// Terminal pane's "Crew processes" tabs. Read-only: what one printed, and Stop. The feed's chip under
// a quest opens its tab here (showProc, bus.service.ts). The camp keeps the last megabyte of each one's output,
// and a tab asks it only for what's new.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText, statusOf } from "../services/api.service.ts";
import { Banner, Button, ProcChips } from "../parts/parts.tsx";
import { PROCS_CHANGED } from "../services/bus.service.ts";
import type { Proc } from "../types/camp.ts";

// The port it's serving on, or the one it was handed.
export const portOf = (p: Pick<Proc, "listening" | "port">) => p.listening ?? p.port;
export const procLabel = (p: Pick<Proc, "id" | "command">) => `${p.id}: ${p.command.length > 40 ? `${p.command.slice(0, 39)}…` : p.command}`;
export const stopProcNow = (id: string) => api<{ proc: Proc }>("/api/term/procs/stop", { id });

// One an outpost that went down left, that isn't known to have gone: why, in the camp's words.
export type LeftProc = { id: string; command: string; agent: string; note: string };

// What the camp has, kept fresh as processes start and end.
export function useCrewProcs(): { procs: Proc[]; left: LeftProc[]; refresh: () => void } {
  const [procs, setProcs] = useState<Proc[]>([]);
  const [left, setLeft] = useState<LeftProc[]>([]);
  const refresh = useCallback(() => { api<{ procs: Proc[]; left?: LeftProc[] }>("/api/term/procs").then((r) => { setProcs(Array.isArray(r.procs) ? r.procs : []); setLeft(Array.isArray(r.left) ? r.left : []); }, () => { /* not from this machine, or the camp is restarting */ }); }, []);
  useEffect(() => {
    refresh();
    addEventListener(PROCS_CHANGED, refresh);
    return () => removeEventListener(PROCS_CHANGED, refresh);
  }, [refresh]);
  return { procs, left, refresh };
}

// What was left running when the outpost went down, over the terminal, until it's gone or you've seen to it.
export function LeftProcs({ left, onChanged }: { left: LeftProc[]; onChanged: () => void }) {
  const seen = (id: string) => void api("/api/term/procs/seen", { id }).then(onChanged, onChanged);
  return <>{left.map((p) => (
    <Banner key={p.id} tone="wait" title={procLabel(p)} actions={<Button small onClick={() => seen(p.id)}>Take off the list</Button>}>Started by {p.agent}: {p.note}.</Banner>
  ))}</>;
}

const EVERY_MS = 1_500;
const KEEP_CHARS = 1_000_000; // what a tab keeps of the output, as the camp does

type Chunk = { text: string; lost: number; total: number; start: number };
// What a tab has of the output: its text, how much came before it that isn't kept, and where it ends
// in all the process has printed (the next read asks from there).
type Had = { text: string; lost: number; at: number };
// A chunk the camp sent, added to what the tab had: carried on from where it ended, or (when the
// camp no longer keeps the part between) instead of it.
export function addChunk(had: Had, r: Chunk): Had {
  const follows = r.start === had.at;
  let text = follows ? had.text + r.text : r.text;
  let lost = follows ? had.lost : r.start;
  if (text.length > KEEP_CHARS) { const cut = text.length - KEEP_CHARS; text = text.slice(cut); lost += cut; }
  return { text, lost, at: r.total };
}

// One process's output, followed while it runs (kept scrolled to the end unless you scrolled up).
// Each read asks only for what's new since what the tab has; none is made while the page is hidden,
// and none once it has ended and been read to the end. Shown again, or the camp back after a
// break, it carries on from where it was.
export function ProcOutput({ proc, onChanged }: { proc: Proc; onChanged: () => void }) {
  const [shown, setShown] = useState<Had>({ text: "", lost: 0, at: 0 });
  const had = useRef<Had>(shown);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const running = proc.state === "running";
  const { text, lost } = shown;

  useEffect(() => {
    let off = false, busy = false, done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      clearTimeout(timer);
      if (off || busy || done || document.hidden) return;
      busy = true;
      try {
        const r = await api<Chunk>(`/api/term/procs/output?id=${encodeURIComponent(proc.id)}&from=${had.current.at}`);
        if (off) return;
        const el = box.current;
        const atEnd = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        if (r.text || r.start !== had.current.at || r.total !== had.current.at) { had.current = addChunk(had.current, r); setShown(had.current); }
        setError("");
        if (r.text && atEnd) requestAnimationFrame(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; });
        if (!running) done = true; // it had ended before this read: that was the end of it
      } catch (e) {
        if (off) return;
        setError(errorText(e));
        const status = statusOf(e);
        if (status === 404 || status === 410) done = true; // gone: nothing more will come
      } finally { busy = false; }
      if (!off && !done && !document.hidden) timer = setTimeout(() => void read(), EVERY_MS);
    };
    const onVisible = () => { if (document.hidden) clearTimeout(timer); else void read(); };
    document.addEventListener("visibilitychange", onVisible);
    void read();
    return () => { off = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [proc.id, running]);

  async function stop() {
    setStopping(true);
    try { await stopProcNow(proc.id); onChanged(); } catch (e) { setError(errorText(e)); }
    setStopping(false);
  }

  const port = portOf(proc);
  return (
    <div className="proc-view">
      <div className="proc-bar">
        {/* The catalog's chip, as under the quest that started it: the command, its port, how it ended, and Stop. The edge under it is green once it's serving on its port. */}
        <ProcChips procs={[{ id: proc.id, command: proc.command, port, state: !running ? "exited" : proc.listening !== undefined ? "ready" : "running", end: running ? undefined : endOf(proc) }]}
          onStop={() => void stop()} stopping={stopping ? [proc.id] : []} />
        <span className="proc-state" title={`${proc.command}\n\nin ${proc.cwd}${port === undefined ? "" : proc.listening ? `\nServing on port ${port}` : `\nHanded PORT=${port}`}`}>{running ? `${proc.owner.agent}, running` : proc.owner.agent}</span>
      </div>
      {error && <div className="term-error"><Banner tone="bad" title={error} /></div>}
      <pre className="proc-out" ref={box} tabIndex={0} aria-label={`Output of ${proc.id}`}>
        {lost > 0 && <span className="proc-lost">({lost.toLocaleString()} bytes before this aren't kept){"\n"}</span>}
        {text || (running ? "Nothing printed yet." : "It printed nothing.")}
      </pre>
    </div>
  );
}

const endOf = (p: Proc) => (p.why ?? (p.exitCode === null ? "ended" : `exited with code ${p.exitCode}`)) + (p.unstopped ? ", but not all of it would stop" : "");
