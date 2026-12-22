// A Retry-After header, in ms from now. It comes in two forms (RFC 9110): a number of seconds, or
// the date to come back at. A date already past means now (0). Nothing there, or nothing readable:
// undefined, so a caller can tell "they didn't say" from "at once".
export function retryAfterMs(value: string | null | undefined, now = Date.now()): number | undefined {
  const v = value?.trim();
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v)) return Number(v) * 1000;
  const at = /[a-z]{3}/i.test(v) ? Date.parse(v) : NaN; // (a bare "-5" parses as a year)
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}
