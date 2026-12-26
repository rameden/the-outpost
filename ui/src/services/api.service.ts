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

// The link this page was opened with carried a key the camp turned down, and it was left at that:
// said once you're in (components/StatusLine.tsx), or on the sign-in page.
export const LINK_REFUSED = "That link was out of date, so the key in it wasn't used.";
let linkBad = false;
export const linkRefused = () => linkBad;
export const linkRefusedSaid = () => { linkBad = false; };

// Said on the window when that's found out later, with the page already open (tryLink).
export const LINK_ANSWERED = "camp:link-answered";

// A link's key the camp couldn't be asked about, while another is kept here: held for this tab (a
// reload included) and tried until the camp answers, so a good new link isn't lost to a restart.
const LINK_NAME = "camp-link-key";
export const LINK_RETRY_MS = 5_000;
let held = (() => { try { return sessionStorage.getItem(LINK_NAME) ?? ""; } catch { return ""; } })();
let again: ReturnType<typeof setTimeout> | undefined;
function hold(key: string) {
  held = key;
  try { if (key) sessionStorage.setItem(LINK_NAME, key); else sessionStorage.removeItem(LINK_NAME); } catch { /* private mode: it lasts until the page is closed */ }
  clearTimeout(again);
  if (key) again = setTimeout(() => void tryLink(), LINK_RETRY_MS);
}
export const linkWaiting = () => !!held;
let untried = ""; // a link's key taken with none kept here, while the camp couldn't be asked about it

async function tryLink() {
  const key = held;
  const good = await accepts(key);
  if (held !== key) return; // settled meanwhile, by signing in
  if (good === null) return hold(key);
  hold("");
  if (good) { TOKEN = key; keep(key); return; }
  linkBad = true;
  window.dispatchEvent(new Event(LINK_ANSWERED));
}

// What the camp makes of a key: null when it can't be asked just now (no answer in time is that
// too), or answers something else. The page draws nothing until it's known, so it isn't given long.
export const ASK_TIMEOUT_MS = 5_000;
async function accepts(key: string): Promise<boolean | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ASK_TIMEOUT_MS);
  try {
    const r = await fetch("/api/ping", { headers: { "x-camp-token": key }, signal: ctl.signal });
    return r.ok ? true : r.status === 401 ? false : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

// Sign this browser in, as the page opens. True when it holds a key the camp accepts (or the camp
// can't be reached just now, in which case the page opens and waits for it); false when there's
// no key, or the camp says the one kept here is no longer good.
export async function signIn(): Promise<boolean> {
  linkBad = false;
  const url = new URL(location.href);
  const code = new URLSearchParams(url.hash.replace(/^#/, "")).get("k");
  const given = url.searchParams.get("t"); // a link from before sign-in codes: taken once, then out of the address
  if (code || given) {
    url.hash = "";
    url.searchParams.delete("t");
    history.replaceState(null, "", url.pathname + url.search); // neither stays in the address bar
  }
  let traded = false;
  if (code) {
    try {
      const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && typeof j.token === "string") { TOKEN = j.token; keep(TOKEN); traded = true; }
    } catch { /* the camp isn't answering: fall back on a key already kept here */ }
  }
  // A key in the link takes the place of the one kept here only once the camp has accepted it: an
  // old link mustn't cost this browser a key that works. While the camp can't be asked, the kept one
  // is what the page waits with and the link's is held; with none kept, the link's is.
  const inLink = given || held;
  hold("");
  if (inLink && !traded && inLink !== TOKEN) {
    const good = await accepts(inLink);
    if (good || (good === null && !TOKEN)) { TOKEN = inLink; keep(TOKEN); untried = good ? "" : inLink; return true; }
    if (good === null) { hold(inLink); return true; }
    linkBad = true;
  }
  if (!TOKEN) return false;
  if (await accepts(TOKEN) === false) { signOut(); return false; }
  return true; // (or not reachable right now: the page says so and keeps trying)
}
// The key kept here is no good any more (the camp was given a new one): forget it and say so.
// (Another tab may have signed in with the new one since: that one stays kept.)
export function signOut() {
  if (kept() === TOKEN) keep("");
  if (TOKEN && TOKEN === untried) linkBad = true; // it came in a link, and this is the camp's first word on it
  untried = "";
  TOKEN = "";
  if (typeof window !== "undefined") window.dispatchEvent(new Event("camp:signed-out"));
}

// The camp refused a call sent with this key: signed out, unless the key has been replaced since.
export function turnedDown(sent: string) { if (sent && sent === TOKEN) signOut(); }

// Said on the window each time the camp's event stream connects (hooks/useCampEvents.ts): the camp
// is there, so what couldn't be sent while it wasn't (a note's save) can be tried now.
export const CAMP_HEARD = "camp:heard";

// A call that gets no answer in this long is given up on, so a hung request can't leave a button
// disabled or a cached read "asking" for good. The few calls that do real work before they
// answer (a model reading, a git push, an upload) are given much longer.
export const API_TIMEOUT_MS = 30_000;
export const SLOW_API_TIMEOUT_MS = 300_000;
const SLOW_API = /^\/api\/(brief|debrief|retro|project\/(survey|chronicle|payoff)|tickets\/(draft|plans|attach)|jira\/attach|memory\/(tidy|care|merge)|rules\/find|unrated\/auto|skills\/(curate|install|inspect)|self-edit|shell|shell-reviewer|repo\/|pulls\/address|fork|upload|evals\/promote|limits\/refresh|runtime|auto-titles|adhd-version|models|home)(\/|\?|$)/;
export const timeoutFor = (path: string) => (SLOW_API.test(path) ? SLOW_API_TIMEOUT_MS : API_TIMEOUT_MS);

// An error the camp answered with: `status` is its HTTP status, so a caller can tell a refusal
// ("that run isn't running any more": 409) from a call that never got through.
// `data` is the whole answer, for a refusal that says more than its message (unchecked: read it with care).
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly data?: unknown) { super(message); }
}
// A fresh id for one attempt at a change (crypto.randomUUID needs a secure page, which one reached over a LAN address isn't).
export const newKey = (): string => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
export const statusOf = (e: unknown): number | undefined => (e instanceof ApiError ? e.status : undefined);
// The camp turned it down (a 4xx): it wasn't done. Anything else, no answer at all included, may have been.
export const refused = (e: unknown): boolean => { const s = statusOf(e); return s !== undefined && s >= 400 && s < 500; };

