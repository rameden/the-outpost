// What the page has read from the camp and can show again at once: the week's calendar, the Jira
// tickets, a ticket in full, Home. useCached(url) gives what was read last (kept in this browser, so
// it's there after a reload too) and asks again in the background when that's older than `fresh`,
// when the page comes back into view, and when refetch() or invalidate() says so. The answer
// replaces what's shown, so the page never goes blank while it's asked.
//
// Each answer is kept under its key (the address, unless a key is given): two places asking for the
// same thing share one request and one answer. Signing out forgets it all (clearCache).

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { api, errorText, storeGet, storeSet } from "./api.service.ts";

type Entry = { data?: unknown; error: string; at: number; busy: boolean };
const STORE = "camp-cache";
// The shape of what's kept. Raise it when an answer's shape changes, so entries kept by an older
// page (which this one would misread) are dropped on load rather than shown.
const SHAPE = 1;
const KEEP_IN_MEMORY = 30;             // answers marked `keep: false` held in this tab (searches), the latest first
const KEEP = 40;                       // answers kept in the browser, the latest first
const OLDEST = 7 * 86_400_000;         // an answer older than this isn't shown again after a reload
const FRESH = 30_000;                  // asked again in the background when older than this

const entries = new Map<string, Entry>();
const urls = new Map<string, string>();          // key → the address it's read from
const asking = new Map<string, Promise<void>>();
const brief = new Set<string>();                 // keys whose answers aren't kept in the browser, and are held only briefly (searches)
const heard = new Map<string, Set<() => void>>();
let loaded = false;

// What was kept in the browser, read once on first use.
function load() {
  if (loaded) return;
  loaded = true;
  try {
    const file = JSON.parse(storeGet(STORE) ?? "{}") as { shape?: number; entries?: Record<string, { data: unknown; at: number }> };
    const kept = file.shape === SHAPE && file.entries ? file.entries : {}; // no shape, or another one: from an older page, so start empty
    for (const [k, v] of Object.entries(kept)) if (v && Date.now() - v.at < OLDEST) entries.set(k, { data: v.data, at: v.at, error: "", busy: false });
  } catch { /* nothing kept, or not readable: start empty */ }
}
function save() {
  const kept = [...entries].filter(([k, e]) => e.data !== undefined && !brief.has(k)).sort(([, a], [, b]) => b.at - a.at).slice(0, KEEP);
  // Too big for the browser's storage: keep fewer until it fits.
  for (let n = kept.length; n > 0; n = Math.floor(n / 2)) {
    try { localStorage.setItem(STORE, JSON.stringify({ shape: SHAPE, entries: Object.fromEntries(kept.slice(0, n).map(([k, e]) => [k, { data: e.data, at: e.at }])) })); return; }
    catch { /* over the quota */ }
  }
  storeSet(STORE, "{}");
}

function put(key: string, e: Entry) {
  entries.set(key, e);
  if (brief.has(key)) forgetOldBrief();
  for (const fn of heard.get(key) ?? []) fn();
}

// Searches typed one after another each leave an answer: keep the latest few, and never one that's on show.
function forgetOldBrief() {
  const old = [...brief].filter((k) => entries.has(k) && !heard.has(k) && !asking.has(k)).sort((a, b) => (entries.get(b)?.at ?? 0) - (entries.get(a)?.at ?? 0));
  for (const k of old.slice(KEEP_IN_MEMORY)) { entries.delete(k); urls.delete(k); brief.delete(k); }
}

// Ask the camp for `key` now, unless that's already under way.
function ask(key: string): Promise<void> {
  const url = urls.get(key);
  if (!url) return Promise.resolve();
  const going = asking.get(key);
  if (going) return going;
  const was = entries.get(key);
  put(key, { data: was?.data, error: was?.error ?? "", at: was?.at ?? 0, busy: true });
  const p = api(url).then(
    (data) => { put(key, { data, error: "", at: Date.now(), busy: false }); save(); },
    (err) => { const e = entries.get(key); put(key, { data: e?.data, error: errorText(err), at: e?.at ?? 0, busy: false }); },
  ).finally(() => asking.delete(key));
  asking.set(key, p);
  return p;
}

