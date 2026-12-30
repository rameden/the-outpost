// Mission control's page, as built files. The page is a React app in ui/ that Vite builds into
// ui/dist (`npm run ui:serve` builds it when it's missing or out of date): one index.html plus hashed
// scripts and styles under assets/. The camp server serves those and nothing else from disk.
//
// The page runs under a Content-Security-Policy with no inline scripts or styles. It holds
// nothing of the camp (it's the same built files for everyone), so it and its assets are served
// without the key; the page signs in for itself (ui/src/services/api.service.ts) before it asks for anything.

import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { CODE_ROOT } from "../../config/paths.js";
import { withOutpost } from "../../config/outpost.js";
import { buildIdOf } from "../../shared/build.js";

export const UI_DIST = join(CODE_ROOT, "ui", "dist");

// Which build of the page is on disk now (src/shared/build.ts), told to each page that connects so
// one left open across a rebuild can say it's out of date. Read again only when the file changes.
let builtId: { mtime: number; id: string | null } | null = null;
export function uiBuildId(dist = UI_DIST): string | null {
  const file = join(dist, "index.html");
  try {
    const mtime = statSync(file).mtimeMs;
    if (!builtId || builtId.mtime !== mtime) builtId = { mtime, id: buildIdOf(readFileSync(file, "utf8")) };
    return builtId.id;
  } catch { return null; }
}

export const UI_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// The same policy, plus one exception for styles: a <style> element carrying this launch's
// nonce. The terminal pane needs it (xterm.js writes its colours and cell sizes into style
// elements it creates); the page's own script gives those elements the nonce. Inline styles
// without it, and all inline scripts, stay blocked.
export const uiCsp = (styleNonce: string) =>
  /^[A-Za-z0-9+/=_-]{16,}$/.test(styleNonce) ? UI_CSP.replace("style-src 'self'", `style-src 'self' 'nonce-${styleNonce}'`) : UI_CSP;

// hq: what the active pack calls mission control ("The bridge"). It's handed in, since this file is
// also the star chart's (scripts/launch.ts), which runs outside any one outpost and its pack.
export const uiNotBuilt = (hq = "Mission control") => `${hq}'s page hasn't been built yet. Open the link \`npm run ui\` prints (it serves the page as you edit it), or build it with \`npm run ui:build\`.`;
export const UI_NOT_BUILT = uiNotBuilt();

// The Tour: Outpost's introduction (docs/index.html, written by scripts/site-build.ts from
// docs/site/), served at /splash. It's the same static page that's in the repo, so it needs no token
// and reads nothing of the camp. Its own policy allows its inline style and script, and three kinds
// of file from the outpost that serves it and from nowhere else: fonts and pictures ('self', which
// the page loads from /fonts/ and /shots/: site-files.service.ts, the only things those two
// addresses answer with; the one picture written into the page as data is its icon, so img-src
// takes data: and font-src doesn't), and a page of the same outpost in a frame (frame-src 'self'):
// the Tour plays a film that way, docs/films/<name>.html at /films/, which is served under a policy
// of its own that loads nothing but those fonts (SITE_FILM_CSP, site-files.service.ts).
// Any other page of the outpost refuses to be framed (frame-ancestors 'none' on the app's page, this
// one, the Films page and the Parts Catalog), and a page anywhere else isn't 'self'. Nothing else:
// no script, style or font from anywhere else, no fetch (with no connect-src, default-src 'none'
// holds), no forms. So the page can ask the outpost that serves it for a font, a picture or a film,
// and can ask nobody else for anything.
export const SPLASH_FILE = join(CODE_ROOT, "docs", "index.html");

export const SPLASH_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// The page links the Films page by its file's name beside it in docs/ (films.html, films.html#one-ticket).
// From an outpost that page is /films.
export function splashPage(file = SPLASH_FILE): string | null {
  return existsSync(file) ? readFileSync(file, "utf8").replaceAll('href="films.html', 'href="/films') : null;
}

