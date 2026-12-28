// A scene's drift as it's drawn (Ground.tsx works out what's where): flat, in square pixels, as two
// SVG paths, the drift and its top edge in a colour of its own (styles/decorations.css), with the
// pack's flecks through it, its build and its forts standing in it; the activity that's on, over it;
// the crew at the build; and for some packs (the cap) a thin line of it along the top of the top bar.
// It keeps nothing of its own but where the top bar is and the activity that's just ended (which
// stays a moment, fading), and draws only what it's given.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx } from "../utils/format.ts";
import { CAP_PX, DRIFT_PX, capRows, cellsPath, columnsPath, skyline } from "../utils/snowdrift.ts";
import { SceneLook } from "./bits.tsx";
import type { Fort } from "./drift.ts";
import type { GroundJob } from "../stores/ground.store.ts";
import type { Activity, Doing, Pack, Stage } from "./scene.ts";

// Colours scattered through the drift (a pack's flecks: confetti), a pixel each, the same pattern over
// and over: a tile FLECK_TILE drift pixels square with FLECKS in it (or the pack's fleckCount), where a seeded roll puts them.
const FLECK_TILE = 12, FLECKS = 16;
function Flecks({ id, colours, count = FLECKS }: { id: string; colours: readonly string[]; count?: number }) {
  let seed = 7;
  const roll = (n: number) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n); };
  const size = FLECK_TILE * DRIFT_PX;
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width={size} height={size}>
      {Array.from({ length: count }, (_, i) => <rect key={i} x={roll(FLECK_TILE) * DRIFT_PX} y={roll(FLECK_TILE) * DRIFT_PX} width={DRIFT_PX} height={DRIFT_PX} fill={colours[i % colours.length]} />)}
    </pattern>
  );
}

// An activity that's ended (a run started, its time was up, it said it was done) stays this long,
// going out in steps (scenes.css: .scene-play.leaving), and then it's dropped.
export const LEAVE_MS = 300;
type Playing = { a: Activity; started: number };

// What one activity is handed, the same for as long as it's drawn: the drift's own (`act`) while
// it's on, and from the moment it's ended nothing at all. So one that's going out, or a timer of
// its that has still to fire, can't dig, pile, take the build down, or end the one that's started
// since. over: it's ended. said: when it said so itself (0: it didn't).
interface Hand { doing: Doing; over: boolean; said: number }
function handFor(act: Doing): Hand {
  const h: Hand = {
    over: false, said: 0,
    doing: {
      dig: (x, reach, keep) => { if (!h.over) act.dig(x, reach, keep); },
      pile: (x, reach, rows) => { if (!h.over) act.pile(x, reach, rows); },
      build: (rows) => { if (!h.over) act.build(rows); },
      done: () => { if (h.over) return; h.over = true; h.said = Date.now(); act.done(); },
    },
  };
  return h;
}
// An activity's layer: the stage it's drawn with, what it's handed, and the drift's columns when it started.
type Layer = { playing: Playing; stage: Stage; hand: Hand; columns: number };

export interface GroundViewProps {
  pack: Pack;
  still: boolean;                // less motion
  depth: number | null;          // how far into the season (the cap's depth)
  width: number;                 // the window's
  rows: number;                  // how deep the drift may get (on what's drawn, as data-rows)
  tall: number;                  // how tall what it's drawn in is
  under: readonly number[];      // what each column stands on (page px up from the bottom)
  drift: readonly number[];      // its depth in each column, kept under the caps
  built: number;                 // rows of the build standing
  at: { left: number; base: number } | null; // where the build stands, while it's up or going up
  foot: number;                  // the build's bottom edge, up from the window's bottom
  spot: number | null;           // the build's left column
  side: -1 | 1;                  // the build's side away from the window's middle
  crewGround: number;            // how high the drift is where the one handing up blocks stands
  forts: readonly Fort[];        // the forts standing
  stage: Stage;                  // the drift as the activity sees it
  doing: GroundJob | null;
  building: boolean;
  playing: Playing | null;
  act: Doing;                    // what the activity may do to the drift
}

