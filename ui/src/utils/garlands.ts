// What a decoration hangs under the top bar, and which you can choose from (Settings → Appearance,
// kept in this browser by stores/prefs.store.ts). components/Decor.tsx draws the string of lights,
// the marquee and Winter's garland; components/Garlands.tsx draws the rest. Whichever it is, it's
// also a quiet status bar: while a crew member works, every third piece takes their colour.

import type { SeasonId } from "./seasons.ts";

export type GarlandId =
  | "lights" | "marquee" | "garland"
  | "bunting" | "daisies" | "blossoms"
  | "leaves" | "acorns" | "lanterns"
  | "pumpkins" | "webs" | "bats"
  | "icicles"
  | "tinsel" | "stars" | "disco"
  | "invaders" | "hearts";

export interface GarlandOption { id: GarlandId; name: string }

// Each decoration's choices, in the order they're shown, and the one it wears until you choose.
export const GARLANDS: Record<SeasonId, { options: readonly GarlandOption[]; fallback: GarlandId }> = {
  spring: { fallback: "bunting", options: [{ id: "bunting", name: "Bunting" }, { id: "daisies", name: "Daisy chain" }, { id: "blossoms", name: "Blossoms" }] },
  autumn: { fallback: "leaves", options: [{ id: "leaves", name: "Leaves" }, { id: "acorns", name: "Acorns and pinecones" }, { id: "lanterns", name: "Lanterns" }] },
  halloween: { fallback: "lights", options: [{ id: "lights", name: "Lights" }, { id: "pumpkins", name: "Pumpkins" }, { id: "webs", name: "Cobwebs" }, { id: "bats", name: "Paper bats" }] },
  winter: { fallback: "lights", options: [{ id: "lights", name: "Lights" }, { id: "garland", name: "Garland" }, { id: "icicles", name: "Icicles" }] },
  newyear: { fallback: "lights", options: [{ id: "lights", name: "Lights" }, { id: "tinsel", name: "Tinsel" }, { id: "stars", name: "Stars" }, { id: "disco", name: "Disco balls" }] },
  arcade: { fallback: "marquee", options: [{ id: "marquee", name: "Marquee" }, { id: "invaders", name: "Invaders" }, { id: "hearts", name: "Hearts" }] },
};

// The one a decoration wears: what you chose for it, if that's still one of its own, or its fallback.
export function garlandFor(season: string, chosen: string | null): GarlandId | null {
  const g = GARLANDS[season as SeasonId];
  if (!g) return null;
  return g.options.find((o) => o.id === chosen)?.id ?? g.fallback;
}
