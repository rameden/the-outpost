// The Scheduled jobs page's line on the background watcher: on, or how to turn it on.

import { useEffect, useState } from "react";
import { api } from "../services/api.service.ts";

// Whether this outpost's jobs run while it's closed: a background watcher installed for it
// (src/services/jobs/watcher.service.ts). The camp only looks; installing is a command you run yourself.
export type Background = { on: boolean; command: string | null };
export function BackgroundJobs() {
  const [bg, setBg] = useState<Background | null>(null);
  useEffect(() => { let live = true; api<Background>("/api/jobs/background").then((b) => { if (live) setBg(b); }, () => {}); return () => { live = false; }; }, []);
  if (!bg) return null;
  return (
    <p className="panel-note" data-testid="background-jobs">
      {bg.on ? "A background watcher runs the jobs while this outpost is closed."
        : bg.command ? <>Nothing runs the jobs while this outpost is closed. To install a background watcher that does, run: <code style={{ overflowWrap: "anywhere" }}>{bg.command}</code></>
        : "Nothing runs the jobs while this outpost is closed."}
    </p>
  );
}
