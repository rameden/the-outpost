// Decorations (Settings → General): only for looks, and loaded only while one is on. If one ever
// fails to draw, the page simply goes without it; one that couldn't be fetched is asked for once more a
// minute later (RETRY_MS). The lights also show who of the crew is at work,
// read here from the feed (as one line of names, so the page redraws only when that changes).

import { Suspense, useEffect, useRef } from "react";
import { lazyView, RETRY_MS, ViewError } from "../services/build.service.ts";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { useFeed, type FeedStore } from "../feed/store.ts";
import type { FeedState } from "../feed/reducer.ts";
import { useSeason } from "../stores/themes.store.ts";

const Decor = lazyView(() => import("../components/Decor.tsx").then((m) => ({ default: m.Decor })));
export const workingNow = (s: FeedState) => Object.keys(s.crew).filter((name) => s.crew[name].status === "active").join("\n");

// In the place of one that couldn't be fetched: nothing to see, and the one more try.
function Later({ retry }: { retry: () => void }) {
  useEffect(() => { const t = setTimeout(retry, RETRY_MS); return () => clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// finished: when recent expeditions finished (the state's finishedLately), for Halloween's pumpkins.
export function Decorations({ store, finished }: { store: FeedStore; finished?: readonly string[] }) {
  const season = useSeason();
  const working = useFeed(store, workingNow);
  const retried = useRef<string | null>(null); // the season that has had its one more try since it came on
  useEffect(() => { if (retried.current !== season) retried.current = null; }, [season]);
  // (After an update the old file is gone for good: only a reload brings the decoration back.)
  const failed = (e: Error, retry: () => void) => e instanceof ViewError && e.why !== "updated" && retried.current !== season
    ? <Later retry={() => { retried.current = season; retry(); }} /> : null;
  return season ? <ErrorBoundary resetKey={season} fallback={failed}><Suspense fallback={null}><Decor season={season} working={working ? working.split("\n") : []} finished={finished} /></Suspense></ErrorBoundary> : null;
}
