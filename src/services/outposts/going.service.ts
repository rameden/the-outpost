// Which outposts have work going, read from outside them: what an update asks before it moves the
// code they run (update.service.ts). The star chart and the Linux box's panel both ask here, so
// they give one answer.
//
// An outpost is up when a process has its claim (claim.service.ts), whatever started it: the chart,
// a terminal, a job. One that's down has nothing loaded to disturb, whatever its queue says is left.
// Its work is what it keeps in camp/queue.json (stores/queuefile.store.ts), as the chart's
// GET /api/quitting counts it; the requests waiting count here too, since the next one starts by
// itself. A queue that's there and can't be read isn't "nothing going": the outpost is named as unsure.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { campFile } from "../../config/paths.js";
import { QUEUE_PATH } from "../../stores/queuefile.store.js";
import type { Going } from "../../shared/going.js";
import { holderOf } from "./claim.service.js";

// The runs going in the outpost in `dir` and the requests waiting, or null when that can't be read.
// Only looked at: the file is another process's, so a damaged one is left for that process to keep aside.
export function queueIn(dir: string): { running: number; queued: number } | null {
  try {
    const q = JSON.parse(readFileSync(join(dir, QUEUE_PATH), "utf8")) as { running?: unknown; queued?: unknown } | null;
    return Array.isArray(q?.running) && Array.isArray(q.queued) ? { running: q.running.length, queued: q.queued.length } : null;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? { running: 0, queued: 0 } : null; // none yet: it has never had a run
  }
}

// The outposts with work going, or that can't be read. mine: ones known to be up without a claim to
// say so (the chart's own, since a claim can't always be made).
export function workGoing<P extends { name: string; dir: string }>(places: P[], mine: (p: P) => boolean = () => false): Going[] {
  return places.filter((p) => mine(p) || holderOf(join(p.dir, campFile(".server.json")))).flatMap((p) => {
    const q = queueIn(p.dir);
    if (!q) return [{ name: p.name, running: 0, queued: 0, unsure: true as const }];
    return q.running || q.queued ? [{ name: p.name, ...q }] : [];
  });
}
