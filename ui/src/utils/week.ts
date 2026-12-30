// Which week a day is in, and where that week's events are read from.
// Where a week is read from: Today's shelf reads the same one, so it's asked for once.
export const weekUrl = (start: Date) => `/api/gcal/week?from=${encodeURIComponent(start.toISOString())}`;
// Midnight on the Monday of the week `d` is in, by the clock here.
export function weekStart(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}
