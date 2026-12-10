// Is this page the build the camp serves now? A tab left open across a rebuild is running old code,
// and the files that code would load later (Settings, Orbit, the terminal…) were deleted by the
// rebuild. Two ways it finds out: the camp says which build it serves when the stream connects (the
// page compares it with its own), and a view that fails to load is a sign too (lazyView).
//
// The page never reloads itself over what you're typing, except for the second: a view that can't
// be loaded gives nothing to look at, and drafts are kept per conversation (Composer.tsx), so a
// reload picks the message up where it was.

import { lazy, useSyncExternalStore, type ComponentType } from "react";
import { buildIdOf } from "../../../src/shared/build.ts";
import { storeGet, storeSet } from "./api.service.ts";

// The build this page was loaded as: the hash in its own main script's name. Null in the dev server.
export function pageBuild(doc: Document = document): string | null {
  for (const s of doc.querySelectorAll("script[src]")) { const id = buildIdOf(s.getAttribute("src")); if (id) return id; }
  return null;
}

let newer = false;
const listeners = new Set<() => void>();
// What the camp says it serves now. A different build from this page's own means a new version is out.
export function noteServerBuild(build: string | null | undefined, own: string | null = pageBuild()) {
  const next = !!build && !!own && build !== own;
  if (next === newer) return;
  newer = next;
  for (const l of listeners) l();
}
export function useNewVersion(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => newer);
}
export const resetNewVersion = () => { newer = false; };

// Reload the page once because something it needed is gone, unless it already did a moment ago
// (then the files really are missing, and reloading again would only loop). True when it reloads.
const RELOADED = "camp-reloaded-at";
// The page's own reload and move, through one object so a test can spy on them: jsdom's location
// can't be replaced where the tests share one jsdom per worker (vitest's vmThreads pool).
export const page = { reload: () => location.reload(), assign: (url: string) => location.assign(url) };
const LOOP_MS = 60_000;
export function reloadOnce(reload: () => void = () => page.reload(), now = Date.now()): boolean {
  let at = 0;
  try { at = Number(sessionStorage.getItem(RELOADED)) || 0; } catch { /* no session storage: the time check below can't hold, so go by the camp's own flag */ at = Number(storeGet(RELOADED)) || 0; }
  if (now - at < LOOP_MS) return false;
  try { sessionStorage.setItem(RELOADED, String(now)); } catch { storeSet(RELOADED, String(now)); }
  reload();
  return true;
}

// React.lazy for a view that's fetched when first opened. If the fetch fails because the build
// changed under the page, reload (once) to get the new files; otherwise the failure shows as it did.
// preload() fetches it ahead of being opened (App.tsx does, a moment after the page is drawn), so the
// first click on it doesn't wait; a preload that fails is forgotten, and opening it asks again.
export function lazyView<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let loading: Promise<{ default: T }> | null = null;
  const once = () => (loading ??= load().catch((e) => { loading = null; throw e; }));
  const View = lazy(() => once().catch((e) => {
    if (reloadOnce()) return new Promise<never>(() => {}); // the page is going away: show nothing meanwhile
    throw e;
  }));
  return Object.assign(View, { preload: () => { once().catch(() => { /* asked for again when it's opened */ }); } });
}

// The browser's own word that a script chunk couldn't be fetched (Vite fires it, for imports it preloads).
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (ev) => { if (reloadOnce()) ev.preventDefault(); });
}
