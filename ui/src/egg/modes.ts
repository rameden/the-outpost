// Barnstorm's two games, and what either is handed. The bar they share with other games is
// components/GameBar.tsx.

import type { GameChoice } from "../components/GameBar.tsx";

// wreck: fly over the page and shoot it to bits (Barnstorm.tsx). sortie: a top-down shooter over
// the same page, against waves of enemy aircraft (Sortie.tsx).
export type Mode = "wreck" | "sortie";
export const MODES: GameChoice<Mode>[] = [
  { id: "wreck", name: "Wreck", says: "Fly over the page and shoot it to bits, while the builders put it back" },
  { id: "sortie", name: "Sortie", says: "A top-down shooter: waves of enemy aircraft, three lives, and a loop to get you out of trouble" },
];

// What either game is handed: whether it's paused, and how to ask to be paused, resumed,
// landed, or swapped for the other game.
export type GameProps = { paused: boolean; onPause: () => void; onResume: () => void; onClose: () => void; onMode: (m: Mode) => void };
