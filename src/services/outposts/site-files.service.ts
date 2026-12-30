// The files the Tour, the Films page and the Promo page load from beside them (scripts/site-build.ts
// writes the links): the cuts of the Outpost faces the pages are set in, their screenshots, and the
// films the Tour and the Films page play in a frame. An outpost serves the Tour at /splash and the
// Films page at /films, so these are /fonts/<name>.woff2, /shots/<name>.webp and
// /films/<name>.html, the same places the public site keeps them beside its pages.
//
// They are the repo's own files, the same for everyone, so they need no key, as the Tour needs
// none. That is also why the list is this short: nothing a user wrote, nothing of any camp/, and
// nothing that isn't named here. A font is one of SITE_FONTS and nothing else in the fonts folder;
// a picture is a .webp directly in docs/shots whose name is small letters, figures and hyphens; a
// film is one of SITE_FILMS and nothing else in docs/films.
// The name is taken as it stands in the address, never decoded and never joined to a folder until
// it has passed, so there is no path to climb out with.

import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE_ROOT } from "../../config/paths.js";

export const SITE_FONTS_DIR = join(CODE_ROOT, "ui", "src", "styles", "fonts");
export const SITE_SHOTS_DIR = join(CODE_ROOT, "docs", "shots");
export const SITE_FILMS_DIR = join(CODE_ROOT, "docs", "films");

// The cuts the pages use (FACES in scripts/site-build/facts.ts, which the build holds to this
// list): four of the app's eleven. A page that needs a fifth adds it in both places.
export const SITE_FONTS: readonly string[] = [
  "outpost-sans-regular.woff2",
  "outpost-sans-semibold.woff2",
  "outpost-display-bold.woff2",
  "outpost-mono-regular.woff2",
];

// A screenshot's name: plan-light.webp, chart-dark.webp.
export const SITE_SHOT = /^[a-z0-9]+(?:-[a-z0-9]+)*\.webp$/;

// The films: each a page of its own in docs/films, drawn by the script it carries. Every one there
// is named here, and the test holds the list to the folder: a film added to docs/films is served
// once it's on this list, and nothing else in that folder ever is.
export const SITE_FILMS: readonly string[] = [
  "constellation.html",
  "ground-to-sky.html",
  "night-shift.html",
  "one-ticket.html",
  "stars-to-mark.html",
  "three-audit-findings.html",
  "trail-map.html",
  "whole-sky.html",
];

// The policy a film is served under. A film is one file that draws itself: its own inline style
// and script run, and it loads one kind of thing, a font from the outpost that serves it (the
// Outpost faces beside it at /fonts/, SITE_FONTS, which each film names first in its stacks).
// Nothing else from the outpost and nothing at all from anywhere else: no picture, no request
// its script could make, no font of another host's. It has no forms and frames nothing. And only
// a page of the outpost that serves it may put it in a frame: the Tour (/splash) and the Films
// page (/films), whose policy lets them frame the outpost's address and nothing else (SPLASH_CSP,
// ui-files.service.ts).
export const SITE_FILM_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

// Who may read a font from another origin: anyone. A film in the Tour's frame is sandboxed, so it
// has no origin of its own, and a browser hands such a page a font only when the answer says any
// origin may have it. The fonts are the repo's own files, the same for everyone and behind no key,
// so saying so gives nothing away. (A picture and a film are never read that way, and say nothing.)
export const SITE_FONT_ORIGIN = "*";

// These keep their names when what's in them changes (a screenshot taken again is still
// plan-light.webp), so unlike the page's built files (ASSET_CACHE) they aren't kept for good: a
// day, as the public site keeps its own.
export const SITE_FILE_CACHE = "public, max-age=86400";

type Folders = { fonts: string; shots: string; films: string };
const KINDS = {
  fonts: { type: "font/woff2", named: (name: string) => SITE_FONTS.includes(name), origin: SITE_FONT_ORIGIN },
  shots: { type: "image/webp", named: (name: string) => SITE_SHOT.test(name) },
  films: { type: "text/html; charset=utf-8", named: (name: string) => SITE_FILMS.includes(name), policy: SITE_FILM_CSP },
} as const;

// One of those files, by request path ("/shots/plan-light.webp"), or null for anything else. A
// film comes with the policy it has to be served under, a font with who may read it from elsewhere.
export function siteFile(pathname: string, folders: Folders = { fonts: SITE_FONTS_DIR, shots: SITE_SHOTS_DIR, films: SITE_FILMS_DIR }): { type: string; body: Buffer; policy?: string; origin?: string } | null {
  const asked = /^\/(fonts|shots|films)\/([^/\\]+)$/.exec(pathname);
  if (!asked) return null;
  const folder = asked[1] as keyof typeof KINDS, name = asked[2], kind = KINDS[folder];
  if (!kind.named(name)) return null;
  const file = join(folders[folder], name);
  try {
    if (!lstatSync(file).isFile()) return null; // a real file, not a link to one somewhere else
    return { type: kind.type, body: readFileSync(file), ...("policy" in kind ? { policy: kind.policy } : {}), ...("origin" in kind ? { origin: kind.origin } : {}) };
  } catch { return null; }
}
