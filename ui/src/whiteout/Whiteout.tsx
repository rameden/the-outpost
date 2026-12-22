// Whiteout: Outpost's skiing game, a game of its own beside Barnstorm (started from its row in the
// top bar's ··· menu). A white haze comes down over the page and you ski down the window, dodging
// what's in the way. It has one game for now, Descent (Descent.tsx; its rules are slope.ts), down an
// endless slope of its own; its bar keeps a list of games (games.ts) so another can join it.
//
// This is the shell round whichever game is on: the haze, the pause, and the two keys every game
// shares (P pauses, Esc lands). The haze is white with the page showing faintly through it (as
// thick as games.ts's HAZE says), the same in light and dark mode, and while a game runs it takes
// every click, so the page can't be used by accident under the snow. Paused, the haze and the
// slope go, the bar gives way to a pill in the corner (components/GameBar.tsx), and the page is
// yours again, keys and all.
//
// The app keeps the pause (App.tsx: the ··· menu's row is play and pause, and only one game is on
// the page at a time); shown without that, it keeps its own.

import { useEffect, useRef, useState } from "react";
import { cx } from "../utils/format.ts";
import { useCovers } from "../hooks/useModal.ts";
import { Descent } from "./Descent.tsx";
import { HAZE, type GameProps, type WhiteoutGame } from "./games.ts";
// What only the game draws, out of the page's first stylesheet (styles/index.css says why).
import "../styles/whiteout.css";

export function Whiteout({ onClose, paused, onPause, onResume }: { onClose: () => void; paused?: boolean; onPause?: () => void; onResume?: () => void }) {
  const [game, setGame] = useState<WhiteoutGame>("descent");
  const [own, setOwn] = useState(false);
  const props: GameProps = { paused: paused ?? own, onPause: onPause ?? (() => setOwn(true)), onResume: onResume ?? (() => setOwn(false)), onClose, onGame: setGame };
  const now = useRef(props);
  now.current = props;
  useCovers(!props.paused); // what's under the haze isn't in front of you

  // P and Esc, while a game is running (paused, they're the page's).
  useEffect(() => {
    const onDown = (ev: KeyboardEvent) => {
      const { paused, onPause, onClose } = now.current;
      if (paused || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      if (k !== "Escape" && k !== "p") return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (k === "Escape") onClose(); else onPause();
    };
    addEventListener("keydown", onDown, true);
    return () => removeEventListener("keydown", onDown, true);
  }, []);

  return (
    <div className={cx("whiteout", props.paused && "paused")}>
      <div className="whiteout-haze" style={{ opacity: HAZE[game] }} aria-hidden="true" />
      <Descent {...props} />
    </div>
  );
}
