// Find in a window's page (Edit → Find, ⌘F): Electron has no find bar of its own, so ⌘F did nothing.
//
// The bar is a small page of its own (findBarPage), laid over the window's top right corner in a
// view of its own (main.ts), so typing in it never moves focus in the page being searched, and the
// page itself is given nothing: it isn't told it is being searched, and can't call back. Its
// preload (desktop/findbar.ts) does what the bar does and says it on FIND_CHANNEL; main.ts runs
// Electron's own search (webContents.findInPage) on the page and sends back how many it found.
//
// What's here is free of Electron, so `node --test` reads it (desktop/find.test.ts).

export const FIND_CHANNEL = "outpost:find";        // the bar → main.ts: what to look for, or to close
export const FOUND_CHANNEL = "outpost:find-found"; // main.ts → the bar: how many, which one; or to take focus

// What the bar asks for. `fresh`: the words changed, so the search starts again from the top
// (findInPage's findNext); otherwise it steps to the next or previous one.
export type FindAsk = { do: "find"; text: string; forward: boolean; fresh: boolean } | { do: "close" };
// What the bar is told.
export type FindTell = { do: "found"; active: number; total: number } | { do: "focus"; text: string };

// A message on FIND_CHANNEL, if it is one: it comes from a page, so it's checked, not trusted.
export const MOST_TEXT = 500;
export function askFrom(said: unknown): FindAsk | null {
  if (!said || typeof said !== "object") return null;
  const s = said as Record<string, unknown>;
  if (s.do === "close") return { do: "close" };
  if (s.do !== "find" || typeof s.text !== "string" || s.text.length > MOST_TEXT) return null;
  return { do: "find", text: s.text, forward: s.forward !== false, fresh: s.fresh === true };
}

// "3 of 12" beside the box; "No matches" when there are none; nothing while it's empty.
export function countLabel(text: string, active: number, total: number): string {
  if (!text) return "";
  if (total === 0) return "No matches";
  return `${Math.max(1, active)} of ${total}`;
}

// Where the bar sits in a window's content (its own coordinates): the top right corner, as a
// browser's does. The view is a little larger than the bar so its shadow has room.
export const BAR = { width: 380, height: 56, right: 12, top: 4 };
export function barBounds(content: { width: number; height: number }) {
  const width = Math.min(BAR.width, Math.max(0, content.width - 2 * BAR.right));
  return { x: Math.max(0, content.width - width - BAR.right), y: BAR.top, width, height: BAR.height };
}

const LIGHT = "--bg: #ffffff; --fg: #1d1d1f; --dim: #6e6e73; --line: rgba(0,0,0,.14); --hover: rgba(0,0,0,.06); --focus: #2f6fdb;";
const DARK = "--bg: #2a2a2d; --fg: #f2f2f4; --dim: #a1a1a6; --line: rgba(255,255,255,.16); --hover: rgba(255,255,255,.08); --focus: #6aa0ff;";

// The bar's page. Its preload fills in what it does; this is only how it looks. Light or dark
// follows the window (nativeTheme, which follows the page's own theme: theme.ts), but `dark` keeps
// it dark: the star chart is dark whatever the system is, and doesn't say a theme.
export function findBarPage(dark = false): string {
  const colors = dark
    ? `:root { color-scheme: dark; ${DARK} }`
    : `:root { color-scheme: light dark; ${LIGHT} }\n  @media (prefers-color-scheme: dark) { :root { ${DARK} } }`;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Find</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
  ${colors}
  html, body { margin: 0; background: transparent; overflow: hidden; font: 13px/1 -apple-system, system-ui, "Segoe UI", sans-serif; color: var(--fg); }
  form { position: absolute; inset: 6px 6px 10px; display: flex; align-items: center; gap: 4px; padding: 0 6px 0 8px;
    background: var(--bg); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.18); }
  input { flex: 1; min-width: 0; height: 26px; padding: 0 6px; border: 2px solid transparent; border-radius: 5px; background: transparent; color: inherit; font: inherit; outline: none; }
  input:focus { border-color: var(--focus); }
  output { color: var(--dim); font-variant-numeric: tabular-nums; white-space: nowrap; min-width: 4.5em; text-align: right; padding-right: 4px; }
  button { width: 26px; height: 26px; padding: 0; border: 2px solid transparent; border-radius: 5px; background: transparent; color: inherit; font: inherit; font-size: 14px; cursor: default; }
  button:hover { background: var(--hover); }
  button:focus-visible { outline: none; border-color: var(--focus); }
  button:disabled { color: var(--dim); opacity: .5; background: transparent; }
</style></head>
<body><form autocomplete="off" role="search" aria-label="Find in page">
  <input id="text" type="text" placeholder="Find in page" aria-label="Find in page" spellcheck="false">
  <output id="count" aria-live="polite"></output>
  <button type="button" id="previous" title="Previous (⇧↩)" aria-label="Previous match">↑</button>
  <button type="button" id="next" title="Next (↩)" aria-label="Next match">↓</button>
  <button type="button" id="close" title="Close (Esc)" aria-label="Close">✕</button>
</form></body></html>`;
}
