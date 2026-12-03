// What the devtools under the page (DevTools.tsx) make of the front tab's console lines and
// requests: repeats folded together, filters, a request's kind and sizes in words, which headers
// are kept out of sight, and a body made readable. Nothing here draws anything.

import type { BrowserConsoleLine, BrowserRequest } from "../../../src/shared/browser.ts";

// ---- the console ----

export type Level = BrowserConsoleLine["level"];
export const LEVELS: { level: Level; label: string }[] = [
  { level: "error", label: "Errors" }, { level: "warn", label: "Warnings" }, { level: "info", label: "Info" }, { level: "log", label: "Logs" }, { level: "debug", label: "Debug" },
];

// A console line as the panel holds it: numbered as it came (useBrowser.ts), so a row keeps its
// key while older lines are trimmed off the front.
export type ConsoleLine = BrowserConsoleLine & { seq: number };
// A line shown once with how many times in a row it came. key: the first of them's number.
export type Folded = { line: ConsoleLine; count: number; key: string };
const same = (a: BrowserConsoleLine, b: BrowserConsoleLine) =>
  a.level === b.level && a.text === b.text && a.source === b.source && a.kind === b.kind && a.stack === b.stack && a.kind !== "input" && a.kind !== "result";

// Lines one after another that say the same, from the same place, as one line with a count.
export function foldRepeats(lines: ConsoleLine[]): Folded[] {
  const out: Folded[] = [];
  for (const line of lines) {
    const last = out.at(-1);
    if (last && same(last.line, line)) { last.count++; last.line = line; }
    else out.push({ line, count: 1, key: String(line.seq) });
  }
  return out;
}

// The lines that pass: their level is shown, and the text (or where they came from) has what's typed in it.
// What you ran and what it gave are shown whatever the levels.
export function filterLines<L extends BrowserConsoleLine>(lines: L[], levels: ReadonlySet<Level>, text: string): L[] {
  const q = text.trim().toLowerCase();
  return lines.filter((l) => (l.kind === "input" || l.kind === "result" || levels.has(l.level))
    && (!q || l.text.toLowerCase().includes(q) || (l.source ?? "").toLowerCase().includes(q)));
}

// The errors since the console was last cleared: the count on the toolbar's button.
export const errorCount = (lines: BrowserConsoleLine[]) => lines.filter((l) => l.level === "error" && l.kind !== "input" && l.kind !== "result").length;

// Where a line came from, short: the file's name and line ("app.js:12"), or the host for a page.
export function shortSource(source: string): string {
  const m = source.match(/^(.*?)(:\d+)?$/)!;
  try {
    const u = new URL(m[1]);
    const file = u.pathname.split("/").filter(Boolean).at(-1);
    return `${file || u.host}${m[2] ?? ""}`;
  } catch { return source.split("/").at(-1) || source; }
}

// ---- the network ----

export type Kind = "all" | "fetch" | "doc" | "js" | "css" | "img" | "other";
export const KINDS: { kind: Kind; label: string }[] = [
  { kind: "all", label: "All" }, { kind: "fetch", label: "Fetch/XHR" }, { kind: "doc", label: "Doc" }, { kind: "js", label: "JS" }, { kind: "css", label: "CSS" }, { kind: "img", label: "Img" }, { kind: "other", label: "Other" },
];
// Which filter a request falls under, from Chrome's resource type.
export function kindOf(r: Pick<BrowserRequest, "type">): Exclude<Kind, "all"> {
  switch (r.type) {
    case "XHR": case "Fetch": case "EventSource": return "fetch";
    case "Document": return "doc";
    case "Script": return "js";
    case "Stylesheet": return "css";
    case "Image": return "img";
    default: return "other";
  }
}
// Chrome's resource type in the list, short.
export const typeLabel = (type: string) => ({ XHR: "xhr", Fetch: "fetch", Document: "document", Script: "script", Stylesheet: "stylesheet", Image: "image", Font: "font", Media: "media", EventSource: "eventsource", WebSocket: "websocket", Manifest: "manifest", Ping: "ping", Preflight: "preflight", Other: "other" } as Record<string, string>)[type] ?? type.toLowerCase();

