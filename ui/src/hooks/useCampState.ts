import { useCallback, useEffect, useRef, useState } from "react";
import { ownMarks } from "../stores/marks.store.ts";
import { api } from "../services/api.service.ts";
import type { CampState } from "../types/camp.ts";
import { knownWalks } from "../walkthrough/walked.ts";

const FIRST_LOAD_WAIT_MS = 4000;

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
  const finishedSeen = useRef<string | undefined>(undefined);
  const load = useCallback(async () => {
    const full = want.current || !loaded.current;
    const n = ++asked.current;
    try {
      // A light refresh says which history it has, and which finished expeditions, so what's
      // unchanged isn't sent again. (An outpost that gives no stamp for one is told none.)
      const seen = historySeen.current, finished = finishedSeen.current;
      const next = await api<CampState>(full ? "/api/state" : `/api/state?full=0${seen ? `&history=${encodeURIComponent(seen)}` : ""}${finished ? `&finished=${encodeURIComponent(finished)}` : ""}`);
      if (n < shown.current) return; // a newer answer is already on the page
      shown.current = n;
      setStale(false);
      loaded.current = true;
      historySeen.current = next.historyVersion;
      finishedSeen.current = next.finishedVersion;
      if (next.history) knownWalks(next.history.conversations); // which runs have a walkthrough's card under them
      if (next.characters) ownMarks(next.characters); // the drawings of the members you added, before anything draws them
      // A light answer leaves the records out (undefined): keep the ones already here.
      setS((was) => (was && !full ? { ...was, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) } as CampState : next));
    } catch (e) {
      console.warn(e);
      if (n > shown.current) setStale(true); // (an old request failing late says nothing about now)
    }
  }, []);
  // The first load is asked for as the page opens: it doesn't wait for the event stream to say
  // hello, nor the moment a refresh waits. A refresh asked for while it's still out waits for it,
  // so it's a light one (the stream's hello asks for one: it brings whatever changed in between).
  const first = useRef<Promise<void> | null>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return; // (StrictMode runs this twice in development)
    opened.current = true;
    first.current = load().finally(() => { first.current = null; });
  }, [load]);
  const refresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      // (Not for ever: a first load that never answers mustn't hold up every refresh after it.)
      if (first.current) await Promise.race([first.current, new Promise((r) => setTimeout(r, FIRST_LOAD_WAIT_MS))]);
      await load();
    }, 150);
  }, [load]);
  useEffect(() => { want.current = records; if (records && loaded.current) refresh(); }, [records, refresh]);
  const patch = useCallback((fn: (s: CampState) => CampState) => setS((s) => (s ? fn(s) : s)), []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { S, refresh, patch, stale };
}
