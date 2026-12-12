// Open work panel: the sprint's unassigned tickets, filterable by epic.
// Sub-tasks are grouped as indented rows directly below their parent Story when the parent is
// also in Open work; otherwise they stay top-level with a small "↳ PARENT-KEY" hint.
// One click assigns a ticket to whoever is on screen via Jira.

import type { StandupPerson, StandupTicket } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { openWorkEpics, openWorkRows, openWorkTickets, shortName, ticketMark } from "./standup.ts";

export interface OpenWorkProps {
  tickets: readonly StandupTicket[];
  people: readonly StandupPerson[];
  currentPerson: StandupPerson | null;
  epic: string;
  onEpicChange: (epic: string) => void;
  onAssign?: (key: string) => void;
  onPickPerson?: (personId: string) => void; // in All view: choose who receives the next assign
  onPopOut?: () => void; // in the standup: move the panel to a window of its own
  onDock?: () => void;   // in that window: put it back
}

export function OpenWork({
  tickets,
  people,
  currentPerson,
  epic,
  onEpicChange,
  onAssign,
  onPickPerson,
  onPopOut,
  onDock,
}: OpenWorkProps) {
  const allOpen = openWorkTickets(tickets, "All");
  const epics = openWorkEpics(tickets);
  const activeEpic = epics.includes(epic) ? epic : "All";
  const shown = openWorkRows(tickets, activeEpic);
  const targetLabel = currentPerson ? shortName(currentPerson, people) : null;

  return (
    <aside className="su-open" aria-label="Open work">
      <header>
        <div>
          <h3>Open work</h3>
          <p>{allOpen.length} unassigned in this sprint</p>
        </div>
        {onDock ? (
          <button type="button" className="su-btn su-btn-sm" title="Put Open work back in the standup's window" onClick={onDock}>
            Put back
          </button>
        ) : onPopOut ? (
          <button
            type="button"
            className="su-btn su-btn-sm"
            title="Move Open work to a window of its own, out of a shared standup"
            onClick={onPopOut}
          >
            Pop out ↗
          </button>
        ) : null}
      </header>
      {onPickPerson && people.length > 0 && (
        <label className="su-open-target">
          <span>Assign to</span>
          <select
            aria-label="Assign open work to"
            value={currentPerson?.id ?? ""}
            onChange={(ev) => onPickPerson(ev.target.value)}
          >
            {people.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
      )}
      {epics.length > 1 && (
        <div className="su-epics" role="group" aria-label="Filter open work by epic">
          {epics.map((name) => (
            <button
              key={name}
              type="button"
              className="su-ep-b"
              aria-pressed={activeEpic === name}
              onClick={() => onEpicChange(name)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <ul className="su-ows">
        {shown.length === 0 ? (
          <li className="su-open-empty">
            {allOpen.length === 0 ? "No unassigned tickets in this sprint." : `No unassigned tickets in ${activeEpic}.`}
          </li>
        ) : (
          shown.map(({ ticket: t, indented, orphanParent }) => {
            const mark = ticketMark(t.type);
            const readOnly = !!currentPerson && !onAssign;
            const isSubtask = indented || orphanParent !== null;
            const showStatus = !!t.status && (isSubtask || t.column > 0);
            const subNote = t.parent ? ` (sub-task of ${t.parent})` : "";
            return (
              <li key={t.key} className={cx("su-ow-item", indented && "su-ow-sub-item")}>
                <button
                  type="button"
                  className={cx("su-ow", indented && "su-ow-sub", t.flagged && "su-ow-blk", readOnly && "su-ow-ro")}
                  disabled={!currentPerson}
                  aria-disabled={readOnly || undefined}
                  title={
                    !currentPerson
                      ? "Pick someone on the route first"
                      : onAssign
                        ? `Assign ${t.key}${subNote} to ${currentPerson.name}`
                        : `Assigning ${t.key}${subNote} to ${currentPerson.name} isn't enabled yet`
                  }
                  onClick={() => { if (currentPerson && onAssign) onAssign(t.key); }}
                >
                  <i className={cx("su-ty", `su-ty-${mark}`)} title={t.type} aria-hidden="true" />
                  <span className="sr-only">{t.type}</span>
                  <span className="su-tt">{t.summary}</span>
                  <span className="su-tm">
                    <b className="su-key">{t.key}</b>
                    {orphanParent && (
                      <span className="su-ow-parent" title={`Sub-task of ${orphanParent}`}>↳ {orphanParent}</span>
                    )}
                    {!isSubtask && t.epic && <span>{t.epic.name}</span>}
                    {showStatus && <span className="su-ow-status">{t.status}</span>}
                    {t.points !== null && <span className="su-pts">{t.points} pt</span>}
                    {t.flagged && (
                      <span className="su-ow-flag" title={t.flagNote ?? "Flagged"}>⚑ Flagged</span>
                    )}
                  </span>
                  <span className="su-to">{targetLabel ? `Assign to ${targetLabel}` : "–"}</span>
                </button>
              </li>
            );
          })
        )}
      </ul>
      <footer>
        {!currentPerson ? (
          "Pick someone to hand work to"
        ) : onAssign ? (
          <>One click gives a ticket to <b>{currentPerson.name}</b></>
        ) : (
          <>Viewing for <b>{currentPerson.name}</b> · assigning comes next</>
        )}
      </footer>
    </aside>
  );
}