// New and changed rows into the list: a known id is replaced where it is, a new one goes on the
// end, and only the newest `keep` stay.
export function upsertRows(rows: BrowserRequest[], incoming: BrowserRequest[], keep: number): BrowserRequest[] {
  const next = rows.slice();
  const at = new Map(next.map((r, i) => [r.id, i]));
  for (const r of incoming) {
    const i = at.get(r.id);
    if (i !== undefined) next[i] = r;
    else { at.set(r.id, next.length); next.push(r); }
  }
  return next.length > keep ? next.slice(-keep) : next;
}

// The rows the list shows, in the order they started: from the tab's last new page on, unless the
// log is kept across them (preserve); then only the kind chosen and those with the text typed.
export function visibleRows(rows: BrowserRequest[], o: { preserve: boolean; kind: Kind; text: string }): BrowserRequest[] {
  let list = [...rows].sort((a, b) => a.at - b.at);
  if (!o.preserve) {
    let from = -1;
    for (let i = list.length - 1; i >= 0; i--) if (list[i].nav) { from = i; break; }
    if (from > 0) list = list.slice(from);
  }
  const q = o.text.trim().toLowerCase();
  return list.filter((r) => (o.kind === "all" || kindOf(r) === o.kind) && (!q || r.url.toLowerCase().includes(q) || r.method.toLowerCase() === q));
}

// A failure, or an answer of 400 and up: the row stands out.
export const isBad = (r: BrowserRequest) => (!!r.error && !r.canceled) || (r.status ?? 0) >= 400;
// What the Status column says.
export const statusText = (r: BrowserRequest) => (r.canceled ? "(canceled)" : r.error ? "(failed)" : r.status !== undefined ? String(r.status) : "(pending)");

// A request's name in the list: the last part of its path with its query, else its host.
export function requestName(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol === "data:") return url.slice(0, 40);
    const last = u.pathname.split("/").filter(Boolean).at(-1);
    return (last ? decodeURIComponent(last) : u.host || url) + u.search;
  } catch { return url; }
}

export function bytes(n: number | undefined): string {
  if (n === undefined) return "";
  if (n < 1000) return `${n} B`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)} kB`;
  return `${(n / 1_000_000).toFixed(1)} MB`;
}
export function millis(ms: number | undefined): string {
  if (ms === undefined) return "";
  return ms < 10 ? `${Math.round(ms * 10) / 10} ms` : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

// Headers whose values are kept out of sight until you ask to see them (and never go to the crew).
const SECRET = new Set(["cookie", "set-cookie", "authorization", "proxy-authorization"]);
export const isSecretHeader = (name: string) => SECRET.has(name.toLowerCase());
// Headers in name order, as lines.
export const headerList = (h: Record<string, string> | undefined) =>
  Object.entries(h ?? {}).sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()));

// A body as text worth reading: JSON pretty-printed (when it's JSON by its type or its look).
export function readableBody(body: string, mimeType?: string): { text: string; json: boolean } {
  const looks = /json/i.test(mimeType ?? "") || /^\s*[[{]/.test(body);
  if (looks) {
    try { return { text: JSON.stringify(JSON.parse(body), null, 2), json: true }; } catch { /* not JSON after all */ }
  }
  return { text: body, json: false };
}

// ---- kept in this browser: the drawer's place and choices ----

export const DEVTOOLS_KEYS = { open: "camp-browser-devtools", tab: "camp-browser-devtools-tab", height: "camp-browser-devtools-height", preserve: "camp-browser-devtools-preserve" } as const;
export const DEVTOOLS_HEIGHT = { min: 120, fallback: 240 } as const;
