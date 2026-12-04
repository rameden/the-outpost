// The mark a launch from the star chart puts on the outpost's address (…/?arrive=1#k=…), so its
// page knows the chart's star loop went to it held on the whole mark, and bursts it there
// (arrive.ts). Kept apart from the drawing so the page's main script can ask without carrying it.

export const ARRIVE = "arrive";
/** What the page sends (on window) once it has the camp's state and has drawn it: the mark over an arriving page bursts then, not on a page still filling in. */
export const DRAWN = "camp:drawn";

/** The address a launch goes to, with the mark on it. */
export function arrivingAt(url: string): string {
  try { const u = new URL(url); u.searchParams.set(ARRIVE, "1"); return u.href; }
  catch { return url; }
}

/** Whether this page was opened by a launch from the star chart. The mark is taken out of the address either way; the rest (the sign-in code after the #) stays. */
export function arriving(): boolean {
  const url = new URL(location.href);
  if (!url.searchParams.has(ARRIVE)) return false;
  url.searchParams.delete(ARRIVE);
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  return true;
}
