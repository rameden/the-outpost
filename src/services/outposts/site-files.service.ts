// The files the Tour and the Promo page load from beside them (scripts/site-build.ts writes the
// links): the cuts of the Outpost faces the pages are set in, and their screenshots. An outpost
// serves the Tour at /splash, so these are /fonts/<name>.woff2 and /shots/<name>.webp, the same
// places the public site keeps them beside its pages.
//
// They are the repo's own files, the same for everyone, so they need no key, as the Tour needs
// none. That is also why the list is this short: nothing a user wrote, nothing of any camp/, and
// nothing that isn't named here. A font is one of SITE_FONTS and nothing else in the fonts folder;
// a picture is a .webp directly in docs/shots whose name is small letters, figures and hyphens.
// The name is taken as it stands in the address, never decoded and never joined to a folder until
// it has passed, so there is no path to climb out with.

import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE_ROOT } from "../../config/paths.js";

export const SITE_FONTS_DIR = join(CODE_ROOT, "ui", "src", "styles", "fonts");
export const SITE_SHOTS_DIR = join(CODE_ROOT, "docs", "shots");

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

// These keep their names when what's in them changes (a screenshot taken again is still
// plan-light.webp), so unlike the page's built files (ASSET_CACHE) they aren't kept for good: a
// day, as the public site keeps its own.
export const SITE_FILE_CACHE = "public, max-age=86400";

type Folders = { fonts: string; shots: string };

// One of those files, by request path ("/shots/plan-light.webp"), or null for anything else.
export function siteFile(pathname: string, folders: Folders = { fonts: SITE_FONTS_DIR, shots: SITE_SHOTS_DIR }): { type: string; body: Buffer } | null {
  const asked = /^\/(fonts|shots)\/([^/\\]+)$/.exec(pathname);
  if (!asked) return null;
  const [, folder, name] = asked;
  const font = folder === "fonts";
  if (font ? !SITE_FONTS.includes(name) : !SITE_SHOT.test(name)) return null;
  const file = join(font ? folders.fonts : folders.shots, name);
  try {
    if (!lstatSync(file).isFile()) return null; // a real file, not a link to one somewhere else
    return { type: font ? "font/woff2" : "image/webp", body: readFileSync(file) };
  } catch { return null; }
}
