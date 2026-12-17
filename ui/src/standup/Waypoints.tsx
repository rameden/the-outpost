// One person's tickets in the active sprint, each with its own progress track across the
// board's columns. Adapts to whatever columns the board has (not hard-coded to five).

import type { CSSProperties } from "react";
import type { Standup, StandupTicket } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { columnTone, safeHttpUrl, ticketMark, trackLabel, type PersonSummary } from "./standup.ts";

export interface WaypointsProps {
  columns: Standup["columns"];
  rows: readonly StandupTicket[];
  doneEarlier: number;
  summary: PersonSummary;
  now: Date;
  freshKey?: string | null;
  hideSlot?: boolean;
}

export function Waypoints({ columns, rows, doneEarlier, summary, now, freshKey = null, hideSlot = false }: WaypointsProps) {
  const colCount = Math.max(1, columns.length);
  const halfStep = 50 / colCount;
  const tableStyle = { "--su-cols": colCount } as CSSProperties;

  // Nobody's tickets to draw and Open work to point to: the dashed box stands in the table's place.
  const table = rows.length > 0 || hideSlot;

  return (
    <>
      {table && <div className="su-wtable" style={tableStyle}>
        <div className="su-whead" role="row">
          <span>{rows.length} {rows.length === 1 ? "ticket" : "tickets"}</span>
          <div className="su-track-h">
            {columns.map((col, idx) => (
              <b key={`${col.name}-${idx}`} title={col.name}>{col.name}</b>
            ))}
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="su-wempty">No tickets in this sprint.</div>
        ) : (
          rows.map((t) => {
            const colIdx = Math.max(0, Math.min(colCount - 1, t.column));
            const tone = columnTone(colIdx, columns);
            const mark = ticketMark(t.type);
            const label = trackLabel(t, colCount, now);
            const href = safeHttpUrl(t.url);
            const isDone = colCount > 1 && colIdx === colCount - 1;

            return (
              <div
                key={t.key}
                className={cx("su-wrow", `su-tone-${tone}`, t.flagged && "su-blk", isDone && "su-done", t.key === freshKey && "su-fresh")}
              >
                <div className="su-wl">
                  <span className="su-tt">{t.summary}</span>
                  {t.flagged && (
                    <p className="su-why">
                      ⚑ {t.flagNote ? `Flagged: ${t.flagNote}` : "Flagged"}
                    </p>
                  )}
                  <span className="su-ft">
                    <i className={cx("su-ty", `su-ty-${mark}`)} title={t.type} aria-hidden="true" />
                    <span className="sr-only">{t.type}</span>
                    {href ? (
                      <a className="su-key" href={href} target="_blank" rel="noopener noreferrer">{t.key}</a>
                    ) : (
                      <b className="su-key">{t.key}</b>
                    )}
                    {t.epic && <span className="su-epc" title={t.epic.name}>{t.epic.name}</span>}
                    {t.points !== null && <span className="su-pts">{t.points} pt</span>}
                  </span>
                </div>
                <div
                  className="su-track"
                  aria-label={`${t.status || columns[colIdx]?.name || ""}${label ? `, ${label}` : ""}`}
                >
                  <i className="su-base" style={{ left: `${halfStep}%`, right: `${halfStep}%` }} aria-hidden="true" />
                  {colIdx > 0 && (
                    <i
                      className="su-track-walked"
                      style={{ left: `${halfStep}%`, width: `${(colIdx / colCount) * 100}%` }}
                      aria-hidden="true"
                    />
                  )}
                  {columns.map((col, i) => (
                    <i
                      key={`${t.key}-c${i}`}
                      className={cx("su-wp", i < colIdx && "su-past", i === colIdx && "su-here")}
                      style={{ left: `${((i + 0.5) / colCount) * 100}%` }}
                      title={col.name}
                    >
                      {i === colIdx && label && <em>{label}</em>}
                    </i>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>}
      {!hideSlot && (
        <div className="su-slot">
          {summary.needsWork ? "Needs work. Pick from Open work →" : "More from Open work →"}
        </div>
      )}
      {doneEarlier > 0 && (
        <p className="su-earlier">{doneEarlier} done earlier this sprint</p>
      )}
    </>
  );
}
