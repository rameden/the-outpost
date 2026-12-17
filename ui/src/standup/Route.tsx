// The trail of stops across the top of the Standup view: one stop per person in saved order,
// then the parking lot at the end. Solid accent line up to who is on screen, dotted after.
// When team groups are in use, each group's contiguous run is shaded in a soft palette tint
// with a small text label above its stops.

import type { CSSProperties } from "react";
import { Icon } from "../components/bits.tsx";
import type { StandupGroupsState } from "../stores/standup.store.ts";
import type { StandupPerson, StandupTicket } from "../types/camp.ts";
import { Button } from "../parts/parts.tsx";
import { cx } from "../utils/format.ts";
import {
  colorSlot,
  hasGroupedPeople,
  personGroup,
  personSummary,
  routeGroupRuns,
  shortName,
  summaryLine,
} from "./standup.ts";

const VIEW_W = 1000;
const VIEW_H = 140;

const waveY = (x: number) => 66 + 14 * Math.sin((x / VIEW_W) * Math.PI * 3.3 + 0.5);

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
    const y = 16 + c * 23 + 9 * Math.sin(x / (90 + c * 17) + c * 1.7) + 5 * Math.sin(x / 37 + c);
    pts.push(`${x},${y.toFixed(1)}`);
  }
  return pts.join(" ");
});

const FULL_PATH = pathPoints(10, 990);

const LOT_X = 928;

function stopX(index: number, totalStops: number): number {
  if (totalStops <= 1) return VIEW_W / 2;
  const peopleCount = totalStops - 1;
  if (index >= peopleCount) return LOT_X;
  if (peopleCount === 1) return 260;
  return 45 + (index * 775) / (peopleCount - 1);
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
  groups?: StandupGroupsState;
  viewAll?: boolean;
  onToggleAll?: () => void;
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
  groups,
  viewAll = false,
  onToggleAll,
}: RouteProps) {
  const lotIndex = people.length;
  const totalStops = people.length + 1;
  const activeX = Math.round(stopX(Math.min(at, lotIndex), totalStops));
  const lotX = stopX(lotIndex, totalStops);
  const totalLot = lotCount + noteCount;
  const lotAria = noteCount > 0
    ? `Parking lot: ${lotCount} ${lotCount === 1 ? "topic" : "topics"}, ${noteCount} ${noteCount === 1 ? "note" : "notes"}`
    : `Parking lot: ${lotCount} ${lotCount === 1 ? "topic" : "topics"}`;

  const showGroups = Boolean(groups && hasGroupedPeople(people, groups));
  const groupRuns = showGroups && groups ? routeGroupRuns(people, groups) : [];
  const step = people.length > 1 ? 775 / (people.length - 1) : 120;
  const pad = Math.min(34, step * 0.44);
  const maxBandRight = lotX - 68;

  return (
    <div className="su-route-wrap">
      {(onToggleAll || onShuffle || onStartOver) && (
        <div className="su-route-tools">
          {onToggleAll && (
            <Button
              small
              variant="quiet"
              icon="users"
              aria-label="All team"
              aria-pressed={viewAll}
              title={viewAll ? "Return to one person at a time" : "Show every visible team member's tickets together"}
              onClick={onToggleAll}
            >
              All
            </Button>
          )}
          {onStartOver && (
            <Button
              small
              variant="quiet"
              icon="back"
              title="Start over: clear who has spoken"
              disabled={!canStartOver}
              onClick={onStartOver}
            >
              Start over
            </Button>
          )}
          {onShuffle && (
            <Button
              small
              variant="quiet"
              icon="shuffle"
              aria-label="Shuffle order"
              title={showGroups ? "Shuffle unlocked groups and members within each group" : "Shuffle order"}
              disabled={shuffling || people.length < 2}
              onClick={onShuffle}
            >
              Shuffle
            </Button>
          )}
        </div>
      )}
      <nav className={cx("su-route", viewAll && "su-route-all")} aria-label="Standup route">
        {showGroups && (
          <div className="su-group-bands" aria-label="Team groups on the route">
            {groupRuns.map((run) => {
              const xStart = stopX(run.start, totalStops);
              const xEnd = stopX(run.end, totalStops);
              const left = Math.max(8, xStart - pad);
              const right = Math.max(left + 24, Math.min(maxBandRight, xEnd + pad));
              const leftPct = (left / VIEW_W) * 100;
              const widthPct = ((right - left) / VIEW_W) * 100;
              const bandClass = run.color !== null ? `su-g${run.color}` : "su-g-none";

              return (
                <div
                  key={run.id ?? "ungrouped"}
                  className={cx("su-group-band", bandClass, run.locked && "su-group-locked")}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  data-group-id={run.id ?? "ungrouped"}
                  title={`${run.name} (${run.people.length})${run.locked ? " · Position locked" : ""}`}
                >
                  <span className="su-group-label">
                    <i className="su-group-dot" aria-hidden="true" />
                    <span>{run.name}</span>
                    {run.locked && (
                      <span className="su-lock-icon" aria-hidden="true">
                        <Icon name="lock" />
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="none" aria-hidden="true">
          {CONTOURS.map((pts, i) => <polyline key={i} className="su-contour" points={pts} />)}
          <polyline className="su-path" points={FULL_PATH} />
          <polyline className="su-walked" points={pathPoints(10, activeX)} />
        </svg>
        {people.map((person, i) => {
          const s = personSummary(tickets, person.id, columnCount, now);
          const on = !viewAll && at === i;
          const said = spoken.has(person.id) && !on;
          const label = shortName(person, people);
          const detail = summaryLine(s);
          const group = showGroups && groups ? personGroup(person.id, groups) : null;
          const groupSuffix = group ? ` (${group.name})` : "";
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
              aria-label={`${person.name}${groupSuffix}: ${detail}${said ? ", spoken" : ""}`}
              title={`${person.name}${groupSuffix}: ${detail}`}
              onClick={() => onGo(i)}
            >
              {said ? "✓" : person.initials}
              {subLabel && <em className={subLabel.tone ? `su-${subLabel.tone}` : undefined}>{subLabel.text}</em>}
            </button>
          );
        })}
        <button
          type="button"
          className={cx("su-stop", "su-lot-stop", !viewAll && at === lotIndex && "su-on")}
          style={{ "--su-lot": `${(lotX / VIEW_W) * 100}%`, top: `${waveY(lotX)}px` } as CSSProperties}
          aria-current={!viewAll && at === lotIndex ? "step" : undefined}
          aria-label={lotAria}
          onClick={() => onGo(lotIndex)}
        >
          ▲ Parking lot · {totalLot}
        </button>
      </nav>
    </div>
  );
}
