// The Scribe's drafts of a worktree's commit message and pull request text (src/shared/drafts.ts),
// as the page holds them: one of each per worktree, kept after the dialog closes. Reopening the
// dialog takes the draft that's there (or carries on waiting for the one being written) instead of
// sending the Scribe again, and the buttons that open it say where it stands. A draft is dropped
// when the worktree is changed by a click (a commit, a push, a pull request: REPO_CHANGED) or when
// its turn failed, so the next open writes a fresh one. Kept for the tab's life (sessionStorage),
// so a reload mid-draft still hears the Scribe's turn end.

import { useSyncExternalStore } from "react";
import { errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { REPO_CHANGED, RUN_ENDED, type RunEnded } from "../services/bus.service.ts";
import { draftFromReply, type CommitDraft, type DraftKind, type PrText } from "../../../src/shared/drafts.ts";
import type { SendResult } from "../types/camp.ts";

export type ScribeEntry =
  | { stage: "writing"; id: string | null; queued: boolean }
  | { stage: "ready"; draft: CommitDraft | PrText }
  | { stage: "failed"; why: string };

const KEY = "camp-scribe-drafts";
const load = (): Record<string, ScribeEntry> => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? "{}"); } catch { return {}; } };
let entries: Record<string, ScribeEntry> = load();
const heard = new Set<() => void>();
const ended = new Map<string, RunEnded>(); // turns that ended before their send was answered
const keyOf = (kind: DraftKind, path: string) => `${kind}|${path}`;

function set(key: string, e: ScribeEntry | null) {
  entries = { ...entries };
  if (e) entries[key] = e; else delete entries[key];
  try { sessionStorage.setItem(KEY, JSON.stringify(entries)); } catch { /* private mode: kept in memory only */ }
  heard.forEach((l) => l());
}

function finish(key: string, e: RunEnded) {
  if (e.status !== "done") return set(key, { stage: "failed", why: `The Scribe's turn ended (${e.status}) without a draft.` });
  const draft = key.startsWith("commit|") ? draftFromReply("commit", e.text) : draftFromReply("pr", e.text);
  set(key, draft ? { stage: "ready", draft } : { stage: "failed", why: "The Scribe answered without a draft in the shape asked for: its reply is in the conversation." });
}

let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener(RUN_ENDED, (ev) => {
    const e = (ev as CustomEvent<RunEnded>).detail;
    const key = Object.keys(entries).find((k) => { const x = entries[k]; return x.stage === "writing" && x.id === e.id; });
    if (key) finish(key, e);
    else if (Object.values(entries).some((x) => x.stage === "writing" && x.id === null)) ended.set(e.id, e);
  });
  window.addEventListener(REPO_CHANGED, (ev) => {
    const path = (ev as CustomEvent<{ path: string }>).detail.path;
    for (const k of Object.keys(entries)) if (k.endsWith(`|${path}`)) set(k, null);
  });
}
listen();

export const scribeEntry = (kind: DraftKind, path: string): ScribeEntry | null => entries[keyOf(kind, path)] ?? null;

// Send the Scribe in for this worktree, unless it's writing or has written this draft already.
export function startScribe(kind: DraftKind, path: string, brief: string, replyTo: string) {
  const key = keyOf(kind, path);
  const now = entries[key];
  if (now && now.stage !== "failed") return;
  set(key, { stage: "writing", id: null, queued: false });
  sendOnce<SendResult>("/api/send", { text: brief, replyTo, aside: true }).then((r) => {
    if (entries[key]?.stage !== "writing") return; // dropped meanwhile (the worktree changed)
    const early = ended.get(r.id);
    ended.delete(r.id);
    if (early) finish(key, early);
    else set(key, { stage: "writing", id: r.id, queued: r.position > 0 });
  }, (e) => set(key, { stage: "failed", why: `The Scribe couldn't be sent: ${errorText(e)}` }));
}

export function useScribeEntry(kind: DraftKind, path: string | undefined): ScribeEntry | null {
  return useSyncExternalStore((l) => { heard.add(l); return () => { heard.delete(l); }; }, () => (path ? scribeEntry(kind, path) : null));
}

// For tests: forget every draft.
export function forgetScribeDrafts() { entries = {}; ended.clear(); try { sessionStorage.removeItem(KEY); } catch { /* */ } heard.forEach((l) => l()); }
