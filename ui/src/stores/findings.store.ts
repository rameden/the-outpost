// What you've done with review findings: sent to be fixed, or dismissed. The findings dock over the
// message box (feed/FindingsDock.tsx) lists the ones you haven't, and the list in the review itself
// (feed/Findings.tsx) marks the ones it sent here too, so sending from either counts for both.
//
// A finding is known by what it says (how serious, where, and its title), so the same finding read
// back from history later is still the one you dealt with. Kept in this browser, newest last, and
// cut to the last few hundred so it doesn't grow for ever.

import { useSyncExternalStore } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import type { Finding } from "../feed/Findings.tsx";

export type Handled = "sent" | "dismissed";
type Kept = Record<string, Handled>;

const KEY = "camp-findings-handled";
const KEEP = 400;

export const findingKey = (f: Pick<Finding, "severity" | "file" | "line" | "title">) => `${f.severity}|${f.file}|${f.line ?? ""}|${f.title}`;

function read(): Kept {
  try {
    const raw: unknown = JSON.parse(storeGet(KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Kept = {};
    for (const [k, v] of Object.entries(raw)) if (v === "sent" || v === "dismissed") out[k] = v;
    return out;
  } catch { return {}; }
}

let state: Kept = read();
const heard = new Set<() => void>();
const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; };

export const useHandled = () => useSyncExternalStore(subscribe, () => state);
export const handledNow = () => state;

// Marks these findings sent or dismissed (a later mark replaces an earlier one).
export function markFindings(list: Finding[], how: Handled) {
  if (!list.length) return;
  const next: Kept = { ...state };
  for (const f of list) { const k = findingKey(f); delete next[k]; next[k] = how; }
  const keys = Object.keys(next);
  state = keys.length > KEEP ? Object.fromEntries(keys.slice(-KEEP).map((k) => [k, next[k]])) : next;
  storeSet(KEY, JSON.stringify(state));
  for (const fn of heard) fn();
}

// For tests: start from what's in storage again.
export function reloadHandled() { state = read(); for (const fn of heard) fn(); }
