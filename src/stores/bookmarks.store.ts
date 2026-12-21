// The in-app browser's bookmarks (camp/browser/bookmarks.json): the outpost's, not one window's,
// so every window and device that opens the browser sees the same ones.
//
// A flat list, in the order you put them in: no folders. Only web pages are kept (http and https),
// each address once. The browser's state carries the list (browser.service.ts), which is how a
// change made in one window reaches the others.

import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import type { BrowserBookmark } from "../shared/browser.js";
import { readJsonFile, UnreadableFile, writeJsonAtomic } from "../utils/atomic.js";
import { refuse } from "../utils/http.js";
import { campDir } from "../config/paths.js";

export const BOOKMARKS_PATH = campDir("browser", "bookmarks.json");
export const MAX_BOOKMARKS = 200;
const MAX_URL = 4096;
const MAX_TITLE = 120;
const ID_RE = /^[a-z0-9]{6,24}$/;

const isBookmark = (b: any): b is BrowserBookmark => !!b && typeof b === "object" && typeof b.id === "string" && ID_RE.test(b.id)
  && typeof b.url === "string" && webPage(b.url) && typeof b.title === "string" && typeof b.added === "string";

function webPage(url: string): boolean {
  if (url.length > MAX_URL) return false;
  try { const u = new URL(url); return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname; } catch { return false; }
}

const tidy = (title: unknown) => String(title ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
// A bookmark with no title is named by its address: the host, and the path if there is one.
const fallbackTitle = (url: string) => url.replace(/^https?:\/\//i, "").replace(/\/$/, "").slice(0, MAX_TITLE);

// The browser's state asks for the list every time it's sent, which is often while a page loads:
// so the file is read again only when it has changed (or the outpost's folder has).
let cache: { at: string; key: string; list: BrowserBookmark[] } | null = null;
function stamp(): string {
  try { const st = statSync(BOOKMARKS_PATH); return `${st.mtimeMs}:${st.size}`; } catch { return "none"; }
}

// Every bookmark, in the order they're kept.
export function loadBookmarks(): BrowserBookmark[] {
  const at = process.cwd();
  const key = stamp();
  if (cache && cache.at === at && cache.key === key) return cache.list.map((b) => ({ ...b }));
  const kept = readJsonFile(BOOKMARKS_PATH, []);
  const seen = new Set<string>();
  const list = (Array.isArray(kept) ? kept.filter(isBookmark) : []).filter((b) => !seen.has(b.url) && !!seen.add(b.url));
  cache = { at, key, list };
  return list.map((b) => ({ ...b }));
}

// For the browser's state, which goes out as a page loads: a file that can't be opened leaves the
// bookmarks as they were last read, or none, rather than take the browser panel down with it. The
// bookmarks' own routes, and every change to them, still say what's wrong.
export function shownBookmarks(): BrowserBookmark[] {
  try { return loadBookmarks(); } catch (err) {
    if (!(err instanceof UnreadableFile)) throw err;
    return cache?.at === process.cwd() ? cache.list.map((b) => ({ ...b })) : [];
  }
}

function save(list: BrowserBookmark[]): BrowserBookmark[] {
  writeJsonAtomic(BOOKMARKS_PATH, list);
  cache = { at: process.cwd(), key: stamp(), list };
  return list.map((b) => ({ ...b }));
}

function find(list: BrowserBookmark[], id: unknown): number {
  const i = list.findIndex((b) => b.id === id);
  if (i < 0) throw refuse(404, "That bookmark has gone.");
  return i;
}

// A page, added at the end. An address that's already kept isn't added again: the list is
// answered as it is.
export function addBookmark(input: { url?: unknown; title?: unknown }): BrowserBookmark[] {
  const url = String(input.url ?? "").trim();
  if (!webPage(url)) throw refuse(400, "Only web pages (http and https) can be bookmarked.");
  const list = loadBookmarks();
  if (list.some((b) => b.url === url)) return list;
  if (list.length >= MAX_BOOKMARKS) throw refuse(400, `That's ${MAX_BOOKMARKS} bookmarks already: remove some you no longer need first.`);
  const bookmark: BrowserBookmark = { id: randomBytes(6).toString("hex"), url, title: tidy(input.title) || fallbackTitle(url), added: new Date().toISOString() };
  return save([...list, bookmark]);
}

// A new name. An empty one names it by its address again.
export function renameBookmark(id: unknown, title: unknown): BrowserBookmark[] {
  const list = loadBookmarks();
  const i = find(list, id);
  list[i] = { ...list[i], title: tidy(title) || fallbackTitle(list[i].url) };
  return save(list);
}

export function removeBookmark(id: unknown): BrowserBookmark[] {
  const list = loadBookmarks();
  list.splice(find(list, id), 1);
  return save(list);
}

// Move one to another place in the list: to is where it ends up, counted from 0 (past the end: last).
export function moveBookmark(id: unknown, to: unknown): BrowserBookmark[] {
  if (typeof to !== "number" || !Number.isInteger(to)) throw refuse(400, "to is the place to move it to, counted from 0.");
  const list = loadBookmarks();
  const [b] = list.splice(find(list, id), 1);
  list.splice(Math.max(0, Math.min(to, list.length)), 0, b);
  return save(list);
}