const stale = (key: string, fresh: number) => { const e = entries.get(key); return !e || (!e.busy && Date.now() - e.at > fresh); };

// When the page comes back into view, what's on it (heard) and stale is asked for again.
const freshOf = new Map<string, number>();
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    for (const k of heard.keys()) if (stale(k, freshOf.get(k) ?? FRESH)) void ask(k);
  });
}
// The key kept here is no good any more: what it read goes with it.
if (typeof window !== "undefined") window.addEventListener("camp:signed-out", () => clearCache());

// Ask again for everything kept whose key starts with `prefix`: what's shown now at once, the rest
// when next shown. For after a change that makes it out of date (a calendar ticked, a filter kept).
export function invalidate(prefix: string) {
  load();
  for (const [k, e] of entries) if (k.startsWith(prefix)) {
    entries.set(k, { ...e, at: 0 });
    if (heard.has(k)) void ask(k);
  }
}

// What's kept for `key` now, if anything, without asking (for a one-off read, like the wizard's).
export function cached<T>(key: string): T | undefined { load(); return entries.get(key)?.data as T | undefined; }

// Keep `data` as the answer for `key` now: what a change sent back (the calendars after a tick).
export function setCached(key: string, data: unknown) {
  load();
  put(key, { data, error: "", at: Date.now(), busy: entries.get(key)?.busy ?? false });
  save();
}

// Forget everything kept, in this tab and in the browser (signing out; between tests).
export function clearCache() {
  entries.clear(); asking.clear(); urls.clear(); brief.clear();
  loaded = true;
  storeSet(STORE, "{}");
  for (const set of heard.values()) for (const fn of set) fn();
}

export type Cached<T> = {
  data: T | undefined;   // the latest answer, possibly from earlier: undefined until there's one
  at: number;            // when that answer was read (ms; 0 when there's none), for "as of…" when a later ask failed
  error: string;         // the last ask's error ("" when it went well)
  loading: boolean;      // nothing to show yet: no answer and no error
  refreshing: boolean;   // being asked for again
  refetch: () => Promise<void>;
};

// url: what to read, or null for nothing (yet). key: what it's kept under, when the same address
// means different things (Jira's tickets, before and after the filter changes). fresh: how old
// (ms) an answer may be before it's asked for again on showing it.
// keep: false for answers not worth keeping in the browser (what a search typed as you go found):
// they're held in this tab only, the latest few.
export function useCached<T>(url: string | null, opts: { key?: string; fresh?: number; keep?: boolean } = {}): Cached<T> {
  const key = url === null ? null : opts.key ?? url;
  const fresh = opts.fresh ?? FRESH;
  load();
  if (key !== null && url !== null) { urls.set(key, url); freshOf.set(key, fresh); if (opts.keep === false) brief.add(key); }
  const subscribe = useCallback((fn: () => void) => {
    if (key === null) return () => {};
    const set = heard.get(key) ?? new Set();
    heard.set(key, set);
    set.add(fn);
    return () => { set.delete(fn); if (!set.size) heard.delete(key); };
  }, [key]);
  const entry = useSyncExternalStore(subscribe, () => (key === null ? undefined : entries.get(key)));

  useEffect(() => {
    if (key !== null && stale(key, fresh)) void ask(key);
  }, [key, fresh]);

  const refetch = useCallback(() => (key === null ? Promise.resolve() : ask(key)), [key]);
  const data = entry?.data as T | undefined;
  const error = entry?.error ?? "";
  return { data, at: data !== undefined ? entry?.at ?? 0 : 0, error, loading: key !== null && data === undefined && !error, refreshing: !!entry?.busy, refetch };
}
