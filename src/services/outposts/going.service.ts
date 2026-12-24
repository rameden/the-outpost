// Which outposts have work going, read from outside them: what an update asks before it moves the
// code they run (update.service.ts). The star chart and the Linux box's panel both ask here, so
// they give one answer.
//
// Three things run an outpost's work:
//   its server       up when a process has its claim (claim.service.ts), whatever started it. Its work
//                    is what it keeps in camp/queue.json (stores/queuefile.store.ts), as the chart's
//                    GET /api/quitting counts it; the requests waiting count here too, since the next
//                    one starts by itself. One that's down has nothing loaded to disturb, whatever its
//                    queue says is left.
//   the background   watch.ts, which runs due jobs while the server is down (launchd or systemd may
//   watcher          start one every minute). It has no claim and no queue: the job it's on is in
//                    camp/watch-slot.json (jobs/scheduler.service.ts), with the process that has it.
//   a terminal       camp.ts, headless.ts and watch.ts --run keep no record of a run, so theirs
//                    aren't found here.
// Where nobody can say, the outpost is named as unsure, never taken for idle: a file that's there and
// can't be read, or work in the queue of one with no claim (it can't always make one) while
// something answers on its port.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { campFile } from "../../config/paths.js";
import { QUEUE_PATH } from "../../stores/queuefile.store.js";
import type { Going } from "../../shared/going.js";
import { stillGoing } from "../../utils/procstart.js";
import { answers, holderOf } from "./claim.service.js";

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

// Whether a background watcher is on a job in the outpost in `dir`, or null when that can't be told.
// (The record is read here, not through scheduler.service.ts, which would bring the whole camp into
// the chart and the panel. A job left by a watcher that died isn't going.)
export function watcherIn(dir: string): boolean | null {
  try {
    const left = JSON.parse(readFileSync(join(dir, campFile("watch-slot.json")), "utf8")) as { pid?: unknown; started?: unknown } | null;
    if (!Number.isInteger(left?.pid)) return null;
    return stillGoing({ pid: left!.pid as number, start: typeof left!.started === "string" ? left!.started : null });
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? false : null;
  }
}

// The outposts with work going, or where that can't be told. mine: ones known to be up without a
// claim to say so (the chart's own). onPort: whether something answers there, asked only of one with
// no claim whose queue isn't empty: left by one that was killed, or going in one that couldn't claim.
export async function workGoing<P extends { name: string; dir: string; port: number }>(
  places: P[], mine: (p: P) => boolean = () => false, onPort = (port: number) => answers({ port, host: "127.0.0.1" }),
): Promise<Going[]> {
  const each = await Promise.all(places.map(async (p): Promise<Going[]> => {
    const q = queueIn(p.dir), watcher = watcherIn(p.dir);
    const up = mine(p) || !!holderOf(join(p.dir, campFile(".server.json")));
    const maybe = !up && (!q || q.running + q.queued > 0) && await onPort(p.port);
    const running = (up && q ? q.running : 0) + (watcher ? 1 : 0), queued = up && q ? q.queued : 0;
    const unsure = (up && !q) || maybe || watcher === null;
    return running || queued || unsure ? [{ name: p.name, running, queued, ...(unsure ? { unsure: true as const } : {}) }] : [];
  }));
  return each.flat();
}
