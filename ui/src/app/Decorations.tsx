// Decorations (Settings → General): only for looks, and loaded only while one is on. If one ever
// fails to draw, the page simply goes without it. The lights also show who of the crew is at work,
// read here from the feed (as one line of names, so the page redraws only when that changes).

import { Suspense } from "react";
import { lazyView } from "../services/build.service.ts";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { useFeed, type FeedStore } from "../feed/store.ts";
import type { FeedState } from "../feed/reducer.ts";
import { useSeason } from "../stores/themes.store.ts";

const Decor = lazyView(() => import("../components/Decor.tsx").then((m) => ({ default: m.Decor })));
export const workingNow = (s: FeedState) => Object.keys(s.crew).filter((name) => s.crew[name].status === "active").join("\n");

// finished: when recent expeditions finished (the state's finishedLately), for Halloween's pumpkins.
export function Decorations({ store, finished }: { store: FeedStore; finished?: readonly string[] }) {
  const season = useSeason();
  const working = useFeed(store, workingNow);
  return season ? <ErrorBoundary resetKey={season} fallback={() => null}><Suspense fallback={null}><Decor season={season} working={working ? working.split("\n") : []} finished={finished} /></Suspense></ErrorBoundary> : null;
}
