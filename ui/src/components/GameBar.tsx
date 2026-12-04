// A game's bar: one slim strip along the bottom of the window with everything that isn't the
// game itself. The game's name, which of its games you're playing (and a switch to the others),
// the numbers, what's going on right now, the keys, and Reset and Land. Every game draws the
// same bar, with its own name, games, numbers and keys in it (Barnstorm's are in egg/).
//
// It's the only part of a game's overlay that takes the mouse: the sky above the page lets
// every click through.
//
// Paused, the bar goes too (the page is yours again, all of it), and a small pill in the
// corner is all that's left: what was paused, and the way back into it.
//
// Its styles are styles/games.css.

import type { ReactNode } from "react";
import { cx } from "../utils/format.ts";

// One of a game's games, as the switcher shows it: says is its tooltip.
export type GameChoice<Id extends string> = { id: Id; name: string; says: string };
export type Stat = { label: string; value: ReactNode; title?: string };
export type KeyHint = [keys: string, does: string];
// What a colour on the game's canvas means, shown before the keys: a little square of it drawn the
// way the game draws it (as a box's border, or as a line under it), and what it says.
export type Legend = { color: string; drawn: "box" | "line"; says: string; title?: string };

export function GameBar<Id extends string>({ title, games, game, onGame, controls, stats, status, keys, legend, resetTitle, onReset, onPause, onClose }: {
  title: string; // the game's name, in the bar and its label ("Barnstorm")
  games: GameChoice<Id>[]; game: Id; onGame: (id: Id) => void;
  controls?: ReactNode; // the game's own settings, after the game switcher (the Sortie's level)
  stats: Stat[];
  status?: { text: string; loud?: boolean } | null; // what's going on right now (a power-up running, the page flattened)
  keys: KeyHint[];
  legend?: Legend[]; // what its colours mean (Avalanche's marks)
  resetTitle: string; onReset: () => void; onPause: () => void; onClose: () => void;
}) {
  return (
    <section className="game-bar" aria-label={title}>
      <h2>{title}</h2>
      <div className="game-modes" role="group" aria-label="Which game">
        {games.map((g) => (
          <button key={g.id} type="button" className={cx(game === g.id && "on")} aria-pressed={game === g.id} title={g.says} onClick={() => onGame(g.id)}>{g.name}</button>
        ))}
      </div>
      {controls}
      <dl>
        {stats.map((s) => <div key={s.label} title={s.title}><dt>{s.label}</dt><dd>{s.value}</dd></div>)}
      </dl>
      {status && <p className={cx("game-status", status.loud && "loud")} role="status">{status.text}</p>}
      <p className="game-keys">
        {legend?.map((l) => <span key={l.says} className="game-legend" title={l.title}><i className={l.drawn} style={{ borderColor: l.color }} aria-hidden="true" />{l.says}</span>)}
        {keys.map(([k, does]) => <span key={k}><kbd>{k}</kbd> {does}</span>)}
      </p>
      <div className="game-actions">
        <button type="button" title="Stop here and give the page back, to carry on later from where you were (P)" onClick={onPause}>Pause</button>
        <button type="button" title={resetTitle} onClick={onReset}>Reset</button>
        <button type="button" title="Stop, and put the page back as it was (Esc)" onClick={onClose}>Land</button>
      </div>
    </section>
  );
}

// What's left while the game is paused: a pill in the corner, out of the way of the page.
// says: where the game had got to ("Stage 2 · 012340").
export function PausedPill({ title, says, onResume, onClose }: { title: string; says: string; onResume: () => void; onClose: () => void }) {
  return (
    <section className="game-paused" aria-label={`${title}, paused`}>
      <h2>{title}</h2>
      <p role="status">Paused · {says}</p>
      <div className="game-actions">
        <button type="button" title="Carry on from where you were" onClick={onResume}>Resume</button>
        <button type="button" title="Stop for good, and forget this game" onClick={onClose}>Land</button>
      </div>
    </section>
  );
}
