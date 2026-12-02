// Costumes: while a decoration is on (seasons.ts), the crew dress for it. A hat or a mask drawn
// over each one's icon, in Orbit and on the Crew panel (components/Costume.tsx draws them). Only
// for looks: nothing a screen reader hears changes.
//
// Which costume goes with which decoration is here. Halloween has three, and each crew member
// keeps the same one all season; every costume comes in a few colours, one each by name.

import type { SeasonId } from "./seasons.ts";

export type CostumeKind = "santa" | "witch" | "mask" | "horns" | "party" | "flowers" | "beanie" | "headset";
export interface Costume { kind: CostumeKind; colour: string }

export const COSTUMES: Record<SeasonId, readonly CostumeKind[]> = {
  winter: ["santa"],
  halloween: ["witch", "mask", "horns"],
  newyear: ["party"],
  spring: ["flowers"],
  autumn: ["beanie"],
  arcade: ["headset"],
};

// The colours each costume comes in.
export const COLOURS: Record<CostumeKind, readonly string[]> = {
  santa: ["#d42a3c", "#1f8f50", "#c0306e", "#2d64c4"],
  witch: ["#f08a1c", "#7bd148", "#b06ee0", "#e8c547"],
  mask: ["#7b3fb8", "#e0663a", "#2a9d8f", "#c43a5a"],
  horns: ["#c9302c", "#8c3fc2", "#e2752b", "#d9a92e"],
  party: ["#e94f86", "#3d8fe0", "#2fb37a", "#f2b632"],
  flowers: ["#f28cb3", "#f5d34a", "#b892f0", "#ff9a6a"],
  beanie: ["#c8582a", "#7d8f3a", "#a3383a", "#d49a2c"],
  headset: ["#ff4fd8", "#3ef0ff", "#9dff4f", "#b36bff"],
};

// The same small number for the same name, every time.
function hash(name: string): number {
  let h = 2166136261;
  for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h;
}

// What a crew member wears while a decoration is on, or null with none on.
export function costumeFor(season: SeasonId | null | undefined, name: string): Costume | null {
  const kinds = season ? COSTUMES[season] : undefined;
  if (!kinds) return null;
  const h = hash(name);
  const kind = kinds[h % kinds.length];
  const colours = COLOURS[kind];
  return { kind, colour: colours[Math.floor(h / kinds.length) % colours.length] };
}
