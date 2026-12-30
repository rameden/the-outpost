// The card's small map: one stop's stars and lines, as layout.ts places them, drawn in the theme's
// own colours. A filled star is a piece that's new, changed or removed; three small ones are a fold
// (a stop's tests, or its types with their imports and comments); a hollow one is unchanged code
// that uses what changed; a ring with a dot is a hub several changed pieces share. A line is a use.
// Nothing moves, and nothing here is pressed: what a star is, is in its title and in the list under the map.

import { smallMap, starTitle, type Placed, type Sky } from "./layout.ts";

const FOLD_AT: readonly (readonly [number, number])[] = [[-5, 3], [5, 3], [0, -5]];
export const SAYS: Record<string, string> = { new: "New", changed: "Changed", removed: "Removed", fold: "Folded: tests, or types and imports", caller: "Uses it, unchanged", hub: "Shared, unchanged" };

export function Mark({ s, x, y, r }: { s: Pick<Placed, "mark" | "fold">; x: number; y: number; r: number }) {
  if (s.fold) return <>{FOLD_AT.map(([ox, oy]) => <circle key={`${ox},${oy}`} className={`walk-star walk-star--${s.mark}`} cx={x + ox * (r / 9)} cy={y + oy * (r / 9)} r={3.6 * (r / 9)} />)}</>;
  if (s.mark === "hub") return <><circle className="walk-hub" cx={x} cy={y} r={r} /><circle className="walk-hub-dot" cx={x} cy={y} r={Math.min(2, r / 3)} /></>;
  if (s.mark === "caller" || s.mark === "more") return <circle className="walk-caller" cx={x} cy={y} r={r} />;
  return <circle className={`walk-star walk-star--${s.mark}`} cx={x} cy={y} r={r} />;
}

// The marks this map uses, said once under it.
function Legend({ stars }: { stars: readonly Placed[] }) {
  const kinds = ["new", "changed", "removed", "fold", "hub", "caller"].filter((k) => stars.some((s) => (k === "fold" ? !!s.fold : !s.fold && (s.mark === k || (k === "caller" && s.mark === "more")))));
  return (
    <ul className="walk-legend" aria-label="What the marks mean">
      {kinds.map((k) => (
        <li key={k}>
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true">
            <Mark s={k === "fold" ? { mark: "changed", fold: "tests" } : { mark: k as Placed["mark"] }} x={10} y={10} r={k === "fold" ? 9 : 6} />
          </svg>
          {SAYS[k]}
        </li>
      ))}
    </ul>
  );
}

export function SmallMap({ sky, stop = 0 }: { sky: Sky; stop?: number }) {
  const map = smallMap(sky, stop);
  if (!map.stars.length) return null;
  const pieces = map.stars.filter((s) => s.mark !== "hub" && s.mark !== "caller" && s.mark !== "more").reduce((n, s) => n + s.count, 0);
  return (
    <figure className="walk-map">
      <svg viewBox={`0 0 ${map.width} ${map.height}`} role="img" aria-label={`A map of the change: ${pieces} changed ${pieces === 1 ? "piece" : "pieces"} and ${map.lines.length} ${map.lines.length === 1 ? "line" : "lines"} between what uses what`}>
        {map.lines.map((l) => <path key={`${l.from}>${l.to}`} className={l.soft ? "walk-line walk-line--soft" : "walk-line"} d={l.d} />)}
        {map.stars.map((s) => (
          <g key={s.id} className={s.mark === "hub" || s.mark === "caller" || s.mark === "more" ? "walk-at walk-at--still" : "walk-at"}>
            <title>{starTitle(s)}</title>
            <Mark s={s} x={s.x} y={s.y} r={s.r} />
            <text x={s.x} y={s.y + s.r + 14} textAnchor="middle">{s.label}</text>
          </g>
        ))}
      </svg>
      <Legend stars={map.stars} />
    </figure>
  );
}
