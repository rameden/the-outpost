// The indicator in the top bar: a dot in the light's colour (state.ts, lightOf) and its menu. On
// GNOME an indicator is a StatusNotifierItem shown by the AppIndicator extension, and a click on
// it opens its menu, so the menu's first item opens the panel; a desktop that sends the click
// itself opens it straight away (main.ts).
//
// Nothing here imports Electron, so `node --test` runs it (desktop/panel/tray.test.ts). main.ts
// turns the items into a Menu and the pixels into a NativeImage.

import type { Action } from "./actions.ts";
import { howLong, lightOf, runsGoing, type Colour, type PanelState } from "./state.ts";

export type Item = { label: string; action?: Action; enabled?: boolean } | { separator: true };

export function trayItems(s: PanelState): Item[] {
  const light = lightOf(s);
  const chart = s.units.find((u) => u.role === "chart");
  const up = chart?.active === "active";
  const runs = runsGoing(s.outposts);
  const facts: string[] = [];
  if (chart?.since) facts.push(`Up ${howLong(s.at - chart.since)}`);
  if (s.outposts.some((o) => o.running)) facts.push(`${s.outposts.filter((o) => o.running).length} running, ${runs} ${runs === 1 ? "run" : "runs"} going`);
  // Which outposts are up, by name, as the panel's Now card lists them.
  const now = s.outposts.filter((o) => o.running || o.starting).map((o) => (o.starting ? `${o.name} (starting)` : o.name));
  const code = s.code;
  const busy = !!s.doing;
  return [
    { label: light.line, enabled: false },
    ...(facts.length ? [{ label: facts.join(" · "), enabled: false }] : []),
    ...(now.length ? [{ label: `Now: ${now.join(", ")}`, enabled: false }] : []),
    ...(code?.head ? [{ label: `${code.branch || "no branch"} @ ${code.head.slice(0, 7)}${code.behind ? ` · ${code.behind} behind` : ""}`, enabled: false }] : []),
    { separator: true },
    { label: "Open panel", action: "panel" },
    { separator: true },
    ...(code && code.branch !== "main" ? [{ label: "Check out main", action: "checkout" as Action, enabled: !busy }] : []),
    ...(code?.behind ? [{ label: `Pull ${code.behind} ${code.behind === 1 ? "commit" : "commits"}`, action: "pull" as Action, enabled: !busy }] : []),
    up ? { label: "Restart Outpost", action: "restart", enabled: !busy } : { label: "Start Outpost", action: "start", enabled: !busy },
    ...(up ? [{ label: "Stop Outpost", action: "stop" as Action, enabled: !busy }] : []),
    { separator: true },
    { label: "Open star chart", action: "open-chart", enabled: s.answering },
    { label: "Show log", action: "show-log", enabled: !!chart },
    { separator: true },
    { label: "Quit panel", action: "quit" },
  ];
}

export const tooltipOf = (s: PanelState) => `Outpost: ${lightOf(s).line}`;

const RGB: Record<Colour, [number, number, number]> = {
  green: [0x1d, 0x9e, 0x75], amber: [0xef, 0x9f, 0x27], red: [0xe2, 0x4b, 0x4a], grey: [0x88, 0x87, 0x80],
};

// The indicator's picture: a dot in the colour, on nothing, `size` pixels square, as BGRA rows
// (what nativeImage.createFromBitmap takes), its edge smoothed over one pixel.
export function dotPixels(colour: Colour, size = 22): Buffer {
  const [r, g, b] = RGB[colour];
  const px = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2, radius = size * 0.3;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cover = Math.min(1, Math.max(0, radius + 0.5 - Math.hypot(x - c, y - c)));
      const i = (y * size + x) * 4;
      px[i] = b; px[i + 1] = g; px[i + 2] = r; px[i + 3] = Math.round(cover * 255);
    }
  }
  return px;
}
