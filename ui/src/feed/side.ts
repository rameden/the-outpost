// A conversation's side thread on the page: questions asked on the side of it and their answers
// (Side.tsx). Which conversation's Side panel is open, with a question waiting to be asked there
// (/btw and "Ask on the side" open it from elsewhere), and each side thread as the camp has it,
// read once for everything that shows it and again when the camp says one changed.

import { useEffect, useSyncExternalStore } from "react";
import type { SideTurn } from "../../../src/stores/threads.store.ts";
import { api } from "../services/api.service.ts";
import { SIDE_CHANGED } from "../services/bus.service.ts";

const heard = new Set<() => void>();
const tell = () => { for (const fn of heard) fn(); };
const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; };

// ---- The panel
// ask: a question to ask as the panel opens (what was typed after /btw). n: one per opening, so the same question can be asked twice.
export type SideOpen = { thread: string; ask?: string; n: number };
let open: SideOpen | null = null;
let n = 0;
export const useSideOpen = () => useSyncExternalStore(subscribe, () => open);
export const openSide = (thread: string, ask?: string) => { open = { thread, ...(ask?.trim() ? { ask: ask.trim() } : {}), n: ++n }; tell(); };
export const closeSide = () => { open = null; tell(); };

// ---- The threads
const threads = new Map<string, SideTurn[]>();
const shown = new Map<string, number>(); // how many places on the page are showing each
const asking = new Map<string, Promise<void>>();
// What the camp answered (a read, or a change that sends the thread back).
export const setSide = (thread: string, side: SideTurn[]) => { threads.set(thread, side); tell(); };
export function loadSide(thread: string): Promise<void> {
  let p = asking.get(thread);
  if (!p) {
    p = api<{ side: SideTurn[] }>(`/api/side?thread=${encodeURIComponent(thread)}`).then((r) => setSide(thread, r.side)).finally(() => asking.delete(thread));
    asking.set(thread, p);
  }
  return p;
}
let listening = false;
// A conversation's side thread, oldest first: null until the camp has answered.
export function useSideThread(thread: string | undefined): SideTurn[] | null {
  useEffect(() => {
    if (!thread) return;
    if (!listening) { // one listener for the page: every thread on show is read again
      listening = true;
      window.addEventListener(SIDE_CHANGED, () => { for (const t of shown.keys()) void loadSide(t).catch(() => { /* the next change asks again */ }); });
    }
    shown.set(thread, (shown.get(thread) ?? 0) + 1);
    if (!threads.has(thread)) void loadSide(thread).catch(() => { /* shown as not there yet */ });
    return () => { const left = (shown.get(thread) ?? 1) - 1; if (left > 0) shown.set(thread, left); else shown.delete(thread); };
  }, [thread]);
  return useSyncExternalStore(subscribe, () => (thread ? threads.get(thread) ?? null : null));
}
export const forgetSideForTests = () => { threads.clear(); asking.clear(); open = null; };
