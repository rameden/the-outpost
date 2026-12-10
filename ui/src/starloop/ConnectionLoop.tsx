// The star loop over an outpost's page while it connects (StarLoop.tsx), once that has gone on a
// while; and once the page has been up, a little mark of it while it reconnects, which covers
// nothing and takes no clicks, so a draft in the Composer can be read and written through a flapping
// connection. When it gives up ("offline") the header says so instead.
//
// The loop is part of the page's main script, as its drawing is: the mark that covers a page opened
// by a launch (arrive.ts) draws with the same code and reads its colours the same way (paletteOf), and
// the star chart's page shares the file. So it's there when the server goes away, when nothing more
// could be fetched from it.

import { useEffect, useState } from "react";
import type { Connection } from "../services/camp.service.ts";
import { StarLoop } from "./StarLoop.tsx";

// How long an outpost's page may be without its server before the loop covers it: a blink of the
// connection, or a page that connects at once, never shows it.
export const PATIENCE_MS = 3000;

export function ConnectionLoop({ conn }: { conn: Connection }) {
  const waiting = conn === "connecting" || conn === "reconnecting";
  const [shown, setShown] = useState(false);
  const [beenUp, setBeenUp] = useState(conn === "live");
  if (conn === "live" && !beenUp) setBeenUp(true);
  useEffect(() => {
    if (!waiting) { setShown(false); return; }
    const timer = setTimeout(() => setShown(true), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  if (!shown || !waiting) return null;
  return <StarLoop says={conn === "reconnecting" ? "Reconnecting…" : "Connecting…"} small={beenUp} />;
}
