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
