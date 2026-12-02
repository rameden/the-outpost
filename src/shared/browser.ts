// The in-app browser: what the server and the page say to each other about it.
// The server runs one headless Chrome per outpost (src/services/browser/); the page's Browser
// panel (ui/src/browser/) shows its tabs as a stream of frames and sends your input back.

export type BrowserTab = {
  id: string; // Chrome's target id
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  crew?: BrowserCrew; // the crew member whose tab this is: each one that browses gets one of its own
  emulation?: BrowserEmulation; // the size it's drawn at and its colour scheme (absent: fit to the panel, as the system)
};

// How a tab is drawn. size: "fit" keeps the tab the panel's size; "phone" and "tablet" give it that
// fixed viewport (BROWSER_SIZES), drawn centred in the panel and scaled down to fit. scheme: what
// the page's prefers-color-scheme says ("auto": whatever Chrome's own default is, light).
export type BrowserSize = "fit" | "phone" | "tablet";
export type BrowserScheme = "auto" | "light" | "dark";
export type BrowserEmulation = { size: BrowserSize; scheme: BrowserScheme };
export const BROWSER_SIZES = { phone: { width: 375, height: 812 }, tablet: { width: 768, height: 1024 } } as const;
// POST /api/browser/emulate: change either or both. Answers { tab: BrowserTab }.
export type BrowserEmulateRequest = { tab: string; size?: BrowserSize; scheme?: BrowserScheme };

// GET /api/browser/servers: the dev servers up on this machine that this outpost started, for the
// address bar to suggest. A port something listens on, whose process came from one of the
// outpost's terminals or from a command the crew ran (from), with the folder it was started in
// (project: the linked folder's name, else the folder's own) and, for a terminal, its tab's title.
export type BrowserDevServer = { port: number; url: string; command: string; from: "terminal" | "crew"; project?: string; terminal?: string };

export type BrowserCrew = { id: string; name: string; emoji?: string };

// A page you bookmarked: the outpost's, kept on the server (camp/browser/bookmarks.json), so every
// window sees the same ones. A flat list in the order you put them in. added: an ISO time.
export type BrowserBookmark = { id: string; url: string; title: string; added: string };
// The bookmark routes (each answers { bookmarks: BrowserBookmark[] }, the whole list as it now is):
//   GET  /api/browser/bookmarks
//   POST /api/browser/bookmarks/add     { url, title? }  an address already kept isn't added again
//   POST /api/browser/bookmarks/rename  { id, title }    an empty title names it by its address
//   POST /api/browser/bookmarks/remove  { id }
//   POST /api/browser/bookmarks/move    { id, to }       to: its new place, counted from 0
export type BrowserBookmarks = { bookmarks: BrowserBookmark[] };

// Who is acting on the page: you, or a crew member on their own tab (tab), from their first
// browser tool call until 30 seconds after their last, or until their run ends.
export type BrowserDriver = { kind: "you" } | ({ kind: "crew"; tab: string } & BrowserCrew);

export type BrowserState = {
  available: boolean; // false when no Chrome was found
  reason?: string; // why not, in words the panel can show
  running: boolean; // Chrome is up right now
  tabs: BrowserTab[];
  front?: string; // the id of the tab the panel shows
  driver: BrowserDriver;
  // You took the page over from this crew member (Take over): their browser tools are told to wait
  // until you give it back, or their run ends.
  held?: BrowserCrew & { tab: string };
  bookmarks: BrowserBookmark[]; // sent with every state, so a change in one window shows in the others
};

// One picture of a tab: a base64 JPEG, width×height device pixels, for a viewport of
// width/scale × height/scale CSS pixels.
export type BrowserFrame = { tab: string; data: string; width: number; height: number; scale: number };

export type BrowserConsoleLine = { tab: string; level: "log" | "info" | "warn" | "error" | "debug"; text: string; at: number };

// Input is in CSS pixels of the tab's viewport. modifiers is CDP's bit set (BROWSER_MODIFIERS).
export type BrowserInput =
  | { kind: "mouse"; type: "down" | "up" | "move"; x: number; y: number; button: "left" | "middle" | "right" | "none"; clicks?: number; modifiers: number }
  | { kind: "wheel"; x: number; y: number; dx: number; dy: number; modifiers: number }
  | { kind: "key"; type: "down" | "up"; key: string; code: string; text?: string; modifiers: number }
  | { kind: "text"; text: string };

// POST /api/browser/driver: { take: true } takes the page from the crew member using it (or, with
// tab, from the one whose tab that is); { take: false } gives it back. Answers with the state.
export type BrowserDriverRequest = { take: boolean; tab?: string };

// Named events on GET /api/browser/stream, each with JSON data:
//   state    BrowserState         first on connect, then whenever tabs, the front tab, the driver or the bookmarks change
//   frame    BrowserFrame         the newest picture of the watched tab (the latest one is sent on connect)
//   console  BrowserConsoleLine
export type BrowserStreamEvent = "state" | "frame" | "console";

// POST /api/browser/screenshot: a picture of a tab, the visible area or (full) the whole page.
export type BrowserScreenshotRequest = { tab: string; full?: boolean };
// The answer: the picture, saved with the uploads (camp/uploads/<batch>/), so its first five fields
// are any upload's (what POST /api/upload answers) and it's attached the same way. width×height
// are its pixels. cut: the page was longer than a picture is allowed to be, so it stops partway.
export type BrowserScreenshot = {
  path: string; name: string; size: number; batch: string; image: boolean;
  width: number; height: number; full: boolean; cut: boolean;
};

export const BROWSER_MODIFIERS = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
