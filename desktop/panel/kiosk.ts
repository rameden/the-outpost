// The panel as the box's own screen: kiosk mode (npm run panel -- --kiosk, or
// npm run panel:install -- --kiosk). Instead of a dashboard that drops down from the indicator and
// goes when it loses focus, the panel fills a small touch screen on the box (made for a 5" 800x480
// one) and stays: nothing on it closes it, and main.ts opens it again if it's closed or its page
// crashes. The screen stays on while it runs (main.ts asks the session not to blank it). The
// indicator in the top bar works as before alongside it.
//
// It stands in for a desk clock too. Most of the time it's a picture frame: the Outpost wallpapers
// (docs/brand/wallpapers/desktop/800x480/, each moving once it has faded in: sceneOf; or a folder of
// your own with --wallpapers=<dir>, which stand still) turning
// slowly behind a big clock and date, with the light's dot and line in a corner. A tap shows the
// dashboard; a minute with no taps goes back to the frame, unless a question is waiting or
// something is going (kioskView).
//
// Nothing here imports Electron, so `node --test` runs it (desktop/panel/kiosk.test.ts).

export type Size = { width: number; height: number };
export type Bounds = Size & { x: number; y: number };

// The screen the kiosk page is laid out for; a bigger one shows it larger (zoomFor).
export const KIOSK_SIZE: Size = { width: 800, height: 480 };

export type Mode = { kiosk: boolean; screen: Size | null; wallpapers: string | null };

const sizeFrom = (s: string | undefined): Size | null => {
  const m = /^(\d{2,5})x(\d{2,5})$/i.exec(s?.trim() ?? "");
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
};

// Kiosk mode is --kiosk, or OUTPOST_PANEL=kiosk. --screen=800x480 (or OUTPOST_PANEL_SCREEN) names
// the screen to fill by its size, for a box with more than one screen where the smallest isn't it.
// --wallpapers=<dir> (or OUTPOST_PANEL_WALLPAPERS) is a folder of pictures for the frame instead
// of Outpost's own.
export function modeFrom(argv: string[], env: Record<string, string | undefined> = {}): Mode {
  const kiosk = argv.includes("--kiosk") || env.OUTPOST_PANEL === "kiosk";
  const flag = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  return { kiosk, screen: sizeFrom(flag("screen") ?? env.OUTPOST_PANEL_SCREEN), wallpapers: (flag("wallpapers") ?? env.OUTPOST_PANEL_WALLPAPERS)?.trim() || null };
}

export type Display = { id: number; bounds: Bounds; primary: boolean };

// The screen the kiosk fills: the one of the size asked for, if there is one; else the only one;
// else the smallest (the touch screen beside a monitor), and of two the same, not the primary.
export function screenFor(displays: Display[], want: Size | null): Display | null {
  if (!displays.length) return null;
  if (want) {
    const match = displays.find((d) => d.bounds.width === want.width && d.bounds.height === want.height);
    if (match) return match;
  }
  const area = (d: Display) => d.bounds.width * d.bounds.height;
  return [...displays].sort((a, b) => area(a) - area(b) || Number(a.primary) - Number(b.primary))[0];
}

// How far to zoom the page so the 800x480 layout fills a screen of this size: the page keeps its
// shape and grows with the screen, never past what fits both ways.
export function zoomFor(screen: Size): number {
  const z = Math.min(screen.width / KIOSK_SIZE.width, screen.height / KIOSK_SIZE.height);
  return Math.max(0.5, Math.min(4, Math.floor(z * 20) / 20));
}

// How long to wait before opening the page again after it went (closed, or its page crashed), from
// the times it went: at once the first time, then longer each time it goes again within a minute,
// so a page that crashes as it loads doesn't spin.
export function reopenDelay(went: number[], now: number): number {
  const recent = went.filter((t) => now - t < 60_000).length;
  return recent <= 1 ? 500 : Math.min(30_000, 500 * 2 ** (recent - 1));
}

// How long a question waits on the screen before it's taken as Cancel.
export const ASK_FOR_MS = 30_000;

// The clock in the kiosk's header, for a screen that stands in for a desk clock: the time in the
// box's own 12- or 24-hour way, and the date month first, as everywhere in Outpost. Read from the
// local time; the preload sets it every second, apart from the state.
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function clockOf(d: Date, hour12: boolean): { time: string; half: string; date: string } {
  const h = d.getHours(), mm = String(d.getMinutes()).padStart(2, "0");
  const time = hour12 ? `${h % 12 || 12}:${mm}` : `${String(h).padStart(2, "0")}:${mm}`;
  return { time, half: hour12 ? (h < 12 ? "AM" : "PM") : "", date: `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}` };
}

// --- The picture frame ------------------------------------------------------------------------

// Outpost's own wallpapers for the frame, from the checkout (docs/brand/wallpapers/README.md).
export const WALLPAPERS = ["docs", "brand", "wallpapers", "desktop", "800x480"];
// How often the picture turns, and how long the dashboard stays with nobody touching it.
export const WALLPAPER_EVERY_MS = 3 * 60_000;
export const IDLE_MS = 60_000;

const PICTURE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

// A file's picture type, or null when it isn't one the frame shows.
export const pictureType = (name: string): string | null => (name.startsWith(".") ? null : PICTURE[/\.([a-z]+)$/i.exec(name)?.[1].toLowerCase() ?? ""] ?? null);

// The pictures in a folder's listing, in order.
export const picturesIn = (names: string[]): string[] => names.filter((n) => pictureType(n)).sort();

// The next picture: any but the ones shown lately (all but one of them, up to the last six), so
// each comes round before long and none twice running. rand is Math.random, or a fixed one in tests.
export function nextPicture(pictures: string[], shown: string[], rand: () => number): string | null {
  if (!pictures.length) return null;
  const recent = new Set(shown.slice(-Math.min(6, pictures.length - 1)));
  const fresh = pictures.filter((p) => !recent.has(p));
  const from = fresh.length ? fresh : pictures;
  return from[Math.min(from.length - 1, Math.floor(rand() * from.length))];
}

// The scene one of Outpost's own wallpapers was drawn from, by its file's name
// (outpost-<scene>-800x480.png), or null for any other picture. The frame plays the scenes that move
// (docs/brand/wallpapers/scenes.js) over their stills.
export const sceneOf = (name: string): string | null => /^outpost-([a-z][a-z-]*[a-z])-\d+x\d+\.png$/.exec(name)?.[1] ?? null;

// How long the frame waits between two frames of a moving picture, from how long one takes to
// draw: thirty a second while they're quick, and fewer when they aren't, so drawing never takes
// more than about a third of the time. It's a clock on a box with other work to do.
export const frameGap = (drawMs: number): number => Math.min(250, Math.max(1000 / 30, drawMs * 3));
// A picture has faded in over the last after this long (page.ts, .art), and its scene starts moving.
export const FADE_MS = 2_000;

export type View = "frame" | "dashboard";

// What the kiosk shows now: the dashboard while a question waits or something is going (so its
// answer and what it says are seen), the frame once the dashboard has gone a minute untouched.
export function kioskView(o: { view: View; idleMs: number; asking: boolean; doing: boolean }): View {
  if (o.asking || o.doing) return "dashboard";
  return o.view === "dashboard" && o.idleMs >= IDLE_MS ? "frame" : o.view;
}
