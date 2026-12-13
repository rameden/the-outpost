// View All: shows every visible team member's active sprint tickets together in one scrollable
// view, grouped by person (and by team group when groups exist, with Ungrouped at the end).
// Reuses Waypoints so row ordering, flags, epics, Done cut-off, and assign highlights stay consistent.

import { Icon } from "../components/bits.tsx";
import type { StandupGroupsState } from "../stores/standup.store.ts";
import type { Standup, StandupPerson } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import {
  colorSlot,
  doneEarlierFor,
  hasGroupedPeople,
  personRows,
  personSummary,
  routeGroupRuns,
  summaryLine,
  teamSummary,
} from "./standup.ts";
import { Waypoints } from "./Waypoints.tsx";

export interface AllViewProps {
  data: Standup;
  groups: StandupGroupsState;
  spoken: ReadonlySet<string>;
  now: Date;
  freshKey?: string | null;
  assignTargetId: string | null;
  onFocusPerson: (index: number) => void;
  onExitAll: () => void;
  returnLabel: string;
}

export function AllView({
  data,
  groups,
  spoken,
  now,
  freshKey = null,
  assignTargetId,
  onFocusPerson,
  onExitAll,
  returnLabel,
}: AllViewProps) {
  const { people, columns, tickets } = data;
  const agg = teamSummary(tickets, people, columns.length, now);
  const showGroups = hasGroupedPeople(people, groups);
  const runs = routeGroupRuns(people, groups);

  const renderPerson = (person: StandupPerson, routeIdx: number, inGroup: boolean) => {
    const { rows } = personRows(tickets, person.id, columns.length, now);
    const summary = personSummary(tickets, person.id, columns.length, now);
    const doneEarlier = doneEarlierFor(data, person.id, now);
    const said = spoken.has(person.id);
    const isTarget = assignTargetId === person.id;

    return (
      <article
        key={person.id}
        className={cx("su-all-person", `su-c${colorSlot(routeIdx)}`, isTarget && "su-all-person-target")}
        aria-label={person.name}
      >
        <header className="su-all-person-head">
          <span className={cx("su-mini-badge", said && "su-mini-said")} aria-hidden="true">
            {said ? "✓" : person.initials}
          </span>
          <div className="su-all-person-id">
            {inGroup ? <h5>{person.name}</h5> : <h4>{person.name}</h4>}
            <p>{summaryLine(summary)}</p>
          </div>
          <div className="su-all-person-meta">
            {summary.needsWork && <span className="su-all-pill su-all-pill-need">Needs work</span>}
            {said && <span className="su-all-pill su-all-pill-said">Spoken</span>}
            <button
              type="button"
              className="su-btn su-btn-sm"
              aria-label={`Focus ${person.name}`}
              onClick={() => onFocusPerson(routeIdx)}
            >
              Focus
            </button>
          </div>
        </header>
        <Waypoints
          columns={columns}
          rows={rows}
          doneEarlier={doneEarlier}
          summary={summary}
          now={now}
          freshKey={freshKey}
          hideSlot
        />
      </article>
    );
  };

  return (
    <section className="su-who su-all" aria-label="All team members">
      <header className="su-all-head">
        <div className="su-who-id">
          <h3>All team</h3>
          <p>
            {people.length} {people.length === 1 ? "person" : "people"} · {summaryLine(agg)}
          </p>
        </div>
        <div className="su-right">
          <button type="button" className="su-btn" onClick={onExitAll}>
            {returnLabel}
          </button>
        </div>
      </header>

      {people.length === 0 ? (
        <div className="su-all-empty">
          Nobody on the route yet. Open Teams to add or unhide teammates.
        </div>
      ) : showGroups ? (
        <div className="su-all-groups">
          {runs.map((run) => {
            const groupClass = run.color !== null ? `su-g${run.color}` : "su-g-none";
            return (
              <section
                key={run.id ?? "ungrouped"}
                className={cx("su-all-group", groupClass, run.locked && "su-group-locked")}
                aria-label={run.name}
              >
                <header className="su-all-group-head">
                  <span className="su-group-dot" aria-hidden="true" />
                  <h4>{run.name}</h4>
                  {run.locked && (
                    <span className="su-lock-icon" title="Position locked on shuffle" aria-label="Position locked">
                      <Icon name="lock" />
                    </span>
                  )}
                  <span className="su-all-group-count">
                    {run.people.length} {run.people.length === 1 ? "person" : "people"}
                  </span>
                </header>
                <div className="su-all-list">
                  {run.people.map((person, offset) => renderPerson(person, run.start + offset, true))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="su-all-list su-all-flat">
          {people.map((person, idx) => renderPerson(person, idx, false))}
        </div>
      )}
    </section>
  );
}
