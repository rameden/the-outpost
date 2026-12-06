// A crew member's background processes, as chips under the quest that started them (or the run):
// the command, the port it serves on, Output (its tab in the Terminal pane) and Stop.

import { useState } from "react";
import { errorText } from "../services/api.service.ts";
import { showProc } from "../services/bus.service.ts";
import { stopProcNow } from "../components/CrewProcs.tsx";
import { complain } from "../components/StatusLine.tsx";
import { cx } from "../utils/format.ts";
import type { ProcChip } from "./reducer.ts";

const STATE_SAYS = { running: "starting", ready: "serving", exited: "ended" } as const;

function Chip({ proc }: { proc: ProcChip }) {
  const [stopping, setStopping] = useState(false);
  const on = proc.state !== "exited";
  async function stop() {
    setStopping(true);
    try { await stopProcNow(proc.id); } catch (e) { complain(errorText(e)); }
    setStopping(false);
  }
  return (
    <span className={cx("proc-chip", proc.state)} title={`${proc.id}: ${proc.command}\n\n${on ? `In the background, ${STATE_SAYS[proc.state]}` : proc.end ?? "Ended"}`}>
      <code>{proc.command}</code>
      {proc.port !== undefined && <span className="proc-port">:{proc.port}</span>}
      {!on && <span className="proc-ended">{proc.end ?? "ended"}</span>}
      <button type="button" className="linkish" onClick={() => showProc(proc.id)} aria-label={`Output of ${proc.id}`}>Output</button>
      {on && <button type="button" className="linkish" disabled={stopping} onClick={stop} aria-label={`Stop ${proc.id}`}>{stopping ? "Stopping…" : "Stop"}</button>}
    </span>
  );
}

export function ProcChips({ procs }: { procs: ProcChip[] }) {
  if (!procs.length) return null;
  return <div className="proc-chips" role="group" aria-label="Background processes">{procs.map((p) => <Chip key={p.id} proc={p} />)}</div>;
}
