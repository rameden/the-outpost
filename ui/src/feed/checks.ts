// The pull requests whose checks a conversation is watching, as the camp has them
// (src/services/projects/checkwatch.service.ts): read once for every run on show, and again when
// the camp says one moved on.
import { useEffect, useSyncExternalStore } from "react";
import type { CheckRow } from "../../../src/services/projects/checkrows.service.ts";
import { api } from "../services/api.service.ts";
import { CHECKS_CHANGED } from "../services/bus.service.ts";

const heard = new Set<() => void>();
const tell = () => { for (const fn of heard) fn(); };
const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; };

const NONE: CheckRow[] = [];
const threads = new Map<string, CheckRow[]>();
const shown = new Map<string, number>();                                // how many places on the page show each
const asking = new Map<string, { again: boolean; done: Promise<void> }>();
export const setChecks = (thread: string, checks: CheckRow[]) => { threads.set(thread, checks); tell(); };

// again: something changed while the last read was on its way, which may have missed it.
export function loadChecks(thread: string): Promise<void> {
  const now = asking.get(thread);
  if (now) { now.again = true; return now.done; }
  const mine = { again: false, done: Promise.resolve() };
  asking.set(thread, mine);
  mine.done = (async () => {
    try {
      do {
        mine.again = false;
        setChecks(thread, (await api<{ checks: CheckRow[] }>(`/api/checks?thread=${encodeURIComponent(thread)}`)).checks);
      } while (mine.again);
    } catch { /* the next change asks again */ }
    finally { asking.delete(thread); }
  })();
  return mine.done;
}

let listening = false;
export function useChecks(thread: string): CheckRow[] {
  useEffect(() => {
    if (!listening) {
      listening = true;
      window.addEventListener(CHECKS_CHANGED, () => { for (const t of shown.keys()) void loadChecks(t); });
    }
    const first = !shown.has(thread);
    shown.set(thread, (shown.get(thread) ?? 0) + 1);
    if (first) void loadChecks(thread); // (shown again: what's kept may be from before a change nobody was listening for)
    return () => { const left = (shown.get(thread) ?? 1) - 1; if (left > 0) shown.set(thread, left); else shown.delete(thread); };
  }, [thread]);
  return useSyncExternalStore(subscribe, () => threads.get(thread) ?? NONE);
}
export const forgetChecksForTests = () => { threads.clear(); asking.clear(); shown.clear(); };