// The Films page (docs/films.html, built with the Tour): every film as a still with Play, each
// played in a frame from /films/ as the Tour plays its two. It's served at /films, under the Tour's
// own policy, since it asks for the same three things and nothing more: the fonts, its stills from
// /shots/ and a film to frame. Its links to the Tour name the file beside it, which from an outpost
// is /splash.
export const FILMS_FILE = join(CODE_ROOT, "docs", "films.html");

export function filmsPage(file = FILMS_FILE): string | null {
  return existsSync(file) ? readFileSync(file, "utf8").replaceAll('href="index.html"', 'href="/splash"') : null;
}

// The Parts Catalog's site (docs/parts.html, written by scripts/parts-site.ts): the design system,
// with every card of it running. Like the tour it's the repo's own static page, with nothing of
// the camp in it and no token. It carries its fonts and pictures as data and runs each card in a
// frame it writes itself, so its policy allows inline style and script and data: fonts and
// pictures, and no request to anywhere. Served at /parts.
export const PARTS_FILE = join(CODE_ROOT, "docs", "parts.html");

export const PARTS_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// Its links to the tour and the landing page name the files beside it in docs/. From an outpost
// the tour is /splash and the landing page is the public one.
export function partsPage(file = PARTS_FILE): string | null {
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8").replaceAll('href="index.html"', 'href="/splash"').replaceAll('href="landing.html"', 'href="https://outpostmae.app/"');
}

const ASSET_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

// The page, or null when ui/dist hasn't been built. The only things filled in are this launch's
// style nonce and the outpost's name (outpost.ts): the camp's key is never written into the page
// or onto a link.
export function uiPage(dist = UI_DIST, styleNonce = "", outpost?: string): string | null {
  const file = join(dist, "index.html");
  if (!existsSync(file)) return null;
  return withOutpost(readFileSync(file, "utf8").replace("__CAMP_NONCE__", styleNonce), outpost);
}

// The page's own addresses (ui/src/utils/address.ts): each page and conversation has one, and all of
// them are this same page, which reads the address to know what to show. Only these first parts:
// /api, /assets, /events, /splash, /films, /parts, /fonts, /shots and anything else keep their own answers.
export const APP_PATHS = ["home", "all", "new", "c", "p", "projects", "tickets", "slack", "rate", "activity", "memory", "settings", "browser", "standup"];
export function isAppPath(pathname: string): boolean {
  return APP_PATHS.includes(pathname.split("/")[1] ?? "") && !pathname.includes("..");
}

// Built files are named by what's in them (index-abc123.js), so a browser can keep them for good:
// a new build gives them new names, and the page (never kept: its nonce is new each launch)
// names the new ones.
export const ASSET_CACHE = "public, max-age=31536000, immutable";

// Does an Accept-Encoding header take this encoding? ("gzip, deflate, br", "br;q=0" says no.)
function accepts(header: string, encoding: string): boolean {
  return header.split(",").some((part) => {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    return name.trim() === encoding && !params.some((p) => /^\s*q=0(\.0*)?\s*$/.test(p));
  });
}

// One built file from ui/dist/assets, by request path ("/assets/index-abc123.js"). Only files
// of a known type that really are inside that folder; anything else is null. When the build left
// a compressed copy beside it (index-abc123.js.br, .gz: scripts/ui-build.ts makes them) and the
// browser takes that encoding, that copy is sent instead, brotli first.
export function uiAsset(pathname: string, dist = UI_DIST, acceptEncoding = ""): { type: string; body: Buffer; encoding?: "br" | "gzip" } | null {
  if (!pathname.startsWith("/assets/")) return null;
  let rel: string;
  try { rel = decodeURIComponent(pathname.slice("/assets/".length)); } catch { return null; }
  if (!rel || rel.includes("\0")) return null;
  const root = resolve(dist, "assets");
  const abs = resolve(root, rel);
  const type = ASSET_TYPES[extname(abs).toLowerCase()];
  if (!type || !abs.startsWith(root + sep) || !existsSync(abs) || !statSync(abs).isFile()) return null;
  for (const [encoding, ext] of [["br", ".br"], ["gzip", ".gz"]] as const) {
    if (accepts(acceptEncoding, encoding) && existsSync(abs + ext)) return { type, body: readFileSync(abs + ext), encoding };
  }
  return { type, body: readFileSync(abs) };
}
