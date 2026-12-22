// Is this page the build the camp serves now? A tab left open across a rebuild is running old code,
// and the files that code would load later (Settings, Orbit, the terminal…) were deleted by the
// rebuild. Two ways it finds out: the camp says which build it serves when the stream connects (the
// page compares it with its own), and a view whose file can't be fetched asks which it is (lazyView).
//
// The page never reloads itself: not over what you're typing, and not while the camp is down, when a
// reload would leave nothing at all. A view that can't be loaded says why in its own place, with a
// button for what helps (ViewError, shown by components/ErrorBoundary.tsx).

import { createElement, lazy, useState, useSyncExternalStore, type ComponentProps, type ComponentType } from "react";
import { buildIdOf } from "../../../src/shared/build.ts";
import { w } from "../utils/words.ts";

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

// The page's own reload and move, through one object so a test can spy on them: jsdom's location
// can't be replaced where the tests share one jsdom per worker (vitest's vmThreads pool).
export const page = { reload: () => location.reload(), assign: (url: string) => location.assign(url) };

// Why a view's file didn't come. "updated": the camp serves another build now, so this page's files
// are gone and only a reload gets the new ones. "away": the camp isn't answering, so a reload would
// lose the page as well; it can be tried again when the camp is back. "missing": the camp is there
// and serves this very build, so something is wrong with the file, or was for a moment. "unready": the
// camp answers, but not with its page (it isn't built, or something in front of it says so), so
// nobody can say which of those it is.
export type WhyNot = "updated" | "away" | "missing" | "unready";
const SAYS: Record<WhyNot, () => string> = {
  updated: () => "Outpost has been updated since this page was opened, and this part of the old version is gone. Reload to use the new one.",
  away: () => `The ${w("camp")} isn't answering, so this part of the page couldn't be loaded. Try again when it's back.`,
  unready: () => `The ${w("camp")} answered, but not with its page, so this part couldn't be loaded. It may still be starting, or its page may not be built: try again in a moment, or reload to see what it says.`,
  missing: () => "This part of the page couldn't be loaded.",
};
export class ViewError extends Error {
  readonly why: WhyNot;
  // Forget the failure, so drawing the view again asks for its file again (ErrorBoundary calls it).
  readonly again: () => void;
  constructor(why: WhyNot, again: () => void, cause?: unknown) {
    super(SAYS[why](), { cause });
    this.name = "ViewError"; this.why = why; this.again = again;
  }
}
const ASK_MS = 4000;
async function whyNot(): Promise<WhyNot> {
  try {
    // The page itself, as the camp would send it now: it names the build's main script, and needs no key.
    const r = await fetch("/", { cache: "no-store", signal: AbortSignal.timeout(ASK_MS) });
    if (!r.ok) return "unready";
    const now = buildIdOf(await r.text()), own = pageBuild();
    return now && own && now !== own ? "updated" : "missing";
  } catch { return "away"; }
}

// A view's stylesheet that couldn't be fetched. The load that asked for it fails, but its <link> stays
// in the page, and Vite takes a sheet that has a link there for one that's loaded: a view opened again
// would come up with no styles of its own. So the dead link goes, and whichever view needs that sheet
// next has Vite ask for it again and wait for it. (Vite's own note that it was asked for goes in the
// build: failedSheets, vite.config.ts.)
if (typeof window !== "undefined") {
  window.addEventListener("error", (ev) => {
    const dead = ev.target;
    if (dead instanceof HTMLLinkElement && dead.rel === "stylesheet" && new URL(dead.href, location.href).pathname.startsWith("/assets/")) dead.remove();
  }, true); // a link's error doesn't bubble: it's only seen on the way down
}

// What the page can do without (a decoration, its scene) says nothing when it can't be fetched, so
// there's nothing to press: it's asked for once more by itself, this long after.
export const RETRY_MS = 60_000;

// A view that's fetched when it's first opened: React.lazy, and the one way the page does it. If
// the fetch fails it throws a ViewError for the boundary round it to show, and drawing it again
// fetches again. preload() fetches it ahead of being opened (App.tsx does, a moment after the page
// is drawn), so the first click on it doesn't wait; a preload that fails is forgotten, and opening
// it asks again. A view that's already here is drawn at once, with no moment of its fallback.
export function lazyView<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let loading: Promise<{ default: T }> | null = null;
  let here: T | null = null;
  const once = () => (loading ??= load().then((m) => { here = m.default; return m; })
    .catch((e) => { loading = null; throw e; }));
  const fresh = (): ComponentType<any> => {
    const mine = lazy(() => once().catch(async (e) => {
      throw new ViewError(await whyNot(), () => { if (next === mine) next = fresh(); }, e);
    }));
    return mine;
  };
  let next = fresh();
  function View(props: ComponentProps<T>) {
    const [Drawn] = useState<ComponentType<any>>(() => here ?? next); // kept while it's open, so it's never drawn over from the start
    return createElement(Drawn, props);
  }
  return Object.assign(View, { preload: () => once().then(() => {}, () => { /* asked for again when it's opened */ }) });
}

// The views fetched ahead of being opened: a moment after the page is drawn, and as soon as a command is
// being typed (the message box's / menu, the palette), so what it opens is likely here by Enter. One that's
// here or on its way isn't asked for again, and one that failed is. Not when the browser is set to
// save data: then each is fetched when it's opened, and never otherwise.
let later: { preload: () => unknown }[] = [];
export const warmLater = (views: { preload: () => unknown }[]) => { later = views; };
export function warmViews(): void {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  for (const v of later) v.preload();
}
