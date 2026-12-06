// The crew's background processes (a dev server, a watcher: bash with background: true), as the
// Terminal pane's "Crew processes" tabs. Read-only: what one printed, and Stop. The feed's chip under
// a quest opens its tab here (showProc, bus.service.ts). The camp keeps the last megabyte of each one's output.

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { cx } from "../utils/format.ts";
import { PROCS_CHANGED } from "../services/bus.service.ts";
import type { Proc } from "../types/camp.ts";

// The port it's serving on, or the one it was handed.
export const portOf = (p: Pick<Proc, "listening" | "port">) => p.listening ?? p.port;
export const procLabel = (p: Pick<Proc, "id" | "command">) => `${p.id}: ${p.command.length > 40 ? `${p.command.slice(0, 39)}…` : p.command}`;
export const stopProcNow = (id: string) => api<{ proc: Proc }>("/api/term/procs/stop", { id });

// What the camp has, kept fresh as processes start and end.
export function useCrewProcs(): { procs: Proc[]; refresh: () => void } {
  const [procs, setProcs] = useState<Proc[]>([]);
  const refresh = useCallback(() => { api<{ procs: Proc[] }>("/api/term/procs").then((r) => setProcs(Array.isArray(r.procs) ? r.procs : []), () => { /* not from this machine, or the camp is restarting */ }); }, []);
  useEffect(() => {
    refresh();
    addEventListener(PROCS_CHANGED, refresh);
    return () => removeEventListener(PROCS_CHANGED, refresh);
  }, [refresh]);
  return { procs, refresh };
}

const EVERY_MS = 1_500;

// One process's output, followed while it runs (kept scrolled to the end unless you scrolled up).
export function ProcOutput({ proc, onChanged }: { proc: Proc; onChanged: () => void }) {
  const [text, setText] = useState("");
  const [lost, setLost] = useState(0);
  const [error, setError] = useState("");
  const [stopping, setStopping] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const running = proc.state === "running";

  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const r = await api<{ text: string; lost: number }>(`/api/term/procs/output?id=${encodeURIComponent(proc.id)}`);
        if (gone) return;
        const el = box.current;
        const atEnd = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        setText(r.text); setLost(r.lost); setError("");
        if (atEnd) requestAnimationFrame(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; });
      } catch (e) { if (!gone) setError(errorText(e)); }
      if (!gone && running) timer = setTimeout(() => void read(), EVERY_MS);
    };
    void read();
    return () => { gone = true; clearTimeout(timer); };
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
        <code title={`${proc.command}\n\nin ${proc.cwd}`}>{proc.command}</code>
        {port !== undefined && <span className="proc-port" title={proc.listening ? `Serving on port ${port}` : `Handed PORT=${port}`}>:{port}</span>}
        <span className={cx("proc-state", running ? "on" : "off")}>{running ? `${proc.owner.agent}, running` : endOf(proc)}</span>
        {running && <button type="button" className="btn small" disabled={stopping} onClick={stop}>{stopping ? "Stopping…" : "Stop"}</button>}
      </div>
      {error && <div className="form-error term-error" role="alert">{error}</div>}
      <pre className="proc-out" ref={box} tabIndex={0} aria-label={`Output of ${proc.id}`}>
        {lost > 0 && <span className="proc-lost">({lost.toLocaleString()} bytes before this aren't kept){"\n"}</span>}
        {text || (running ? "Nothing printed yet." : "It printed nothing.")}
      </pre>
    </div>
  );
}

const endOf = (p: Proc) => p.why ?? (p.exitCode === null ? "ended" : `exited with code ${p.exitCode}`);
