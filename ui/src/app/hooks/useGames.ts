// The games over the page, Barnstorm (egg/) and Whiteout (whiteout/): whether each is off, on or
// paused, and the ways to change that. Only one is ever on the page: starting or resuming one
// pauses the other if it's on, so the two never share the window (a paused game keeps
// everything about itself, and is there in the ··· menu to come back to).

import { useCallback, useMemo, useState } from "react";

export type Play = "off" | "on" | "paused";
export type GameName = "barnstorm" | "whiteout";
export type Games = Record<GameName, Play>;

const OTHER: Record<GameName, GameName> = { barnstorm: "whiteout", whiteout: "barnstorm" };

// One game set to `to`, and the other paused if this one's now on and it was too.
export function playing(was: Games, game: GameName, to: Play): Games {
  const other = OTHER[game];
  return { ...was, [game]: to, [other]: to === "on" && was[other] === "on" ? "paused" : was[other] } as Games;
}

export function useGames() {
  const [games, setGames] = useState<Games>({ barnstorm: "off", whiteout: "off" });
  const set = useCallback((game: GameName, to: Play | ((was: Play) => Play)) =>
    setGames((was) => playing(was, game, typeof to === "function" ? to(was[game]) : to)), []);
  // Each game's handlers: its ··· row (play and pause), and its own pause, resume and land.
  const of = useCallback((game: GameName) => ({
    toggle: () => set(game, (was) => (was === "on" ? "paused" : "on")),
    pause: () => set(game, "paused"),
    resume: () => set(game, "on"),
    end: () => set(game, "off"),
  }), [set]);
  const barnstorm = useMemo(() => of("barnstorm"), [of]);
  const whiteout = useMemo(() => of("whiteout"), [of]);
  return { games, barnstorm, whiteout };
}
