// The crew's seasonal costumes (utils/costumes.ts says who wears what), drawn over their icon.
// Drawn in a space where the icon is a circle of radius 10 round 0,0, so the same drawing sits
// on an Orbit planet (scaled to it) and on a Crew panel avatar (as its own little svg). Nothing
// reaches below y = 2 except the mask, which sits over the eyes, and nothing rises above y = -17,
// so it stays clear of the name and the status dot.

import type { ReactNode } from "react";
import { costumeFor, type Costume } from "../utils/costumes.ts";
import { useSeason } from "../stores/themes.store.ts";

const WHITE = "#f7f4ee", GOLD = "#f2c94c", EDGE = "rgba(20, 16, 30, .45)", WITCH = "#5a417e", GLINT = "rgba(255, 255, 255, .4)";

function art({ kind, colour }: Costume): ReactNode {
  switch (kind) {
    case "santa": return <>
      <path d="M-8.6 -8.6 C-7.6 -14.2 -2.6 -17 3.2 -16.4 C7 -16 9.6 -13.4 11 -10.4 L8.8 -8.6 Z" fill={colour} />
      <rect x="-9.8" y="-10.4" width="19.6" height="3.6" rx="1.8" fill={WHITE} />
      <circle cx="11.2" cy="-10.2" r="2.2" fill={WHITE} />
    </>;
    case "witch": return <>
      <path d="M-6 -9.2 L-1.2 -15.4 Q0.6 -17.6 3.8 -16.2 Q2.4 -15.6 2.6 -14 L5.8 -9.2 Z" fill={WITCH} stroke={GLINT} />
      <rect x="-5.6" y="-11.2" width="11.2" height="1.8" fill={colour} />
      <ellipse cx="0" cy="-8.8" rx="12" ry="2.2" fill={WITCH} stroke={GLINT} />
    </>;
    case "mask": return <path fillRule="evenodd" fill={colour}
      d="M-9.4 -4.2 Q-5 -7.4 0 -4.6 Q5 -7.4 9.4 -4.2 Q9.6 1.4 4.2 1.2 Q1.2 1 0 -1 Q-1.2 1 -4.2 1.2 Q-9.6 1.4 -9.4 -4.2 Z
         M-6.4 -2.2 a2.2 1.5 0 1 0 4.4 0 a2.2 1.5 0 1 0 -4.4 0 Z M2 -2.2 a2.2 1.5 0 1 0 4.4 0 a2.2 1.5 0 1 0 -4.4 0 Z" />;
    case "horns": return <>
      <path d="M-7.2 -6.4 Q-11 -11.4 -7.6 -15.6 Q-7 -11.6 -3.4 -8.8 Z" fill={colour} />
      <path d="M7.2 -6.4 Q11 -11.4 7.6 -15.6 Q7 -11.6 3.4 -8.8 Z" fill={colour} />
    </>;
    case "party": return <g transform="rotate(14 0 -9)">
      <path d="M-5.4 -8.4 L0 -16.2 L5.4 -8.4 Z" fill={colour} />
      <path d="M-3.6 -11 L1.4 -14.2 M-4.6 -9.6 L3.6 -11.6" stroke={WHITE} strokeWidth="1.1" fill="none" />
      <circle cx="0" cy="-16" r="1.7" fill={GOLD} />
      <path d="M-6.2 -8.4 Q-3 -7 0 -8.4 Q3 -9.8 6.2 -8.4" stroke={GOLD} strokeWidth="1.2" fill="none" />
    </g>;
    case "flowers": {
      // A vine round the top of the head, and five flowers along it in turn of colour.
      const at: [number, number][] = [[-8.4, -5.6], [-4.8, -9], [0, -10.4], [4.8, -9], [8.4, -5.6]];
      const tints = [colour, WHITE, colour, GOLD, colour];
      return <>
        <path d="M-9.6 -4.4 Q-6 -10.8 0 -10.6 Q6 -10.8 9.6 -4.4" stroke="#4f9a3c" strokeWidth="1.4" fill="none" />
        {at.map(([x, y], i) => <g key={i} transform={`translate(${x} ${y})`}>
          {[0, 72, 144, 216, 288].map((t) => <circle key={t} cx="0" cy="-1.3" r="1.15" fill={tints[i]} transform={`rotate(${t})`} />)}
          <circle r="0.8" fill={i % 2 ? colour : GOLD} />
        </g>)}
      </>;
    }
    case "beanie": return <>
      <path d="M-9 -6.4 C-9 -15 9 -15 9 -6.4 Z" fill={colour} />
      <path d="M-4 -13 L-4.6 -7 M0 -13.6 V-7 M4 -13 L4.6 -7" stroke={EDGE} strokeWidth=".6" fill="none" />
      <rect x="-9.8" y="-8.4" width="19.6" height="3" rx="1.5" fill={colour} />
      <path d="M-7 -8.2 V-5.6 M-3.5 -8.2 V-5.6 M0 -8.2 V-5.6 M3.5 -8.2 V-5.6 M7 -8.2 V-5.6" stroke={EDGE} strokeWidth=".6" />
      <circle cx="0" cy="-14.4" r="2.4" fill={WHITE} />
    </>;
    case "headset": return <g shapeRendering="crispEdges">
      <path d="M-10 -1 V-6 H-8 V-9 H-5 V-11 H5 V-9 H8 V-6 H10 V-1" stroke="#8b88a3" strokeWidth="1.6" fill="none" />
      <rect x="-12.4" y="-4" width="4" height="6" fill={colour} />
      <rect x="8.4" y="-4" width="4" height="6" fill={colour} />
      <path d="M-10.4 2 V5 H-4" stroke="#8b88a3" strokeWidth="1.2" fill="none" />
      <rect x="-4.6" y="4" width="2.2" height="2" fill={colour} />
    </g>;
  }
}

// The costume as part of a bigger drawing (an Orbit planet), drawn at a radius of 10.
export function CostumeArt({ costume }: { costume: Costume }) {
  return <g className={`costume-art costume-${costume.kind}`} stroke={EDGE} strokeWidth=".5" strokeLinejoin="round">{art(costume)}</g>;
}

// The costume over a round avatar, sized to it: put inside the avatar, which is already hidden
// from screen readers. Nothing with no decoration on.
export function AvatarCostume({ name }: { name: string }) {
  const costume = costumeFor(useSeason(), name);
  if (!costume) return null;
  return <svg className="costume" viewBox="-12 -22 24 34" aria-hidden="true" focusable="false"><CostumeArt costume={costume} /></svg>;
}
