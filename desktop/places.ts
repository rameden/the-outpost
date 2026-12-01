// Where each window was left: its size and its place on the screen, kept from one run of the app
// to the next (windows.json in the app's own folder). The chart's window has one; an outpost's is
// kept by its port, which is what makes it that outpost's window (desktop/windows.ts).
//
// Nothing here imports Electron, so `node --test` runs it (desktop/places.test.ts). main.ts reads
// the file, asks placeFor() where a window goes, and writes the file as windows are moved.

export type Place = { x: number; y: number; width: number; height: number; maximized?: boolean };
export type Places = { chart?: Place; outposts: Record<string, Place> };
export type Size = { width: number; height: number };
// A screen's usable part (without the menu bar and the Dock), in the same coordinates as a Place.
export type Area = { x: number; y: number; width: number; height: number };

// No window comes back smaller than this, whatever the file says.
export const SMALLEST: Size = { width: 480, height: 360 };
// How much of a window's top edge has to be on a screen for it to be reachable there: enough of
// its title bar to take hold of.
const GRIP = { width: 120, height: 32 };

const whole = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

function place(raw: unknown): Place | undefined {
  const p = raw as Partial<Place> | null;
  if (!p || typeof p !== "object" || !whole(p.x) || !whole(p.y) || !whole(p.width) || !whole(p.height)) return undefined;
  return { x: Math.round(p.x), y: Math.round(p.y), width: Math.round(p.width), height: Math.round(p.height), ...(p.maximized === true ? { maximized: true } : {}) };
}

// The file as kept, or nothing remembered when it's missing, cut short or not what was written.
export function readPlaces(text: string): Places {
  let raw: { chart?: unknown; outposts?: unknown } | null = null;
  try { raw = JSON.parse(text); } catch { /* nothing remembered */ }
  const outposts: Record<string, Place> = {};
  if (raw && typeof raw === "object" && raw.outposts && typeof raw.outposts === "object") {
    for (const [port, p] of Object.entries(raw.outposts)) {
      const kept = place(p);
      if (kept && /^\d{1,5}$/.test(port)) outposts[port] = kept;
    }
  }
  const chart = raw && typeof raw === "object" ? place(raw.chart) : undefined;
  return { ...(chart ? { chart } : {}), outposts };
}

// How much of the window's top edge lies inside the area, as a width and a height.
function gripOn(p: Place, a: Area): Size {
  const width = Math.min(p.x + p.width, a.x + a.width) - Math.max(p.x, a.x);
  const height = Math.min(p.y + GRIP.height, a.y + a.height) - Math.max(p.y, a.y);
  return { width, height };
}

// Where a window opens. As it was left, when its title bar is still on one of the screens there
// are now; at the size it was left but wherever the system puts a new window (no x and y), when
// the screen it was on has gone; at the size given, when nothing was kept.
export function placeFor(kept: Place | undefined, areas: Area[], fresh: Size): Size & { x?: number; y?: number; maximized?: boolean } {
  if (!kept) return { ...fresh };
  const size = { width: Math.max(kept.width, SMALLEST.width), height: Math.max(kept.height, SMALLEST.height) };
  const maximized = kept.maximized ? { maximized: true } : {};
  const at = { ...kept, ...size };
  const reachable = areas.some((a) => { const g = gripOn(at, a); return g.width >= GRIP.width && g.height >= GRIP.height; });
  return reachable ? { x: kept.x, y: kept.y, ...size, ...maximized } : { ...size, ...maximized };
}
