// Whiteout's games, what each is handed, and how thick the haze is over the page for each. The
// bar they share with Barnstorm is components/GameBar.tsx.

import type { GameChoice } from "../components/GameBar.tsx";

export const TITLE = "Whiteout";

// descent: ski down an endless slope of your own under the haze (Descent.tsx).
// avalanche: the page itself is the slope, lap after lap down the window (Avalanche.tsx).
export type WhiteoutGame = "descent" | "avalanche";
export const GAMES: GameChoice<WhiteoutGame>[] = [
  { id: "descent", name: "Descent", says: "Ski down an endless slope under the haze, dodging what's in the way" },
  { id: "avalanche", name: "Avalanche", says: "Ski down the page itself, lap after lap, ploughing through it while the builders put it back" },
];

// The white haze over the page, as an opacity: thick enough in Descent that the page is a ghost
// under the snow, and thin in Avalanche, where the page is what you're skiing on. White in light
// and dark mode alike (it's snow). Tune by eye.
export const HAZE: Record<WhiteoutGame, number> = { descent: 0.75, avalanche: 0.25 };

// What a game is handed: whether it's paused, and how to ask to be paused, resumed, landed, or
// swapped for another of Whiteout's games.
export type GameProps = { paused: boolean; onPause: () => void; onResume: () => void; onClose: () => void; onGame: (g: WhiteoutGame) => void };

// How Avalanche marks the page before the rider gets there: orange netting round anything solid
// (a crash), a blue line under a heading (a jump), and the netting red for a moment when you hit
// it. The same in every look: part 4 dresses everything else for each decoration, but these are
// learned once.
export const MARK = { solid: "#ff7a1a", ramp: "#1f8bff", hit: "#ff2a2a" } as const;
export const MARK_FILL = 0.08; // how much of the orange is laid over a solid thing: a tint, not a cover
export const HIT_FLASH = 0.4; // seconds a solid thing's netting stays red after a crash into it
