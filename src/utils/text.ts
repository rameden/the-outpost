// Small text helpers several parts of the camp had each written out for themselves.
//
// Pure: no Node APIs and no imports, so the files the browser also loads (packs.ts and the like)
// can use it. (helpers.ts hands on flat, flatTrim and clip from here for those who import them there.)

// On one line: anything (null and undefined as ""), runs of whitespace closed up, trimmed. With a
// max, cut to that many characters after that (no ellipsis).
export const oneLine = (v: unknown, max?: number): string => {
  const t = String(v ?? "").replace(/\s+/g, " ").trim();
  return max === undefined ? t : t.slice(0, max);
};

// A name as one lowercase word of letters and digits: "Test Pilot" → "testpilot".
export const oneWord = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

// A count and its noun: plural(1, "run") → "1 run", plural(3, "run") → "3 runs",
// plural(2, "child", "children") → "2 children".
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// & < and > as entities (quotes left as they are): for text going into Slack's markup or XML text.
export const escapeMarkup = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// On one line (runs of whitespace closed up), cut to n characters with an ellipsis.
export const flat = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
// The same, with no space left before the ellipsis.
export const flatTrim = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
// Cut to n characters with its lines kept (what someone wrote, shown as they wrote it).
export const clip = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\r\n/g, "\n").trim(); return t.length > n ? `${t.slice(0, n).trimEnd()}…` : t; };
