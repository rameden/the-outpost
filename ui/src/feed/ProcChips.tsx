// A crew member's background processes, as chips under the quest that started them (or the run):
// the command, the port it serves on, Output (its tab in the Terminal pane) and Stop.

import { useState } from "react";
import { errorText } from "../services/api.service.ts";
import { showProc } from "../services/bus.service.ts";
import { stopProcNow } from "../components/CrewProcs.tsx";
import { complain } from "../components/StatusLine.tsx";
import { ProcChips as ProcChipsPart } from "../parts/parts.tsx";
import type { ProcChip } from "./reducer.ts";

// The chips are the catalog's ProcChips: this opens a process's output and stops it.
export function ProcChips({ procs }: { procs: ProcChip[] }) {
  const [stopping, setStopping] = useState<string[]>([]);
  async function stop(id: string) {
    setStopping((ids) => [...ids, id]);
    try { await stopProcNow(id); } catch (e) { complain(errorText(e)); }
    setStopping((ids) => ids.filter((x) => x !== id));
  }
  return <ProcChipsPart procs={procs} stopping={stopping} onOutput={showProc} onStop={(id) => void stop(id)} />;
}
