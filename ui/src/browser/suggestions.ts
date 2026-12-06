// What the browser's address bar suggests when you click in it: the dev servers this outpost has up
// (GET /api/browser/servers: started from its terminals or by the crew), the page you were last on
// in this project, and the addresses you went to lately. Once you type, the bookmarks that match
// (by address or name) come in after the dev servers. Kept in this browser (localStorage): the
// recent ones for every project, the last one per project.

import type { BrowserBookmark, BrowserDevServer } from "../../../src/shared/browser.ts";
import { storeGet, storeSet } from "../services/api.service.ts";
import { w } from "../utils/words.ts";

export type Suggestion = {
  url: string;
  label: string; // the address as it reads best: "localhost:5173/about"
  detail?: string; // where it came from: "web · npm run dev"
  kind: "server" | "bookmark" | "last" | "recent";
};

const RECENT_KEY = "camp-browser-recent";
const LAST_KEY = "camp-browser-last:"; // + the project's id
const RECENT_KEPT = 8;
const SHOWN = 10;

// "http://localhost:5173/" → "localhost:5173"; the scheme is left off http and https, and a bare "/" too.
export function addressLabel(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/^([^/?#]+)\/$/, "$1");
}

// Only pages worth going back to: http and https.
const worthKeeping = (url: string) => /^https?:\/\/[^/]/i.test(url);

function readList(key: string): string[] {
  try { const v = JSON.parse(storeGet(key) ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && worthKeeping(x)) : []; }
  catch { return []; }
}

export const recentAddresses = (): string[] => readList(RECENT_KEY);
export const lastAddress = (project: string | undefined): string | undefined => (project ? storeGet(LAST_KEY + project) ?? undefined : undefined);

// A page you were on: first among the recent ones, and this project's last.
export function rememberAddress(url: string, project: string | undefined): void {
  if (!worthKeeping(url)) return;
  storeSet(RECENT_KEY, JSON.stringify([url, ...recentAddresses().filter((u) => u !== url)].slice(0, RECENT_KEPT)));
  if (project) storeSet(LAST_KEY + project, url);
}

// "web · npm run dev", or for one started by the crew "api · started by the crew: node server.js"
// ("api · the Artificer's p3: npm run dev" for one a crew member keeps running in the background);
// a server whose folder isn't a project is named by its terminal's tab.
function serverDetail(s: BrowserDevServer): string {
  const where = s.project ?? (s.terminal ? `terminal “${s.terminal}”` : undefined);
  const what = s.from !== "crew" ? s.command : s.by && s.proc ? `the ${s.by}'s ${s.proc}: ${s.command}` : `started by the ${w("crew")}: ${s.command}`;
  return [where, what].filter(Boolean).join(" · ");
}

// The list to show, best first: dev servers, then bookmarks, then this project's last page, then
// the recent ones; each address once. With typed text, only those it matches (in the address or
// where it came from, a bookmark's name included). Bookmarks only once something is typed: the
// bar under the toolbar already shows them all.
export function suggestionsFor(o: { servers: BrowserDevServer[]; bookmarks?: BrowserBookmark[]; last?: string; recent: string[]; typed?: string }): Suggestion[] {
  const typing = !!(o.typed ?? "").trim();
  const all: Suggestion[] = [
    ...o.servers.map((s): Suggestion => ({ url: s.url, label: addressLabel(s.url), detail: serverDetail(s), kind: "server" })),
    ...(typing ? o.bookmarks ?? [] : []).map((b): Suggestion => ({ url: b.url, label: addressLabel(b.url), detail: `Bookmark · ${b.title}`, kind: "bookmark" })),
    ...(o.last && worthKeeping(o.last) ? [{ url: o.last, label: addressLabel(o.last), detail: "Last page in this project", kind: "last" } as Suggestion] : []),
    ...o.recent.filter(worthKeeping).map((url): Suggestion => ({ url, label: addressLabel(url), kind: "recent" })),
  ];
  const seen = new Set<string>();
  const typed = (o.typed ?? "").trim().toLowerCase();
  return all.filter((s) => {
    if (seen.has(s.url)) return false;
    seen.add(s.url);
    return !typed || s.url.toLowerCase().includes(typed) || (s.detail ?? "").toLowerCase().includes(typed);
  }).slice(0, SHOWN);
}
