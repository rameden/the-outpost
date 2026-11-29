import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";

// Everything the side panels, the crew cards, and the header chips show. `refresh` reloads it
// (a moment later, so a burst of events means one request); `patch` changes it in place.
// The records only Settings shows (memories, the quest log, the wiki…) come with the first load
// and then only while `records` is on; other refreshes skip them and keep what was there.
// `stale`: the latest reload failed, so what's shown may be behind (cleared by the next that works).
export function useCampState(records = false) {
  const [S, setS] = useState<CampState | null>(null);
  const [stale, setStale] = useState(false);
  // Requests are numbered: an answer that arrives after a newer one has been shown is dropped,
  // so a slow reply can't put the panels back to how they were a moment ago.
  const asked = useRef(0);
  const shown = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const want = useRef(records);
  const loaded = useRef(false);
  const historySeen = useRef<string | undefined>(undefined);
  const refresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const full = want.current || !loaded.current;
      const n = ++asked.current;
      try {
        // A light refresh says which history it has, so an unchanged one isn't sent again.
        const seen = historySeen.current;
        const next = await api<CampState>(full ? "/api/state" : `/api/state?full=0${seen ? `&history=${encodeURIComponent(seen)}` : ""}`);
        if (n < shown.current) return; // a newer answer is already on the page
        shown.current = n;
        setStale(false);
        loaded.current = true;
        historySeen.current = next.historyVersion;
        // A light answer leaves the records out (undefined): keep the ones already here.
        setS((was) => (was && !full ? { ...was, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) } as CampState : next));
      } catch (e) {
        console.warn(e);
        if (n > shown.current) setStale(true); // (an old request failing late says nothing about now)
      }
    }, 150);
  }, []);
  useEffect(() => { want.current = records; if (records && loaded.current) refresh(); }, [records, refresh]);
  const patch = useCallback((fn: (s: CampState) => CampState) => setS((s) => (s ? fn(s) : s)), []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { S, refresh, patch, stale };
}
