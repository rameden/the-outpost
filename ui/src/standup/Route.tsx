// The trail of stops across the top of the Standup view: one stop per person in saved order,
// then the parking lot at the end. Solid accent line up to who is on screen, dotted after.

import { Icon } from "../components/bits.tsx";
import type { StandupPerson, StandupTicket } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { colorSlot, personSummary, shortName, summaryLine } from "./standup.ts";

const VIEW_W = 1000;
const VIEW_H = 126;

const waveY = (x: number) => 54 + 15 * Math.sin((x / VIEW_W) * Math.PI * 3.3 + 0.5);

function pathPoints(fromX: number, toX: number): string {
  const pts: string[] = [];
  for (let x = fromX; x <= toX; x += 5) pts.push(`${x},${waveY(x).toFixed(1)}`);
  pts.push(`${toX},${waveY(toX).toFixed(1)}`);
  return pts.join(" ");
}

// Six subtle background contour lines, computed once for the viewBox.
const CONTOURS: readonly string[] = Array.from({ length: 6 }, (_, c) => {
  const pts: string[] = [];
  for (let x = 0; x <= VIEW_W; x += 10) {
    const y = 12 + c * 22 + 9 * Math.sin(x / (90 + c * 17) + c * 1.7) + 5 * Math.sin(x / 37 + c);
    pts.push(`${x},${y.toFixed(1)}`);
  }
  return pts.join(" ");
});

const FULL_PATH = pathPoints(10, 990);

function stopX(index: number, totalStops: number): number {
  if (totalStops <= 1) return VIEW_W / 2;
  return 45 + (index * 870) / (totalStops - 1);
}

export interface RouteProps {
  people: readonly StandupPerson[];
  tickets: readonly StandupTicket[];
  columnCount: number;
  at: number; // 0..people.length-1 is a person, people.length is the parking lot
  spoken: ReadonlySet<string>;
  lotCount: number;
  noteCount?: number;
  now: Date;
  onGo: (index: number) => void;
  onShuffle?: () => void;
  shuffling?: boolean;
  onStartOver?: () => void;
  canStartOver?: boolean;
}

export function Route({
  people,
  tickets,
  columnCount,
  at,
  spoken,
  lotCount,
  noteCount = 0,
  now,
  onGo,
  onShuffle,
  shuffling = false,
  onStartOver,
  canStartOver = false,
}: RouteProps) {
  const lotIndex = people.length;
  const totalStops = people.length + 1;
  const activeX = Math.round(stopX(Math.min(at, lotIndex), totalStops));
  const lotX = stopX(lotIndex, totalStops);
  const totalLot = lotCount + noteCount;
  const lotAria = noteCount > 0
    ? `Parking lot: ${lotCount} ${lotCount === 1 ? "topic" : "topics"}, ${noteCount} ${noteCount === 1 ? "note" : "notes"}`
    : `Parking lot: ${lotCount} ${lotCount === 1 ? "topic" : "topics"}`;

  return (
    <div className="su-route-wrap">
      {(onShuffle || onStartOver) && (
        <div className="su-route-tools">
          {onStartOver && (
            <button
              type="button"
              className="su-shuffle-btn"
              aria-label="Start over"
              title="Start over: clear who has spoken and the clocks"
              disabled={!canStartOver}
              onClick={onStartOver}
            >
              <Icon name="back" />
            </button>
          )}
          {onShuffle && (
            <button
              type="button"
              className="su-shuffle-btn"
              aria-label="Shuffle order"
              title="Shuffle order"
              disabled={shuffling || people.length < 2}
              onClick={onShuffle}
            >
              <Icon name="shuffle" />
            </button>
          )}
        </div>
      )}
      <nav className="su-route" aria-label="Standup route">
        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="none" aria-hidden="true">
          {CONTOURS.map((pts, i) => <polyline key={i} className="su-contour" points={pts} />)}
          <polyline className="su-path" points={FULL_PATH} />
          <polyline className="su-walked" points={pathPoints(10, activeX)} />
        </svg>
        {people.map((person, i) => {
          const s = personSummary(tickets, person.id, columnCount, now);
          const on = at === i;
          const said = spoken.has(person.id) && !on;
          const label = shortName(person, people);
          const detail = summaryLine(s);
          const x = stopX(i, totalStops);
          const y = waveY(x);

          let subLabel: { text: string; tone?: "flag" | "need" } | null = null;
          if (said) {
            subLabel = { text: label };
          } else if (s.blocked > 0) {
            subLabel = { text: "⚑ blocked", tone: "flag" };
          } else if (s.needsWork) {
            subLabel = { text: "needs work", tone: "need" };
          } else if (on) {
            subLabel = { text: `${s.inFlight} in flight` };
          }

          return (
            <button
              key={person.id}
              type="button"
              className={cx("su-stop", `su-c${colorSlot(i)}`, on && "su-on", said && "su-said")}
              style={{ left: `${(x / VIEW_W) * 100}%`, top: `${y}px` }}
              aria-current={on ? "step" : undefined}
              aria-label={`${person.name}: ${detail}${said ? ", spoken" : ""}`}
              title={`${person.name}: ${detail}`}
              onClick={() => onGo(i)}
            >
              {said ? "✓" : person.initials}
              {subLabel && <em className={subLabel.tone ? `su-${subLabel.tone}` : undefined}>{subLabel.text}</em>}
            </button>
          );
        })}
        <button
          type="button"
          className={cx("su-stop", "su-lot-stop", at === lotIndex && "su-on")}
          style={{ left: `${(lotX / VIEW_W) * 100}%`, top: `${waveY(lotX)}px` }}
          aria-current={at === lotIndex ? "step" : undefined}
          aria-label={lotAria}
          onClick={() => onGo(lotIndex)}
        >
          ▲ Parking lot · {totalLot}
        </button>
      </nav>
    </div>
  );
}
