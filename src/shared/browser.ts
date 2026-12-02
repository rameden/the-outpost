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
};

export type BrowserCrew = { id: string; name: string; emoji?: string };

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
//   state    BrowserState         first on connect, then whenever tabs, the front tab or the driver change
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
