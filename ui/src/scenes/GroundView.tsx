// A scene's drift as it's drawn (Ground.tsx works out what's where): flat, in square pixels, as two
// SVG paths, the drift and its top edge in a colour of its own (styles/decorations.css), with the
// pack's flecks through it, its build and its forts standing in it; the activity that's on, over it;
// the crew at the build; and for some packs (the cap) a thin line of it along the top of the top bar.
// It keeps nothing of its own but where the top bar is, and draws only what it's given.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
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
  playing: { a: Activity; started: number } | null;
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
      {playing && (
        <div key={playing.started} className="scene-play" aria-hidden="true" data-scene={pack.id} data-activity={playing.a.name}>
          <playing.a.View stage={stage} doing={act} rand={Math.random} />
        </div>
      )}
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
