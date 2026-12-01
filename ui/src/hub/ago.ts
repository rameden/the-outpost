import { date, plural } from "../utils/format.ts";

// "just now", "5 minutes ago", "3 days ago", then the date.
export function ago(then: number, now = Date.now()): string {
  const mins = Math.round((now - then) / 60_000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} ${plural(hours, "hour")} ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} ${plural(days, "day")} ago`;
  return date(then);
}
