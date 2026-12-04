// Whiteout's games, what each is handed, and how thick the haze is over the page for each. The
// bar they share with Barnstorm is components/GameBar.tsx.

import type { GameChoice } from "../components/GameBar.tsx";

export const TITLE = "Whiteout";

// descent: ski down an endless slope of your own under the haze (Descent.tsx). Avalanche, the
// page as the slope, comes in part 3.
export type WhiteoutGame = "descent";
export const GAMES: GameChoice<WhiteoutGame>[] = [
  { id: "descent", name: "Descent", says: "Ski down an endless slope under the haze, dodging what's in the way" },
];

// The white haze over the page, as an opacity: thick enough in Descent that the page is a ghost
// under the snow. White in light and dark mode alike (it's snow). Tune by eye.
export const HAZE: Record<WhiteoutGame, number> = { descent: 0.75 };

// What a game is handed: whether it's paused, and how to ask to be paused, resumed, landed, or
// swapped for another of Whiteout's games.
export type GameProps = { paused: boolean; onPause: () => void; onResume: () => void; onClose: () => void; onGame: (g: WhiteoutGame) => void };
