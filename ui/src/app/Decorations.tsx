// Decorations (Settings → General): only for looks, and loaded only while one is on. If one ever
// fails to draw, the page simply goes without it.

import { Suspense } from "react";
import { lazyView } from "../services/build.service.ts";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { useSeason } from "../stores/themes.store.ts";
import type { FeedStore } from "../feed/store.ts";

const Decor = lazyView(() => import("../components/Decor.tsx").then((m) => ({ default: m.Decor })));
export function Decorations({ store }: { store?: FeedStore }) {
  const season = useSeason();
  return season ? <ErrorBoundary fallback={() => null}><Suspense fallback={null}><Decor season={season} store={store} /></Suspense></ErrorBoundary> : null;
}
