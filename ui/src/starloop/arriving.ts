// The mark a launch from the star chart puts on the outpost's address (…/?arrive=<where>#k=…), so its
// page knows the chart's star loop went to it held on the whole mark, and bursts it there
// (arrive.ts). Kept apart from the drawing so the page's main script can ask without carrying it.
//
// <where> is where the chart's mark was on the screen as it left, so the page draws its own there,
// the same size: in the desktop app the outpost is a window of its own, of its own size and place,
// and a mark drawn in the middle of it would jump. In a browser it's the same tab, and comes out where
// it was anyway.

import type { MarkPlace } from "./starloop.ts";

export const ARRIVE = "arrive";
/** What the page sends (on window) once it has the camp's state and has drawn it: the mark over an arriving page bursts then, not on a page still filling in. */
export const DRAWN = "camp:drawn";

/** Where the chart's mark was on the screen: its dot, in screen pixels, and its size (a MarkPlace's k). */
export interface ScreenMark { sx: number; sy: number; k: number }

// The page's top-left corner on the screen: the window's, past its frame and whatever is above the
// page (a title bar, a browser's toolbars), with the sides' frame split evenly. Not exact in every
// browser, but the same for every page in one tab, so a mark taken from one and put on the next stays put.
const pageCorner = () => ({ x: screenX + (outerWidth - innerWidth) / 2, y: screenY + (outerHeight - innerHeight) });

/** Where a mark drawn at `place` on this page is on the screen. */
export function onScreen(place: MarkPlace): ScreenMark {
  const c = pageCorner();
  return { sx: c.x + place.x, sy: c.y + place.y, k: place.k };
}

/** Where a mark at `mark` on the screen is on this page, `w` by `h`: null when its dot isn't on the page. */
export function onPage(mark: ScreenMark, w: number, h: number): MarkPlace | null {
  const c = pageCorner(), x = mark.sx - c.x, y = mark.sy - c.y;
  return x >= 0 && x <= w && y >= 0 && y <= h ? { x, y, k: mark.k } : null;
}

/** The address a launch goes to, with the mark on it (and where it was, when that's known). */
export function arrivingAt(url: string, mark?: ScreenMark): string {
  try {
    const u = new URL(url);
    u.searchParams.set(ARRIVE, mark ? `${Math.round(mark.sx)},${Math.round(mark.sy)},${mark.k.toFixed(4)}` : "1");
    return u.href;
  } catch { return url; }
}

/**
 * Whether this page was opened by a launch from the star chart: null if not, else where the chart's
 * mark was (null in `mark` when it didn't say). The mark is taken out of the address either way; the
 * rest (the sign-in code after the #) stays.
 */
export function arriving(): { mark: ScreenMark | null } | null {
  const url = new URL(location.href);
  const said = url.searchParams.get(ARRIVE);
  if (said === null) return null;
  url.searchParams.delete(ARRIVE);
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  const [sx, sy, k] = said.split(",").map(Number);
  return { mark: Number.isFinite(sx) && Number.isFinite(sy) && k > 0 && k < 100 ? { sx, sy, k } : null };
}
