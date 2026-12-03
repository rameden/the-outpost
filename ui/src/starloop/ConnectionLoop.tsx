// The star loop over an outpost's page while it connects (StarLoop.tsx), once that has gone on a
// while; and once the page has been up, a little mark of it while it reconnects, which covers
// nothing and takes no clicks, so a draft in the Composer can be read and written through a flapping
// connection. When it gives up ("offline") the header says so instead.
//
// The loop and its drawing aren't in the page's main script: most of the time nothing shows them.
// They're fetched as soon as this is first drawn, while the page is connecting and long before the
// loop could be wanted (PATIENCE_MS), so the first time it's ready; and they're there already if the
// server goes away later, when nothing more could be fetched from it.

import { useEffect, useState, type ComponentType } from "react";
import type { Connection } from "../services/camp.service.ts";

type Loop = ComponentType<{ says: string; small?: boolean }>;
let loading: Promise<Loop | null> | null = null;
/** The loop, fetched once (null if it couldn't be: it's asked for again next time). */
export const loadLoop = (): Promise<Loop | null> => (loading ??= import("./StarLoop.tsx").then((m) => m.StarLoop, () => { loading = null; return null; }));

// How long an outpost's page may be without its server before the loop covers it: a blink of the
// connection, or a page that connects at once, never shows it.
export const PATIENCE_MS = 3000;

export function ConnectionLoop({ conn }: { conn: Connection }) {
  const waiting = conn === "connecting" || conn === "reconnecting";
  const [Loop, setLoop] = useState<Loop | null>(null);
  const [shown, setShown] = useState(false);
  const [beenUp, setBeenUp] = useState(conn === "live");
  if (conn === "live" && !beenUp) setBeenUp(true);
  useEffect(() => {
    if (Loop) return;
    let live = true;
    void loadLoop().then((L) => { if (live && L) setLoop(() => L); });
    return () => { live = false; };
  }, [Loop, waiting]);
  useEffect(() => {
    if (!waiting) { setShown(false); return; }
    const timer = setTimeout(() => setShown(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  if (!shown || !waiting || !Loop) return null;
  return <Loop says={conn === "reconnecting" ? "Reconnecting…" : "Connecting…"} small={beenUp} />;
}
