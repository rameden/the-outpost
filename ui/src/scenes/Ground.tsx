// A decoration's drift along the bottom of the window (scene.ts says what's in one; its pack, what
// it's made of: Winter's is snow). The drift's shape is utils/snowdrift.ts, how it changes drift.ts.
// This wires three pieces together: useRoom.ts, the room it has (the window's columns, what it stays
// out from under and settles on); useDrift.ts, the drift itself as it changes, is kept, and is
// cleared; and GroundView.tsx, which draws it (flat, in square pixels, and for some packs, the cap,
// a thin line of it along the top of the top bar too). Here is where they meet: where the build and
// the forts stand in this room, and the drift as the activities see it (the Stage).
//
// The drift builds up while you watch, a pixel at a time, into mounds: slowly while the camp is idle,
// faster while the crew are at work. Once it's deep the pack's forts stand in it; and when the camp's
// been quiet a while its visitors put up their build (Winter's elves, an igloo camp), then get up to
// one thing after another in it (the pack's activities: for Winter snowball fights, sledding... and in
// time a housewarming that brings the igloo down, so they can build it again). Only the visitors clear it:
// they come out when it's nearly full and the camp's still quiet, and when the top bar's first button
// calls them (GroundControls.tsx); the second there makes it go of itself (Winter's melts). How deep
// it may get grows over the season, and it's kept between reloads.
//
// Only for looks: it takes no clicks, screen readers skip it, and it sits under every menu and
// dialog and under the visitors, who stand in it. Over the Composer's box it comes no higher than
// the box's bottom edge, so it never covers the Composer's buttons. A rail along the bottom (the
// terminal's, folded away) is a ledge it settles on, so the rail stays clear to read and click.
// For anyone who has asked for less motion it gathers in a lump every half minute, goes at once
// when it's cleared, and the visitors get up to nothing.

import { useEffect, useRef } from "react";
import { driftTop, ground } from "../stores/ground.store.ts";
import { DRIFT_PX } from "../utils/snowdrift.ts";
import type { Fort } from "./drift.ts";
import { GroundView } from "./GroundView.tsx";
import { PX, type BuildAt, type FortAt, type Pack, type Stage } from "./scene.ts";
import { useDepth, useRoom } from "./useRoom.ts";
import { useDrift } from "./useDrift.ts";
// What every scene's activities are drawn with (bits.tsx), loaded with the scene; each pack brings its own.
import "../styles/scenes.css";

// pack: what the drift is and who works in it. busy: the crew at work now. visitors: the
// decoration's visitors are on, so they can come to clear it and play in it. still: the page has
// been asked for less motion.
type GroundProps = { pack: Pack; busy?: number; visitors?: boolean; still?: boolean };
// A scene for one pack: another pack is another scene, drawn afresh (useDrift reads its pack once,
// when it's first drawn: what's kept, its build, its activities).
export const Ground = (props: GroundProps) => <PackGround key={props.pack.id} {...props} />;
function PackGround({ pack, busy = 0, visitors = false, still = false }: GroundProps) {
  const depth = useDepth(pack.depth);
  const { width, columns, rows, under, tall, caps, clear } = useRoom(depth);
  const B = pack.build, F = pack.forts, ROWS = B?.shape.length ?? 0;

  // The build goes where nothing's over it, off the forts' ground.
  const spots = F ? F.spots(caps) : [];
  const spot = B ? B.spot(clear, spots.flatMap((f) => (f && F ? [{ from: f.column, to: f.column + F.columns }] : []))) : null;
  const built = useRef<{ build: number; forts: Fort[] }>({ build: 0, forts: [] });
  const spared = (c: number) => (built.current.build > 0 && B != null && spot != null && c >= spot && c < spot + B.columns) || (F != null && built.current.forts.some((f) => c >= f.column && c < f.column + F.columns));
  const staged = useRef<Stage | null>(null);
  const { heights, loose, built: up, doing, building, playing, age, act } = useDrift({ pack, columns, ceiling: rows, caps, busy, visitors, still, spot, spared, staged });
  const drift = heights.map((h, i) => Math.min(h, caps[i] ?? 0));
  // (They stand through the top bar's two jobs as well, till the drift under each one goes, as at any other time.)
  const standing = F ? F.standing(drift, spots) : [];
  built.current = { build: up, forts: standing };
  const any = up > 0 || drift.some((h) => h > 0);
  // Where the build stands: on the least of the drift under it.
  const at = B && spot != null && (up > 0 || building) ? { left: spot * DRIFT_PX, base: B.base(drift, spot) } : null;
  const foot = at && spot != null ? (under[spot] ?? 0) + (at.base - 1) * DRIFT_PX : 0;
  // The one tossing up blocks stands on the side away from the window's middle (and the Composer).
  const outward: -1 | 1 = B && spot != null && spot + B.columns / 2 > columns / 2 ? 1 : -1;
  const stand = !B || spot == null ? 0 : Math.min(columns - 1, Math.max(0, outward < 0 ? spot - 5 : spot + B.columns + 4));
  // The drift as the visitors' activities see it (scene.ts).
  const surface = (x: number) => { const c = Math.min(columns - 1, Math.max(0, Math.floor(x / DRIFT_PX))); return (under[c] ?? 0) + (drift[c] ?? 0) * DRIFT_PX; };
  const buildAt: BuildAt | null = B && at && up > 0 ? {
    left: at.left, right: at.left + B.columns * PX, foot, top: foot + up * PX, built: up, rows: ROWS, done: up >= ROWS, age, side: outward,
    windows: B.windows.filter((o) => o.row + B.windowTall <= up).map((o) => ({ x: at.left + o.column * PX, y: foot + o.row * PX, w: o.wide * PX, h: B.windowTall * PX })),
    roof: (x) => { const c = Math.floor((x - at.left) / PX); return c >= 0 && c < B.columns ? foot + B.roofRow(up, c) * PX : surface(x); },
    flag: up >= ROWS ? { x: at.left + B.flagColumn * PX, y: foot + B.roofRow(ROWS, B.flagColumn) * PX } : null,
  } : null;
  const fortTall = (F?.shape.length ?? 0) * DRIFT_PX;
  const fortsAt: FortAt[] = F ? standing.map((f) => {
    const left = f.column * DRIFT_PX;
    return { left, right: left + F.columns * DRIFT_PX, faces: f.faces, top: (under[f.column] ?? 0) + (f.base - 1) * DRIFT_PX + fortTall };
  }) : [];
  const stage: Stage = { width, columns, drift, caps, clear, surface, build: buildAt, forts: fortsAt, rand: Math.random };
  staged.current = stage;

  // The top bar's two buttons see what there is.
  // (For a pack that gathers, the first only while there's some lying loose: the piles are the second's.)
  const rakeable = pack.gathers ? loose : undefined;
  useEffect(() => { ground.set({ words: pack.words, any, loose: rakeable, doing }); }, [pack, any, rakeable, doing]);
  // What stands on the drift from outside the scene (Halloween's pumpkins) sees its top as it's drawn.
  useEffect(() => { driftTop.set(surface); });
  useEffect(() => () => { ground.reset(); driftTop.set(null); }, []);

  return (
    <GroundView pack={pack} still={still} depth={depth} width={width} rows={rows} tall={tall} under={under} drift={drift}
      built={up} at={at} foot={foot} spot={spot} side={outward} crewGround={(under[stand] ?? 0) + (drift[stand] ?? 0) * DRIFT_PX}
      forts={standing} stage={stage} doing={doing} building={building} playing={playing} act={act} />
  );
}