export function GroundView({ pack, still, depth, width, rows, tall, under, drift, built: up, at, foot, spot, side, crewGround, forts, stage, doing, building, playing, act }: GroundViewProps) {
  const [bar, setBar] = useState<Element | null>(null);
  useEffect(() => { setBar(document.querySelector("header.pc-top")); }, []);
  const B = pack.build, F = pack.forts, ROWS = B?.shape.length ?? 0;
  const shown = B ? B.shape.slice(ROWS - up) : [];
  const capTall = capRows(depth) * CAP_PX;
  const cap = pack.cap ? skyline(Math.ceil(width / CAP_PX), capRows(depth), 300) : [];
  const w = drift.length * DRIFT_PX, cw = cap.length * CAP_PX;
  const Crew = B?.Crew;
  // The activity that was on at the last draw, with the stage it saw then. Once it's ended it's kept
  // LEAVE_MS more, the same layer with `leaving` on it: drawn with that last stage, so nothing in it
  // lays itself out again, and with what it's handed doing nothing any more. Not for less motion,
  // and not when the window's another width than when it started (it was laid out for the old one,
  // and may be off the edge of this). One that starts meanwhile is drawn beside it at once. Its
  // moment is counted from when it said it was done, where it did, so a page that draws late doesn't
  // keep it any longer.
  const last = useRef<Layer | null>(null);
  const [gone, setGone] = useState<(Layer & { until: number }) | null>(null);
  const was = last.current;
  if (was && was.playing !== playing) {
    was.hand.over = true;
    const now = Date.now(), until = Math.min(was.hand.said || now, now) + LEAVE_MS;
    setGone(still || was.columns !== stage.columns || until <= now ? null : { ...was, until });
  }
  const on: Layer | null = !playing ? null : was?.playing === playing ? { ...was, stage } : { playing, stage, hand: handFor(act), columns: stage.columns };
  last.current = on;
  useEffect(() => {
    if (!gone) return;
    const t = setTimeout(() => setGone((g) => (g === gone ? null : g)), Math.max(0, gone.until - Date.now()));
    return () => clearTimeout(t);
  }, [gone]);
  const layers = [on, gone && gone.playing.started !== playing?.started ? gone : null]; // (each keyed by when it started)
  return (
    <SceneLook.Provider value={pack.look}>
      <svg className="scene-ground" aria-hidden="true" focusable="false" width={w} height={tall} viewBox={`0 0 ${w} ${tall}`} data-scene={pack.id} data-rows={rows} data-doing={doing ?? undefined}>
        <path className="scene-body" d={columnsPath(drift, DRIFT_PX, tall, false, false, under)} />
        {pack.flecks && (
          <>
            <defs><Flecks id={`flecks-${pack.id}`} colours={pack.flecks} count={pack.fleckCount} /></defs>
            <path className="scene-flecks" fill={`url(#flecks-${pack.id})`} d={columnsPath(drift, DRIFT_PX, tall, false, false, under)} />
          </>
        )}
        <path className="scene-rim" d={columnsPath(drift, DRIFT_PX, tall, true, false, under)} />
        {B && at && up > 0 && (
          <g className={B.className} data-built={up}>
            {Object.entries(B.cells).map(([ch, cls]) => <path key={ch} className={cls} d={cellsPath(shown, ch, at.left, tall - foot, DRIFT_PX)} />)}
          </g>
        )}
        {F && forts.map((f) => {
          const left = f.column * DRIFT_PX, bottom = tall - (under[f.column] ?? 0) - (f.base - 1) * DRIFT_PX;
          return (
            <g key={f.column} className="scene-fort" data-faces={f.faces}>
              {Object.entries(F.cells).map(([ch, cls]) => <path key={ch} className={cls} d={cellsPath(F.shape, ch, left, bottom, DRIFT_PX, f.faces < 0)} />)}
            </g>
          );
        })}
      </svg>
      {layers.map((l) => l && (
        <div key={l.playing.started} className={cx("scene-play", l === gone && "leaving")} aria-hidden="true" data-scene={pack.id} data-activity={l.playing.a.name}>
          <l.playing.a.View stage={l.stage} doing={l.hand.doing} rand={Math.random} />
        </div>
      ))}
      {Crew && at && spot != null && (
        <Crew left={at.left} bottom={foot} built={up} rows={ROWS} building={building} still={still} peek={!playing}
          side={side} ground={crewGround} surface={stage.surface} />
      )}
      {bar && pack.cap && createPortal(
        <svg className="scene-cap" aria-hidden="true" focusable="false" width={cw} height={capTall} viewBox={`0 0 ${cw} ${capTall}`} data-scene={pack.id}>
          <path className="scene-body" d={columnsPath(cap, CAP_PX, 0, false, true)} />
          <path className="scene-rim" d={columnsPath(cap, CAP_PX, 0, true, true)} />
        </svg>,
        bar,
      )}
    </SceneLook.Provider>
  );
}
