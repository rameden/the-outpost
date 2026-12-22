// What the page shows when this browser holds no key for the camp (it's new here, its storage was
// cleared, or the camp was started with a new key). Nothing of the camp is on this page.
//
// It stands on Orbit's night sky, and the drawing is Orbit's with nobody in it: the sun with its two
// dials turning, the contour lines drifting round it with no planets on them, the bearings and the
// rim behind, and now and then a ring the sun sends out, which lights each line as it passes. Who
// the crew are is the camp's to say, and this browser can't ask it yet. What to do sits beside it in
// a panel, as Orbit's panel sits beside the system; on a narrow screen, under it.
//
// The drawing is still: everything that moves in it is the stylesheet's (styles/sign-in.css), and it
// rests for anyone who has asked their system for less motion.

import type { CSSProperties } from "react";
import { contour } from "./OutpostSystem.tsx";
import { DRIFT, SPOKES, STARS, SUN_R, linesFor, orbitOf, reachOf } from "../orbit/scene.ts";
import { outpostName } from "../config/outpost.ts";
import { Kbd } from "../parts/parts.tsx";
import { w } from "../utils/words.ts";
import { LINK_REFUSED, linkRefused } from "../services/api.service.ts";

const LINES = linesFor(0);
const REACH = reachOf(LINES);
const VIEW = REACH + 14; // past the rim's long ticks
// Each line, and a fainter one beyond, as Orbit draws them.
const RADII = Array.from({ length: LINES + 1 }, (_, i) => (i < LINES ? orbitOf(i) : orbitOf(LINES - 1) + 30));
const CONTOURS = RADII.map((r, i) => contour(r, i));
const GRID = SPOKES.map((a) => `M${((SUN_R + 26) * Math.cos(a)).toFixed(1)} ${((SUN_R + 26) * Math.sin(a)).toFixed(1)}L${(REACH * Math.cos(a)).toFixed(1)} ${(REACH * Math.sin(a)).toFixed(1)}`).join("");
// The rim's ticks: a short one every five degrees, a long one every thirty.
const ticks = (every: number, long: number) => { const gap = (2 * Math.PI * (REACH + 6)) / (360 / every); return `${long} ${(gap - long).toFixed(3)}`; };
// The sun's ring goes from the sun to the rim in RING_S, once every PING_S (the stylesheet's
// .sign-in-ping is as long); a line lights as the ring reaches it.
export const PING_S = 9, RING_S = 3.2;
export const reachedAt = (r: number) => ((r - SUN_R) / (REACH - SUN_R)) * RING_S;

export function SignIn() {
  const name = outpostName();
  return (
    <main className="sign-in con-night" role="main">
      <div className="sign-in-sky" aria-hidden="true">
        {STARS.map((_, j) => <div key={j} className={`orb-stars s${j + 1}`} />)}
        <i className="sign-in-frame" /><i className="sign-in-frame" /><i className="sign-in-frame" /><i className="sign-in-frame" />
      </div>
      <h1 className="sign-in-title" aria-label={`Outpost ${name}`}><span className="outpost-title">Outpost</span><span className="outpost-sub">{name}</span></h1>
      <svg className="sign-in-system" viewBox={`${-VIEW} ${-VIEW} ${2 * VIEW} ${2 * VIEW}`} aria-hidden="true">
        <path className="sign-in-grid" d={GRID} />
        <circle className="sign-in-rim" r={REACH} />
        <circle className="sign-in-ticks" r={REACH + 6} strokeDasharray={ticks(5, 0.7)} />
        <circle className="sign-in-ticks long" r={REACH + 6} strokeDasharray={ticks(30, 1.4)} />
        {CONTOURS.map((d, i) => {
          const lap = DRIFT[i % DRIFT.length];
          return (
            <g key={i} className={lap < 0 ? "sign-in-drift back" : "sign-in-drift"} style={{ "--lap": `${Math.abs(lap)}s` } as CSSProperties}>
              <path className={i < LINES ? "con-line" : "con-line sign-in-far"} d={d} />
              <path className="sign-in-lit" d={d} style={{ "--at": `${reachedAt(RADII[i]).toFixed(2)}s` } as CSSProperties} />
            </g>
          );
        })}
        <circle className="sign-in-ping" r={SUN_R} style={{ "--to": (REACH / SUN_R).toFixed(2) } as CSSProperties} />
        <g className="orb-sun">
          <radialGradient id="sign-in-corona"><stop offset="0" className="orb-g0" /><stop offset=".3" className="orb-g1" /><stop offset="1" className="orb-g2" /></radialGradient>
          <circle r={SUN_R * 4.8} fill="url(#sign-in-corona)" opacity=".72" />
          <g className="orb-sun-dial sign-in-dial"><circle r={SUN_R + 9} /></g>
          <g className="orb-sun-dial inner sign-in-dial back"><circle r={SUN_R + 4.5} /></g>
          <circle className="orb-sun-core" r={SUN_R} />
        </g>
      </svg>
      <div className="sign-in-panel">
        <p className="sign-in-head"><b>This browser isn't signed in to the {w("camp")}.</b></p>
        <div className="sign-in-body">
          {linkRefused() && <p role="status">{LINK_REFUSED}</p>}
          <p>You need a sign-in link. Each one works once.</p>
          <ul className="sign-in-ways">
            <li><b>On the {w("camp")}'s own machine:</b> open the link it printed in its terminal when it started. Used already? Press <Kbd>Enter</Kbd> in that terminal for a new one.</li>
            <li><b>From a phone or another computer:</b> in a browser that's already signed in, open Settings, Devices &amp; uploads and press <b>Make a sign-in link</b>. In LAN mode, run <code>npm run outpost -- link</code> on the {w("camp")}'s machine instead. These links last ten minutes.</li>
          </ul>
        </div>
        <p className="sign-in-foot">After you've signed in, this address opens by itself in this browser.</p>
      </div>
    </main>
  );
}
