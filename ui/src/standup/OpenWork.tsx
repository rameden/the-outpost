// Open work panel: the sprint's unassigned tickets, filterable by epic.
// In Part 2 the list is read-only (buttons do not assign in Jira yet; Part 3 wires onAssign).

import type { StandupPerson, StandupTicket } from "../types/camp.ts";
import { cx } from "../utils/format.ts";
import { openWorkEpics, openWorkTickets, shortName, ticketMark } from "./standup.ts";

export interface OpenWorkProps {
  tickets: readonly StandupTicket[];
  people: readonly StandupPerson[];
  currentPerson: StandupPerson | null;
  epic: string;
  onEpicChange: (epic: string) => void;
  onAssign?: (key: string) => void;
}

export function OpenWork({ tickets, people, currentPerson, epic, onEpicChange, onAssign }: OpenWorkProps) {
  const allOpen = openWorkTickets(tickets, "All");
  const epics = openWorkEpics(tickets);
  const activeEpic = epics.includes(epic) ? epic : "All";
  const shown = openWorkTickets(tickets, activeEpic);
  const targetLabel = currentPerson ? shortName(currentPerson, people) : null;

  return (
    <aside className="su-open" aria-label="Open work">
      <header>
        <h3>Open work</h3>
        <p>{allOpen.length} unassigned in this sprint</p>
      </header>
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
          shown.map((t) => {
            const mark = ticketMark(t.type);
            const readOnly = !!currentPerson && !onAssign;
            return (
              <li key={t.key}>
                <button
                  type="button"
                  className={cx("su-ow", readOnly && "su-ow-ro")}
                  disabled={!currentPerson}
                  aria-disabled={readOnly || undefined}
                  title={
                    !currentPerson
                      ? "Pick someone on the route first"
                      : onAssign
                        ? `Assign ${t.key} to ${currentPerson.name}`
                        : `Assigning ${t.key} to ${currentPerson.name} isn't enabled yet`
                  }
                  onClick={() => { if (currentPerson && onAssign) onAssign(t.key); }}
                >
                  <i className={cx("su-ty", `su-ty-${mark}`)} title={t.type} aria-hidden="true" />
                  <span className="sr-only">{t.type}</span>
                  <span className="su-tt">{t.summary}</span>
                  <span className="su-tm">
                    <b className="su-key">{t.key}</b>
                    {t.epic && <span>{t.epic.name}</span>}
                    {t.points !== null && <span className="su-pts">{t.points} pt</span>}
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
