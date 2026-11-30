// Dates as a person reads them: month / day / year, everywhere (the page imports this too, through
// ui/src/utils/format.ts). Built by hand, in local time, so they read the same whatever the browser's or
// the machine's locale. Machine dates (file names, ids, payloads, text for a model) don't use this.
//   date        11/28/2026
//   dateTime    11/28/2026, 9:44 PM
//   shortDate   11/28          (tight places, where the year adds nothing)
//   timeOfDay   9:44 PM
//   weekday     Saturday (or Sat)

export type DateLike = Date | string | number;

// A plain "YYYY-MM-DD" is a day on the calendar, not midnight in London: read it as local.
const toDate = (d: DateLike): Date =>
  d instanceof Date ? d : typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00`) : new Date(d);
const two = (n: number) => String(n).padStart(2, "0");

export const shortDate = (d: DateLike): string => { const x = toDate(d); return `${two(x.getMonth() + 1)}/${two(x.getDate())}`; };
export const date = (d: DateLike): string => `${shortDate(d)}/${toDate(d).getFullYear()}`;
export const timeOfDay = (d: DateLike): string => {
  const x = toDate(d), h = x.getHours();
  return `${h % 12 || 12}:${two(x.getMinutes())} ${h < 12 ? "AM" : "PM"}`;
};
export const dateTime = (d: DateLike): string => `${date(d)}, ${timeOfDay(d)}`;
// A stored "YYYY-MM-DD" (a memory line's, say) as a date; anything else is shown as it was written.
export const dayOrText = (s: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? date(s) : s);

// The day of the week, in the page's own words (not the browser's language): "Saturday", or "Sat".
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const weekday = (d: DateLike, short = false): string => { const n = WEEKDAYS[toDate(d).getDay()]; return short ? n.slice(0, 3) : n; };

// A week from its Monday ("YYYY-MM-DD"): "11/09 to 11/15/2026", or without the year "11/09 to 11/15".
export const weekRange = (monday: string, withYear = true): string => {
  const from = toDate(monday), last = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6);
  return `${shortDate(from)} to ${withYear ? date(last) : shortDate(last)}`;
};
