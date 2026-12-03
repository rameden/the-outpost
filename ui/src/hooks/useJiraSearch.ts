// The Jira (or Linear) search behind the + menu's panel and the ticket wizard: your filter's tickets when
// nothing is typed, otherwise what matches as you type (after a short pause). `issues` is null until
// the first answer. `report` hears each answer's error text ("" when it went well), for a caller
// that shows errors in its own place. Answers are held for a while (services/cache.service.ts), so a
// search made a moment ago shows at once and is asked for again behind it; they aren't kept in the
// browser, and only the latest few are held, so typing doesn't push the calendar's weeks out.
import { useEffect, useRef, useState } from "react";
import { useCached } from "../services/cache.service.ts";
import type { TicketRef } from "../types/camp.ts";
import { TRACKERS, type Tracker } from "../utils/tracker.ts";

export function useJiraSearch(query: string, on: boolean, report?: (error: string) => void, tracker: Tracker = "jira") {
  const q = query.trim();
  const [asked, setAsked] = useState<string | null>(null); // the words asked for, once typing pauses
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => setAsked(q), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, on]);
  const { data, error, refreshing } = useCached<{ issues: TicketRef[] }>(on && asked !== null ? `${TRACKERS[tracker].api}/issues?q=${encodeURIComponent(asked)}` : null, { keep: false });
  useEffect(() => { if (on && asked !== null && !refreshing && (data || error)) report?.(error); }, [data, error, refreshing]); // eslint-disable-line react-hooks/exhaustive-deps
  // While new words are asked for, the last answer stays up rather than going blank.
  const last = useRef<TicketRef[] | null>(null);
  if (data) last.current = data.issues;
  return { issues: error && !data ? [] : data?.issues ?? last.current, error };
}
