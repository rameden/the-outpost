// Where each walked branch's walkthrough stands on the page, and asking for one. Fetched with the
// first ask or the first card (walked.ts is what the page loads up front).
//
// Where a build stands is read once per folder and again when the camp says a walkthrough changed,
// never on a timer.

import { useEffect, useSyncExternalStore } from "react";
import type { WalkStatus, Walked } from "../../../src/shared/walkthrough.ts";
import { api, errorText } from "../services/api.service.ts";
import { WALK_CHANGED } from "../services/bus.service.ts";
import { SAME_TWICE, sendOnce } from "../services/sendonce.service.ts";
import { noteWalk, type WalkAsk, type WalkAt } from "./walked.ts";

/** Where a folder's walkthrough stands on the page: the camp's answer, or why there was none. */
export type WalkSeen = { status?: WalkStatus; error?: string };

const heard = new Set<() => void>();
const tell = () => { for (const fn of heard) fn(); };
const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; };

// ---- Where each stands
const keyOf = (at: WalkAt) => `${at.link}\0${at.path}`;
const seen = new Map<string, WalkSeen>();
const shown = new Map<string, { at: WalkAt; n: number }>(); // the folders with a card on the page now
const asking = new Map<string, Promise<void>>();
const put = (at: WalkAt, s: WalkSeen) => { seen.set(keyOf(at), s); tell(); };

/** Read where a folder's walkthrough stands. A read that fails keeps what was known and says why. */
export function loadWalk(at: WalkAt): Promise<void> {
  const key = keyOf(at);
  let p = asking.get(key);
  if (!p) {
    p = api<WalkStatus>(`/api/walkthrough?${new URLSearchParams({ link: at.link, path: at.path })}`)
      .then((status) => put(at, { status }), (e) => put(at, { ...(seen.get(key)?.status ? { status: seen.get(key)!.status } : {}), error: errorText(e) }))
      .finally(() => asking.delete(key));
    asking.set(key, p);
  }
  return p;
}
let listening = false;
/** Where a folder's walkthrough stands: null until the camp has answered. Read again when the camp
 *  says a walkthrough changed (a build started or ended), for every folder with a card on show. */
export function useWalk(at: WalkAt): WalkSeen | null {
  const key = keyOf(at);
  useEffect(() => {
    if (!listening) {
      listening = true;
      window.addEventListener(WALK_CHANGED, () => { for (const s of shown.values()) void loadWalk(s.at); });
    }
    const was = shown.get(key);
    shown.set(key, { at: { link: at.link, path: at.path }, n: (was?.n ?? 0) + 1 });
    if (!seen.has(key)) void loadWalk(at);
    return () => { const left = (shown.get(key)?.n ?? 1) - 1; if (left > 0) shown.set(key, { ...shown.get(key)!, n: left }); else shown.delete(key); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return useSyncExternalStore(subscribe, () => seen.get(key) ?? null);
}

// ---- Asking for one
// Asked for in this page, and when: a larger one's card opens its map once it's built (Card.tsx),
// for a while. Asked long ago, or in a page since reloaded, it waits to be opened.
const asked = new Map<string, number>();
const ASKED_MS = 15 * 60_000;
/** Whether this folder's walkthrough was asked for here a moment ago and hasn't opened its map yet. Asked once: true once. */
export function wantsMap(at: WalkAt): boolean {
  const when = asked.get(keyOf(at));
  asked.delete(keyOf(at));
  return when !== undefined && Date.now() - when < ASKED_MS;
}

type Answer = WalkStatus & { ok: true; walk?: Walked };
/** walked.ts's walkThrough(), once this is here. */
export async function askWalk(o: WalkAsk): Promise<Walked | undefined> {
  const r = await sendOnce<Answer>("/api/walkthrough", {
    thread: o.thread, ...(o.after ? { after: o.after } : {}), ...(o.at ? { link: o.at.link, path: o.at.path } : o.folder ? { link: o.folder } : {}), ...(o.again ? { again: true } : {}),
  }, SAME_TWICE); // (asked again after a new commit, it's wanted afresh)
  const { ok: _ok, walk, ...status } = r;
  if (walk) { asked.set(keyOf(walk), Date.now()); put(walk, { status }); noteWalk(o.thread, walk); }
  return walk;
}
/** Build a folder's walkthrough again, from its card: for the branch's newest commit, or (again) anew for the one it has. */
export async function buildAgain(at: WalkAt, again: boolean): Promise<void> {
  const { ok: _ok, ...status } = await sendOnce<Answer>("/api/walkthrough", { link: at.link, path: at.path, ...(again ? { again: true } : {}) }, SAME_TWICE);
  put(at, { status });
}
/** Stop what's being built in the folder. */
export const stopWalk = (at: WalkAt) => api<{ ok: boolean }>("/api/walkthrough", { link: at.link, path: at.path, action: "stop" });

export const forgetWalksForTests = () => { seen.clear(); shown.clear(); asking.clear(); asked.clear(); };
