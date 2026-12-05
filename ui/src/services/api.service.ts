import { useSyncExternalStore } from "react";
import type { ArchivedNotes, RestoredNote } from "../types/camp.ts";
// Talking to the camp server. Every request carries the camp's key.
//
// The key is never in a link. The link the camp prints carries a one-time sign-in code
// (…/#k=<code>); the page trades it for the key and keeps the key in this browser's storage for
// this address and port, where no other site or local server can read it. After that the plain
// address opens by itself, and a tab left open carries on when the camp restarts.

const KEY_NAME = "camp-key";
const kept = (): string => { try { return localStorage.getItem(KEY_NAME) ?? ""; } catch { return ""; } };
const keep = (key: string) => { try { if (key) localStorage.setItem(KEY_NAME, key); else localStorage.removeItem(KEY_NAME); } catch { /* private mode: it lasts until the page is closed */ } };
export let TOKEN = kept();

// Sign this browser in, as the page opens. True when it holds a key the camp accepts (or the camp
// can't be reached just now, in which case the page opens and waits for it); false when there's
// no key, or the camp says the one kept here is no longer good.
export async function signIn(): Promise<boolean> {
  const url = new URL(location.href);
  const code = new URLSearchParams(url.hash.replace(/^#/, "")).get("k");
  const inLink = url.searchParams.get("t"); // a link from before sign-in codes: taken once, then out of the address
  if (code || inLink) {
    url.hash = "";
    url.searchParams.delete("t");
    history.replaceState(null, "", url.pathname + url.search); // neither stays in the address bar
  }
  if (code) {
    try {
      const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && typeof j.token === "string") { TOKEN = j.token; keep(TOKEN); }
    } catch { /* the camp isn't answering: fall back on a key already kept here */ }
  } else if (inLink) { TOKEN = inLink; keep(TOKEN); }
  if (!TOKEN) return false;
  try {
    const r = await fetch("/api/ping", { headers: { "x-camp-token": TOKEN } });
    if (isRelaySignIn(r)) noteRelaySignIn(); // the relay's sign-in lapsed: the camp's key is fine, keep it
    else if (r.status === 401) { signOut(); return false; }
  } catch { /* not reachable right now: the page says so and keeps trying */ }
  return true;
}
// The remote relay answers a lapsed Google sign-in with a 401 that carries this header (the camp's
// own 401 doesn't). That's not the camp refusing the key, so the key stays; the page offers to sign in again.
export const isRelaySignIn = (r: { status: number; headers: { get(k: string): string | null } }) =>
  r.status === 401 && r.headers.get("x-outpost-relay") === "sign-in";
let relayLapsed = false;
const relayListeners = new Set<() => void>();
export function noteRelaySignIn() { if (!relayLapsed) { relayLapsed = true; for (const l of relayListeners) l(); } }
export const resetRelaySignIn = () => { relayLapsed = false; for (const l of relayListeners) l(); };
export function useRelaySignIn(): boolean {
  return useSyncExternalStore((l) => { relayListeners.add(l); return () => { relayListeners.delete(l); }; }, () => relayLapsed);
}
// The event stream can't show its status or headers, so after an error ask once, cheaply, why.
export async function checkRelaySignIn(): Promise<boolean> {
  try {
    const r = await fetch("/api/ping", { headers: { "x-camp-token": TOKEN } });
    if (isRelaySignIn(r)) { noteRelaySignIn(); return true; }
  } catch { /* unreachable: the page's own offline notice covers it */ }
  return false;
}
// The key kept here is no good any more (the camp was given a new one): forget it and say so.
export function signOut() {
  TOKEN = "";
  keep("");
  if (typeof window !== "undefined") window.dispatchEvent(new Event("camp:signed-out"));
}

// A call that gets no answer in this long is given up on, so a hung request can't leave a button
// disabled or a cached read "asking" for good. The few calls that do real work before they
// answer (a model reading, a git push, an upload) are given much longer.
export const API_TIMEOUT_MS = 30_000;
export const SLOW_API_TIMEOUT_MS = 300_000;
const SLOW_API = /^\/api\/(brief|debrief|retro|project\/(survey|chronicle|payoff)|tickets\/(draft|plans|attach)|jira\/attach|memory\/(tidy|care|merge)|rules\/find|skills\/(curate|install|inspect)|self-edit|shell|shell-reviewer|repo\/|pulls\/address|fork|upload|evals\/promote|limits\/refresh|runtime|auto-titles|adhd-version|models|home)(\/|\?|$)/;
export const timeoutFor = (path: string) => (SLOW_API.test(path) ? SLOW_API_TIMEOUT_MS : API_TIMEOUT_MS);

// An error the camp answered with: `status` is its HTTP status, so a caller can tell a refusal
// ("that run isn't running any more": 409) from a call that never got through.
export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
// A fresh id for one attempt at a change (crypto.randomUUID needs a secure page, which one reached over a LAN address isn't).
export const newKey = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
export const statusOf = (e: unknown): number | undefined => (e instanceof ApiError ? e.status : undefined);

// key: one id for one attempt at a change (a message), sent along so the camp can tell a repeat of
// it (sent again after the answer was lost) from a new one, and answers the repeat with the first answer.
export async function api<T = unknown>(path: string, body?: unknown, opts: { timeoutMs?: number; key?: string } = {}): Promise<T> {
  const ctl = new AbortController();
  const timeoutMs = opts.timeoutMs ?? timeoutFor(path);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
  try {
    const r = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: { "x-camp-token": TOKEN, "content-type": "application/json", ...(opts.key ? { "x-idempotency-key": opts.key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    const j = await r.json().catch(() => ({}));
    if (isRelaySignIn(r)) { noteRelaySignIn(); throw new ApiError("Your sign-in to the remote relay has run out. Reload the page to sign in again.", 401); }
    if (r.status === 401 && TOKEN) signOut();
    if (!r.ok) throw new ApiError(j.error || r.statusText, r.status);
    return j as T;
  } catch (e) {
    if (timedOut) throw new Error("That didn't answer in time. Check that it's running, then try again.");
    throw e;
  } finally { clearTimeout(timer); }
}

// Links the browser fetches by itself (images, the event stream) carry the token in the address.
const withToken = (url: string) => `${url}${url.includes("?") ? "&" : "?"}t=${encodeURIComponent(TOKEN)}`;
export const eventsUrl = () => withToken("/events");
// One of a bug report's pictures (bugreports.store.ts): a step's, or "end.jpg".
export const reportShotUrl = (id: string, name: string) => withToken(`/api/browser/report/shot?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`);
export const termStreamUrl = (id: string) => withToken(`/api/term/stream?id=${encodeURIComponent(id)}`);
// The in-app browser's stream of one tab: its pictures, the tabs, and its console (browser.service.ts).
// No tab: the stream follows whichever tab is in front, so a panel with none hears of the first.
export const browserStreamUrl = (tab?: string) => withToken(tab ? `/api/browser/stream?tab=${encodeURIComponent(tab)}` : "/api/browser/stream");
// A place inside a linked folder (root: one of its worktrees), for the Files flyout.
export const treeQuery = (link: string, root: string | undefined, path: string) =>
  `link=${encodeURIComponent(link)}${root ? `&root=${encodeURIComponent(root)}` : ""}&path=${encodeURIComponent(path)}`;
export const treeImageUrl = (link: string, root: string | undefined, path: string) => withToken(`/api/tree/raw?${treeQuery(link, root, path)}`);
// One of a ticket's images, from its own tracker's camp route (/api/jira or /api/linear).
export const ticketImageUrl = (api: string, key: string, id: string) => withToken(`${api}/image?key=${encodeURIComponent(key)}&id=${encodeURIComponent(id)}`);
export const thumbUrl = (path: string) => withToken(`/api/upload?path=${encodeURIComponent(path)}`);
export const outputUrl = (id: string, path: string) => withToken(`/api/agent/output?id=${encodeURIComponent(id)}&path=${encodeURIComponent(path)}`);

// A place's archived notes (stale ones the night shift moved out; recall still searches them), and
// putting one back among its notes.
export const archivedNotes = (where: string) => api<ArchivedNotes>(`/api/memory/archived?where=${encodeURIComponent(where)}`);
export const restoreNote = (where: string, text: string) => api<RestoredNote>("/api/memory/restore", { where, text });

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function storeGet(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
export function storeRemove(k: string) { try { localStorage.removeItem(k); } catch { /* nothing was kept */ } }
export function storeSet(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode: nothing is remembered */ } }
