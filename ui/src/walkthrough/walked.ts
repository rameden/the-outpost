// Which runs of a conversation have a walkthrough's card under them, and the way to ask for one.
// Small, and loaded with the page; where a walkthrough stands, and the asking itself (walks.ts), are
// fetched with the first ask or the first card, and the card (Card.tsx) with them.
//
// The camp keeps that a conversation asked, and under which run, on the conversation's own record
// (`walks`), so the card is there again after a reload.

import { useSyncExternalStore } from "react";
import type { Walked } from "../../../src/shared/walkthrough.ts";

export type WalkAt = { link: string; path: string };
export type WalkAsk = { thread: string; after?: string; at?: WalkAt; folder?: string; again?: boolean };

const heard = new Set<() => void>();
const tell = () => { for (const fn of heard) fn(); };
const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; };

const NONE: readonly Walked[] = [];
let byThread = new Map<string, readonly Walked[]>(); // as the camp's history has them
const fresh = new Map<string, Walked[]>();            // asked for in this page since, until the history says so too
const same = (a: Walked, b: Walked) => a.link === b.link && a.path === b.path;
const sameList = (a: readonly Walked[], b: readonly Walked[]) => a.length === b.length && a.every((w, i) => same(w, b[i]) && w.after === b[i].after && w.branch === b[i].branch);

/** The conversations as the camp's state has them: each one's walkthroughs. */
export function knownWalks(conversations: readonly { id: string; walks?: Walked[] }[]) {
  const next = new Map<string, readonly Walked[]>();
  let moved = false;
  for (const c of conversations) {
    if (!c.walks?.length) continue;
    const was = byThread.get(c.id);
    next.set(c.id, was && sameList(was, c.walks) ? was : c.walks);
    if (next.get(c.id) !== was) moved = true;
    // What was asked for here is in the history now: the history's is the one that counts.
    const mine = fresh.get(c.id)?.filter((w) => !c.walks!.some((k) => same(k, w) && k.after === w.after));
    if (mine && !mine.length) { fresh.delete(c.id); moved = true; } else if (mine) fresh.set(c.id, mine);
  }
  if (!moved && next.size === byThread.size) return;
  byThread = next;
  cache.clear();
  tell();
}
const cache = new Map<string, readonly Walked[]>();
function walksOf(thread: string): readonly Walked[] {
  let all = cache.get(thread);
  if (!all) {
    const kept = byThread.get(thread) ?? NONE, mine = fresh.get(thread) ?? NONE;
    all = mine.length ? [...kept.filter((k) => !mine.some((w) => same(w, k))), ...mine] : kept;
    cache.set(thread, all);
  }
  return all;
}
/** The walkthroughs whose card sits under this run of the conversation. */
export function useWalks(thread: string | undefined, after: string): readonly Walked[] {
  const all = useSyncExternalStore(subscribe, () => (thread ? walksOf(thread) : NONE));
  return all.some((w) => w.after === after) ? all.filter((w) => w.after === after) : NONE;
}


/** One asked for in this page: its card shows at once, before the camp's history says so too. */
export function noteWalk(thread: string, walk: Walked) {
  fresh.set(thread, [...(fresh.get(thread) ?? []).filter((w) => !same(w, walk)), walk]);
  cache.delete(thread);
  tell();
}

// Fetched once. A fetch that fails is tried again by the next ask.
let coming: Promise<typeof import("./walks.ts")> | null = null;
const walks = () => (coming ??= import("./walks.ts").catch((e) => { coming = null; throw e; }));
/** Ask for a walkthrough in a conversation: of the folder named, or (with none) of the conversation's
 *  own branch. A commit that has one kept gets it back at once; else a build starts, and the camp says
 *  when it ends. after: the run its card sits under (the conversation's latest, without one).
 *  again: build it anew although this commit has one. Throws what the camp refused it with. */
export const walkThrough = async (o: WalkAsk): Promise<Walked | undefined> => (await walks()).askWalk(o);

export const forgetWalkedForTests = () => { byThread = new Map(); fresh.clear(); cache.clear(); };
