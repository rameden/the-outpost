// The last stop on the standup route: topics parked outside the sprint during standup.

import type { ReactNode } from "react";
import type { ParkingTopic } from "../stores/standup.store.ts";

export interface ParkingLotProps {
  topics: readonly ParkingTopic[];
  onRemove: (id: string) => void;
  navButtons: ReactNode;
}

export function ParkingLot({ topics, onRemove, navButtons }: ParkingLotProps) {
  return (
    <section className="su-who" aria-label="Parking lot">
      <header>
        <span className="su-badge su-sq" aria-hidden="true">P</span>
        <div>
          <h3>Parking lot</h3>
          <p>{topics.length} {topics.length === 1 ? "topic" : "topics"} outside the sprint</p>
        </div>
        <div className="su-right">{navButtons}</div>
      </header>
      {topics.length === 0 ? (
        <p className="su-lot-empty">Nothing parked yet.</p>
      ) : (
        <ul className="su-lot">
          {topics.map((topic) => (
            <li key={topic.id}>
              <span>{topic.text}</span>
              <small>raised by {topic.by}</small>
              <button
                type="button"
                aria-label={`Remove ${topic.text}`}
                title="Remove topic"
                onClick={() => onRemove(topic.id)}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="su-hint">
        Park a topic at any point from the box at the top; it waits here until everyone has spoken.
      </p>
    </section>
  );
}