// key: one id for one attempt at a change (a message), sent along so the camp can tell a repeat of
// it (sent again after the answer was lost) from a new one, and answers the repeat with the first answer.
let planLease = "";
const leaseWatchers = new Set<() => void>();
export async function unlockPlan(code: string) {
  planLease = (await api<{ lease: string }>("/api/chatgpt-plan/unlock", { code }, { timeoutMs: 50000 })).lease;
  for (const fn of leaseWatchers) fn();
}
// Whether this tab has been unlocked at the desktop (the lease may since have run out: the camp says so).
export const planUnlocked = () => !!planLease;
export function onPlanUnlock(fn: () => void) { leaseWatchers.add(fn); return () => { leaseWatchers.delete(fn); }; }
// keepalive: the browser finishes the request though the page has gone (a save as you leave; small bodies only).
export async function api<T = unknown>(path: string, body?: unknown, opts: { timeoutMs?: number; key?: string; keepalive?: boolean } = {}): Promise<T> {
  const ctl = new AbortController();
  const timeoutMs = opts.timeoutMs ?? timeoutFor(path);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
  const sent = TOKEN;
  try {
    const r = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: { ...(planLease && path.startsWith("/api/chatgpt-plan/") ? { "x-plan-owner": planLease } : {}), "x-camp-token": sent, "content-type": "application/json", ...(opts.key ? { "x-idempotency-key": opts.key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
      ...(opts.keepalive ? { keepalive: true } : {}),
    });
    // The camp always answers in JSON. An answer that isn't (cut off as a tunnel dropped, or as the
    // server failed part-way through) says nothing: it's an error, never an empty success that a
    // cached read would keep and show again after every reload.
    const text = await r.text();
    let j: any = {};
    let whole = r.status === 204 || !r.ok;
    try { if (text) { j = JSON.parse(text); whole = true; } } catch { /* not JSON */ }
    if (r.status === 401) turnedDown(sent);
    if (!r.ok) throw new ApiError(j.error || r.statusText, r.status, j);
    if (!whole) throw new ApiError("That answer was cut off on the way. Try again.", r.status);
    return j as T;
  } catch (e) {
    if (timedOut) throw new Error("That didn't answer in time. Check that it's running, then try again.");
    throw e;
  } finally { clearTimeout(timer); }
}

// Links the browser fetches by itself (images, the event stream) carry the token in the address.
const withToken = (url: string) => `${url}${url.includes("?") ? "&" : "?"}t=${encodeURIComponent(TOKEN)}`;
// since: the last event a reconnecting page has, so the camp can say when its replay can't reach back that far.
// boot: the start of the camp that number is from; while it's still that one, the camp sends only what came after.
export const eventsUrl = (since?: number, boot?: string) => withToken(since ? `/events?since=${since}${boot ? `&boot=${encodeURIComponent(boot)}` : ""}` : "/events");
// One of a bug report's pictures (bugreports.store.ts): a step's, or "end.jpg".
export const reportShotUrl = (id: string, name: string) => withToken(`/api/browser/report/shot?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`);
export const termStreamUrl = (id: string) => withToken(`/api/term/stream?id=${encodeURIComponent(id)}`);
// The in-app browser's stream of one tab: its pictures, the tabs, and its console (browser.service.ts).
// No tab: the stream follows whichever tab is in front, so a panel with none hears of the first.
export const browserStreamUrl = (tab?: string) => withToken(tab ? `/api/browser/stream?tab=${encodeURIComponent(tab)}` : "/api/browser/stream");
// A small picture of a tab as it is now, for the conversation's row under a crew member's browsing (BrowsingRow).
export const browserThumbUrl = (tab: string) => withToken(`/api/browser/thumb?tab=${encodeURIComponent(tab)}`);
// A place inside a linked folder (root: one of its worktrees), for the Files flyout.
export const treeQuery = (link: string, root: string | undefined, path: string) =>
  `link=${encodeURIComponent(link)}${root ? `&root=${encodeURIComponent(root)}` : ""}&path=${encodeURIComponent(path)}`;
// A video, for the viewer to play (the camp sends it by the part the player asks for).
export const treeVideoUrl = (link: string, root: string | undefined, path: string) => withToken(`/api/tree/video?${treeQuery(link, root, path)}`);
export const treePdfUrl = (link: string, root: string | undefined, path: string) => withToken(`/api/tree/pdf?${treeQuery(link, root, path)}`);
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
