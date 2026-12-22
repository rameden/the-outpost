// Every place on the page the perf run looks for, in one list: selectors.test.ts holds each one to
// the page's own source, so a class that's renamed fails `npm test` and not only a run weeks later.
// Nothing in perf.ts, page.ts or inject.ts names a class or an id of the page itself. Three things they
// find another way aren't here, so no test holds them: the switch steps' button or link in the list,
// by the conversation's title; the star chart's outpost, by its text; and a conversation's last row,
// by the mark the seed puts in a `code` (inject.ts). The run fails by name when it can't find one.

// The message box, the feed, and what stands in for a view while its script is fetched.
export const COMPOSER = ".pc-composer [contenteditable]:not([contenteditable='false'])";
export const FEED = "#feed";
export const LOADING = ".lazy-wait";

// The pane that's opened and closed by its /command.
export const PANEL = { command: "notes", sel: "aside.notes" };

// Each view that's a script of its own: its /command, what's drawn, and how it's closed (Escape, or the command again).
export const VIEWS: { command: string; sel: string; close: "escape" | "again" }[] = [
  { command: "settings", sel: ".pc-settings", close: "escape" },
  { command: "orbit", sel: ".orbit", close: "escape" },
  { command: "terminal", sel: "section.pc-term", close: "again" },
  { command: "browser", sel: "section.browser", close: "again" },
  { command: "standup", sel: ".standup", close: "escape" },
];

// What the winter decoration draws: the falling snow, and the drift along the bottom.
export const DECOR = ["canvas.decor-fall", "svg.scene-ground"];

export const SELECTORS = [COMPOSER, FEED, LOADING, PANEL.sel, ...VIEWS.map((v) => v.sel), ...DECOR];

// An expression for the page: is something drawn under this selector?
export const drawn = (sel: string) => `[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.getClientRects().length)`;
