// An HTML file shown as a page in the file viewer: its text, as the viewer has it (with any
// changes you haven't saved), held here a little while under a name nobody could guess, for the
// viewer's frame to load.
//
// The frame's address is that name and the file's path from the top of its folder
// (/api/preview/<name>/docs/index.html), so what the page links to by a relative path (its
// styles, scripts, pictures, another page) is found beside it, read from the folder as the viewer
// reads any file: never a secret, never outside the folder.
//
// The frame is let in by that name alone, not by the key: a page's own scripts run there, and a
// key in the frame's address would be theirs to read. Every answer under the name is sandboxed
// (PREVIEW_CSP): a place of its own with no way back to the camp (it can't read the page's storage
// or send anything with the key), no forms, and no fetch or XHR, so a script can't read the files
// beside it, only load them the way the page's own tags do, as a browser opening the file would.
// Pictures, styles, fonts and scripts from the web load as they would there too.
//
// Since a page's scripts can learn its name and could send it on, a name opens nothing to anyone
// else: it answers only the address that held it (this machine's own addresses counted as one,
// and someone who came through a proxy on this machine counted as whoever the proxy says they are).

import { randomBytes } from "node:crypto";
import { relayed } from "../outposts/access.service.js";

const KEEP_MS = 10 * 60_000;
const MAX_HELD = 24;
export type HeldPage = { text: string; root: string; path: string };
const held = new Map<string, HeldPage & { at: number; by: string }>();

// Who's asking, by address: this machine's own (IPv4, IPv6 or IPv4 written as IPv6) as one. A
// proxy on this machine connects from here whoever its visitor is, so a request that came through
// one (its headers say so, or it asks for a name of the proxy's) is the visitor's the proxy names.
// Every header that names one counts, whole: one a visitor made up can then only make them someone
// else again. Null when it came through a proxy that names nobody: its visitors can't be told apart.
type Headers = Record<string, string | string[] | undefined>;
const NAMES_VISITOR = ["cf-connecting-ip", "x-forwarded-for", "x-real-ip", "forwarded"];
export function askerOf(address: string | undefined, headers: Headers = {}, proxied: string[] = []): string | null {
  const a = (address ?? "").replace(/^::ffff:/, "");
  const from = a === "::1" || a.startsWith("127.") ? "loopback" : a;
  const host = String(headers.host ?? "").toLowerCase().replace(/:443$/, "");
  if (!relayed(headers) && !proxied.some((n) => n.replace(/:443$/, "") === host)) return from;
  const said = NAMES_VISITOR.flatMap((h) => { const v = String(headers[h] ?? "").trim(); return v ? [`${h}=${v}`] : []; });
  return said.length ? [from, ...said].join(" ") : null;
}

// Hold a page's text, with the folder it's in and its path there; answer the name it's held under.
// The oldest go first, past the limit.
export function holdPage(page: HeldPage, by: string, now = Date.now()): string {
  for (const [id, h] of held) if (now - h.at > KEEP_MS) held.delete(id);
  while (held.size >= MAX_HELD) held.delete(held.keys().next().value!);
  const id = randomBytes(18).toString("base64url");
  held.set(id, { ...page, at: now, by });
  return id;
}

// The page held under a name, while it's still held, for the address that held it.
export function heldPage(id: string, by: string, now = Date.now()): HeldPage | null {
  const h = held.get(id);
  if (!h || h.by !== by) return null;
  if (now - h.at > KEEP_MS) { held.delete(id); return null; }
  return { text: h.text, root: h.root, path: h.path };
}

// The frame's address for a held page: the name, then the file's path a segment at a time.
export const pageAddress = (id: string, path: string) => `/api/preview/${id}/${path.split("/").map(encodeURIComponent).join("/")}`;
// What an address under /api/preview/ asks for: the name, and the path after it ("" when there's none).
export function askedFor(pathname: string): { id: string; path: string } | null {
  const m = pathname.match(/^\/api\/preview\/([A-Za-z0-9_-]+)\/(.*)$/);
  if (!m) return null;
  try { return { id: m[1], path: m[2].split("/").map(decodeURIComponent).join("/") }; } catch { return null; }
}

// sandbox without allow-same-origin: an opaque origin, so nothing of the camp's (its storage, its
// key) is in reach. connect-src and form-action 'none': no fetch, no XHR, no form sent anywhere.
// 'self' is the frame's own address (the files beside the page), not the camp's origin.
export const PREVIEW_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; font-src 'self' data: https:; media-src 'self' data: blob: https:; frame-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'self'; frame-ancestors 'self'";
