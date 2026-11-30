// A quiet line for something shown from what was read earlier because the camp couldn't read it
// again just now ("As of 11/28/2026, 9:44 PM, couldn't refresh."): without it, a ticket or a week
// read days ago looks like it's up to date. `error` is the reason, on hover and in the line's words.
import { dateTime } from "../utils/format.ts";

export function KeptNote({ at, error }: { at: number; error: string }) {
  if (!error || !at) return null;
  return <div className="meta" role="status" title={error}>As of {dateTime(new Date(at))}, couldn't refresh. {error}</div>;
}
