// A small picture of each thing a decoration can hang under the top bar (utils/garlands.ts), for
// the choices on its card in Settings → Appearance. Flat, in the strips' own colours, 16 units square.
import type { ReactNode } from "react";
import type { GarlandId } from "../utils/garlands.ts";

const PICTURES: Record<GarlandId, ReactNode> = {
  lights: <><path d="M1 3h14" stroke="#9a9a9a" /><rect x="6.5" y="3" width="3" height="2.5" fill="#9a9a9a" /><ellipse cx="8" cy="10" rx="3.2" ry="4.3" fill="#f2a900" /></>,
  marquee: <><rect x="0.5" y="4.5" width="15" height="7" rx="1" fill="#140a2e" /><rect x="2" y="6.5" width="3" height="3" fill="#ff3fb4" /><rect x="6.5" y="6.5" width="3" height="3" fill="#3ff0ff" /><rect x="11" y="6.5" width="3" height="3" fill="#a6ff3f" /></>,
  garland: <><path d="M1 3h14" stroke="#1f7a3a" strokeWidth="1.4" /><path d="M8 5Q4 2 0.5 6Q4 9 8 5Z" fill="#1f7a3a" /><path d="M8 5Q12 2 15.5 6Q12 9 8 5Z" fill="#2b8f47" /><circle cx="6.6" cy="7.4" r="2" fill="#d6202f" /><circle cx="9.6" cy="7.8" r="2" fill="#e3192b" /><circle cx="8" cy="5.4" r="1.8" fill="#c41a28" /></>,
  bunting: <><path d="M0 2h16" stroke="#9a9a9a" /><path d="M1 2h6l-3 9z" fill="#f4a6c4" /><path d="M9 2h6l-3 9z" fill="#f7d64a" /></>,
  daisies: <><circle cx="8" cy="8" r="6" fill="#fff" stroke="#bdb6a2" /><circle cx="8" cy="8" r="2.4" fill="#f2c230" /></>,
  blossoms: <><path d="M8 0v5" stroke="#8fae7e" /><circle cx="8" cy="9.5" r="5" fill="#f4a6c4" /><circle cx="8" cy="9.5" r="1.7" fill="#fff3a0" /></>,
  leaves: <path d="M8 1C2 6 3 12 8 15C13 12 14 6 8 1Z" fill="#e07a26" />,
  acorns: <><path d="M8 0v3" stroke="#6b4423" strokeWidth="1.2" /><ellipse cx="8" cy="10" rx="4" ry="5" fill="#c08f52" /><path d="M2.5 7a5.5 4 0 0 1 11 0z" fill="#6b4423" /></>,
  lanterns: <><rect x="6" y="0.5" width="4" height="2" fill="#6b3816" /><rect x="3" y="2.5" width="10" height="11" rx="4" fill="#e07a26" /><path d="M6.5 3v10M9.5 3v10" stroke="rgb(0 0 0 / .2)" /><rect x="6" y="13.5" width="4" height="2" fill="#6b3816" /></>,
  pumpkins: <><rect x="7.2" y="1" width="1.6" height="3" fill="#3d7a2a" /><ellipse cx="8" cy="9.5" rx="6.5" ry="5.5" fill="#f08a1c" /><path d="M4 7.5l1.6 2H2.4zM12 7.5l1.6 2h-3.2zM5.5 11.5h5L8 13z" fill="#3a1a05" /></>,
  webs: <path d="M8 1L1 8M8 1L3 13M8 1v14M8 1l5 12M8 1l7 7M3.5 5.5Q8 9 12.5 5.5M2 10Q8 15 14 10" fill="none" stroke="#9c7cc4" strokeWidth=".9" />,
  bats: <path d="M8 6c-1.6-3-4.5-4.5-8-3 2.5 1.2 2.5 3 1.2 4.5 1.5-1 4-.3 5.3 1.5 1-1 1.3-2 1.5-2s.5 1 1.5 2c1.3-1.8 3.8-2.5 5.3-1.5-1.3-1.5-1.3-3.3 1.2-4.5-3.5-1.5-6.4 0-8 3z" fill="#9c6fd0" />,
  icicles: <><path d="M0 1.5h16" stroke="#8cc8e4" /><path d="M1 1.5h4L3 11zM6 1.5h4L8 15zM11 1.5h4L13 9z" fill="#e3f5fd" stroke="#8cc8e4" strokeWidth=".8" strokeLinejoin="round" /></>,
  tinsel: <><path d="M0 2h16" stroke="#e8b923" strokeWidth="1.6" /><path d="M0 2l2.5 9L5 2l3 11 3-11 2.5 9L16 2" fill="none" stroke="#e8b923" strokeWidth="1.1" strokeLinejoin="round" /></>,
  stars: <polygon points="8,0.5 10.2,5.6 15.6,5.9 11.4,9.4 12.8,14.8 8,11.8 3.2,14.8 4.6,9.4 0.4,5.9 5.8,5.6" fill="#e8b923" />,
  disco: <><path d="M8 0v3" stroke="#8a8fa0" /><circle cx="8" cy="9.5" r="5.8" fill="#b8bcc8" /><path d="M2.5 7.5h11M2.5 11.5h11M6 4v11M10 4v11" stroke="#8a8fa0" strokeWidth=".7" /><circle cx="5.6" cy="7" r="1.1" fill="#fff" /></>,
  invaders: <path d="M2 0h1v1H2zM5 0h1v1H5zM1 1h6v1H1zM0 2h2v1H0zM3 2h2v1H3zM6 2h2v1H6zM0 3h8v1H0zM1 4h1v1H1zM3 4h2v1H3zM6 4h1v1H6zM0 5h1v1H0zM7 5h1v1H7z" fill="#ff3fb4" transform="translate(0 3.5) scale(2)" shapeRendering="crispEdges" />,
  hearts: <path d="M1 0h2v1H1zM4 0h2v1H4zM0 1h7v2H0zM1 3h5v1H1zM2 4h3v1H2zM3 5h1v1H3z" fill="#ff3fb4" transform="translate(1 2) scale(2)" shapeRendering="crispEdges" />,
};

export function GarlandIcon({ id }: { id: GarlandId }) {
  return <svg className="garland-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">{PICTURES[id]}</svg>;
}
