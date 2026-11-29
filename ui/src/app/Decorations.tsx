// Decorations (Settings → General): only for looks, and loaded only while one is on. If one ever
// fails to draw, the page simply goes without it.

import { lazy, Suspense } from "react";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { useSeason } from "../stores/themes.store.ts";

const Decor = lazy(() => import("../components/Decor.tsx").then((m) => ({ default: m.Decor })));
export function Decorations() {
  const season = useSeason();
  return season ? <ErrorBoundary fallback={() => null}><Suspense fallback={null}><Decor season={season} /></Suspense></ErrorBoundary> : null;
}
