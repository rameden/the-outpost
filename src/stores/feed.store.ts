// The feed on disk: mission control appends every event to camp/feed.jsonl, so the feed (what
// each expedition did, the approvals, the results) is still there after a restart.
// On start the newest events are loaded back. Anything that was still open when the camp went
// down is closed off: an unanswered approval is marked as ended by the camp closing, and an unfinished expedition as
// interrupted, so nothing in the reloaded feed looks like it's still waiting or running.

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import type { CampEvent } from "../services/run/events.service.js";
import { appendLine, writeAtomic } from "../utils/atomic.js";
import { a } from "../services/crew/words.service.js";
import { archiveText } from "./archive.store.js";
import { redact } from "../utils/redact.js";
import { campFile } from "../config/paths.js";
import { askEnd } from "../shared/askend.js";

export const FEED_PATH = campFile("feed.jsonl");
// History reads conversations back from this file, so it keeps a lot before trimming.
const MAX_FILE_BYTES = 40_000_000;

// Events worth keeping: not word-by-word streaming, and not "refresh this panel" pings.
export const keepInFeed = (e: CampEvent) => e.type !== "text_delta" && e.type !== "changed";

export function saveToFeed(e: CampEvent) {
  try {
    appendLine(FEED_PATH, redact(JSON.stringify(e))); // the saved feed is kept for good (the archive takes what's trimmed): no credentials in it
  } catch { /* the live feed still works */ }
}

export const FEED_LOAD_CHUNK = 64 * 1024;
export const FEED_SINCE_CHUNK = 1_000_000;
const MAX_SINCE_BYTES = 24_000_000;

// Scan non-empty UTF-8 lines of a file backwards in chunks without loading the whole file or
// re-copying earlier chunks. Partial lines (including split multi-byte UTF-8 sequences) stay as
// raw bytes in `carry` until their leading newline (or byte 0) is read. Return false from `onLine`
// or `onChunk` to stop early.
export function readLinesBackwards(
  path: string,
  chunkSize: number,
  onLine: (line: string) => boolean | void,
  onChunk?: (bytesRead: number) => boolean | void,
): void {
  let fd: number;
  try { fd = openSync(path, "r"); } catch { return; }
  try {
    const size = fstatSync(fd).size;
    if (size <= 0) return;
    const step = Math.max(1, chunkSize);
    const buf = Buffer.allocUnsafe(Math.min(step, size));
    let from = size;
    let bytesRead = 0;
    let carry: Buffer[] = []; // raw slices of a line split across chunk edges, newest first

    while (from > 0) {
      const want = Math.min(step, from);
      from -= want;
      const n = readSync(fd, buf, 0, want, from);
      if (n <= 0) break;
      bytesRead += n;
      const slice = buf.subarray(0, n);
      const lastNl = slice.lastIndexOf(10);

      if (lastNl < 0) {
        if (from > 0) {
          carry.push(Buffer.from(slice));
        } else {
          const line = carry.length
            ? Buffer.concat([slice, ...carry.reverse()]).toString("utf8")
            : slice.toString("utf8");
          carry = [];
          if (line && onLine(line) === false) return;
        }
        if (onChunk?.(bytesRead) === false) return;
        continue;
      }

      // Line after this chunk's last newline, stitched with any carry from newer chunks.
      const tailLen = n - (lastNl + 1);
      if (tailLen > 0 || carry.length > 0) {
        let line: string;
        if (!carry.length) {
          line = slice.toString("utf8", lastNl + 1, n);
        } else if (tailLen === 0 && carry.length === 1) {
          line = carry[0].toString("utf8");
        } else {
          line = Buffer.concat([slice.subarray(lastNl + 1, n), ...carry.reverse()]).toString("utf8");
        }
        carry = [];
        if (line && onLine(line) === false) return;
      }

      // Complete lines strictly within this chunk, newest first.
      const firstNl = from > 0 ? slice.indexOf(10) : 0;
      let end = lastNl;
      while (end > firstNl) {
        const nl = slice.lastIndexOf(10, end - 1);
        const start = nl + 1;
        if (start < end && onLine(slice.toString("utf8", start, end)) === false) return;
        if (nl < 0) break;
        end = nl;
      }

      // Partial line at the start of this chunk waits for the next (older) chunk.
      if (from > 0 && firstNl > 0) carry.push(Buffer.from(slice.subarray(0, firstNl)));

      if (onChunk?.(bytesRead) === false) return;
    }
  } finally { closeSync(fd); }
}

export function loadFeed(limit: number): CampEvent[] {
  if (!existsSync(FEED_PATH)) return [];
  const rev: CampEvent[] = [];
  if (limit > 0) {
    readLinesBackwards(FEED_PATH, FEED_LOAD_CHUNK, (line) => {
      try { rev.push(JSON.parse(line) as CampEvent); } catch { /* a torn line */ }
      return rev.length < limit;
    });
    rev.reverse();
  }
  // Don't start the reloaded feed in the middle of an expedition.
  let recent = rev;
  const firstStart = recent.findIndex((e) => e.type === "expedition_start");
  if (recent.length === limit && firstStart > 0) recent = recent.slice(firstStart);

  let seq = recent.reduce((m, e) => Math.max(m, e.seq ?? 0), 0);
  const time = new Date().toISOString();
  const openAsks = new Map<string, CampEvent>();
  const openExps = new Set<string>();
  const openQuests = new Map<string, Extract<CampEvent, { type: "dispatch" }>>();
  for (const e of recent) {
    if (e.type === "ask") openAsks.set(e.id, e);
    else if (e.type === "answered") openAsks.delete(e.id);
    else if (e.type === "expedition_start") openExps.add(e.id);
    else if (e.type === "expedition_end") openExps.delete(e.id);
    else if (e.type === "dispatch" && e.questId) openQuests.set(e.questId, e);
    else if (e.type === "return" && e.questId) openQuests.delete(e.questId);
  }
  const closing: CampEvent[] = [];
  for (const a of openAsks.values()) closing.push({ type: "answered", id: (a as any).id, answer: "n", why: "closed", expeditionId: a.expeditionId, time, seq: ++seq } as CampEvent);
  for (const q of openQuests.values()) closing.push({ type: "return", who: q.who, emoji: q.emoji, status: "interrupted", questId: q.questId, expeditionId: q.expeditionId, time, seq: ++seq } as CampEvent);
  for (const id of openExps) closing.push({ type: "expedition_end", id, status: "interrupted", text: "The {camp} was restarted while this was running.", expeditionId: id, time, seq: ++seq } as CampEvent);
  const all = [...recent, ...closing];

  // Keep the file from growing forever: once it's large, drop the older half. Conversations
  // whose events are dropped still show in History, from what was asked and the final answer.
  try {
    if (closing.length) appendLine(FEED_PATH, closing.map((e) => JSON.stringify(e)).join("\n"));
    trimFeed();
  } catch { /* fine */ }
  return all;
}

// Everything since a moment, oldest first, for playing the day back (Orbit's replay). The file is
// read from its end a stretch at a time until a line older than that turns up, so a long history
// costs nothing. It never starts part-way through an expedition: what belongs to one that set
// out earlier is left out. What was still open at the end is left open, as it was.
export function feedSince(since: number, limit = 6000): CampEvent[] {
  if (!existsSync(FEED_PATH) || limit <= 0) return [];
  const rev: CampEvent[] = [];
  let oldestInChunk: number | undefined;
  readLinesBackwards(
    FEED_PATH,
    FEED_SINCE_CHUNK,
    (line) => {
      let e: CampEvent;
      try { e = JSON.parse(line) as CampEvent; } catch { return; }
      if (!e || typeof e !== "object" || !e.time) return;
      const t = Date.parse(e.time);
      if (!Number.isNaN(t)) oldestInChunk = t;
      if (t >= since) {
        rev.push(e);
        if (rev.length >= limit) return false;
      }
    },
    (bytesRead) => {
      const stop = (oldestInChunk !== undefined && oldestInChunk < since) || bytesRead > MAX_SINCE_BYTES;
      oldestInChunk = undefined;
      return !stop;
    },
  );
  rev.reverse();
  const began = new Set(rev.flatMap((e) => (e.type === "expedition_start" ? [e.id] : [])));
  return rev.filter((e) => e.type === "expedition_start" || !e.expeditionId || began.has(e.expeditionId));
}
const SINCE_CHUNK = FEED_SINCE_CHUNK;

// A page of older runs, for a page that let its oldest finished cards go (ui/src/feed/reducer.ts,
// trimFeed): the `runs` newest expeditions that started below seq `before`, each whole (its start,
// everything in it, its end), with the lines that belonged to no run in between. Read from the
// file's end a stretch at a time, like feedSince. next: what to ask for the page before this one,
// or null when the file has nothing older.
export const FEED_PAGE_RUNS = 20;
export function feedBefore(before: number, runs = FEED_PAGE_RUNS): { events: CampEvent[]; next: number | null } {
  if (!existsSync(FEED_PATH) || !(before > 0) || !(runs > 0)) return { events: [], next: null };
  const starts: { id: string; seq: number }[] = []; // newest first
  const loose: CampEvent[] = [];
  const tied: Extract<CampEvent, { type: "steer" | "feedback" }>[] = [];
  const fd = openSync(FEED_PATH, "r");
  let from = statSync(FEED_PATH).size, carry = Buffer.alloc(0), read = 0;
  try {
    while (from > 0 && starts.length < runs && read < 24_000_000) {
      const to = from;
      from = Math.max(0, from - SINCE_CHUNK);
      const buf = Buffer.alloc(to - from);
      readSync(fd, buf, 0, buf.length, from);
      read += buf.length;
      const got = Buffer.concat([buf, carry]);
      const cut = from > 0 ? got.indexOf(10) + 1 : 0; // (the first line is cut short unless this is the start of the file)
      carry = Buffer.from(got.subarray(0, cut));
      const lines = got.subarray(cut).toString("utf8").split("\n");
      for (let i = lines.length - 1; i >= 0 && starts.length < runs; i--) {
        let e: CampEvent;
        try { e = JSON.parse(lines[i]) as CampEvent; } catch { continue; }
        if (!e || typeof e !== "object" || !(e.seq < before)) continue;
        if (e.type === "expedition_start") starts.push({ id: e.id, seq: e.seq });
        else if (e.type === "steer" || e.type === "feedback") tied.push(e); // they name their run by id: kept if it's on this page
        else if (!e.expeditionId && e.type !== "expedition_end") loose.push(e);
      }
    }
  } finally { closeSync(fd); }
  const oldest = starts.at(-1)?.seq ?? 0;
  const ids = new Set(starts.map((s) => s.id));
  const events = [...feedEventsOf(ids), ...tied.filter((e) => ids.has(e.id)), ...loose.filter((e) => e.seq > oldest)].sort((x, y) => x.seq - y.seq);
  return { events, next: starts.length === runs || (from > 0 && starts.length) ? oldest : null };
}

// Once the file is large, move its older half to the archive (camp/archive/feed/, gzipped). Called at start-up and now and then while the
// camp runs (it can stay up for weeks). The new file is written beside the old one and renamed
// into place, so a crash part-way leaves the feed as it was. Returns whether it trimmed.
export function trimFeed(maxBytes = MAX_FILE_BYTES): boolean {
  try {
    if (statSync(FEED_PATH).size <= maxBytes) return false;
    const lines = readFileSync(FEED_PATH, "utf8").split("\n").filter(Boolean);
    const keep = Math.ceil(lines.length / 2);
    archiveText("feed", "feed", lines.slice(0, lines.length - keep).join("\n") + "\n");
    writeAtomic(FEED_PATH, lines.slice(-keep).join("\n") + "\n");
    index = null; // the file was rewritten: the next read indexes it again
    return true;
  } catch { return false; }
}

// ---------- Reading one expedition's events without reading the whole file ----------
// The file only grows (it's rewritten just when it's trimmed, at start-up), so the camp keeps
// where each expedition's lines are, and reads only what was added since it last looked. Opening
// a conversation then reads its own lines, not tens of megabytes of everyone else's.
type FeedIndex = { ino: number; size: number; lines: Map<string, [number, number][]> }; // expedition → [start, end) byte ranges
let index: FeedIndex | null = null;
const EXPEDITION_KEY = /"expeditionId":"([^"\\]+)"/g;
// An expedition's start and end name it as "id": they're written outside the run itself, so
// emit() adds no expeditionId. They belong to it all the same (a page can't place a run's events
// without its start).
const BOUNDARY = /^\{"type":"expedition_(?:start|end)","id":"([^"\\]+)"/;
const CHUNK = 4_000_000;

function feedIndex(): FeedIndex | null {
  let st;
  try { st = statSync(FEED_PATH); } catch { index = null; return null; }
  if (!index || st.ino !== index.ino || st.size < index.size) index = { ino: st.ino, size: 0, lines: new Map() };
  if (st.size === index.size) return index;
  const fd = openSync(FEED_PATH, "r");
  try {
    let pos = index.size, carry = Buffer.alloc(0);
    while (pos < st.size) {
      const buf = Buffer.alloc(Math.min(CHUNK, st.size - pos));
      const got = readSync(fd, buf, 0, buf.length, pos);
      if (got <= 0) break;
      const data = carry.length ? Buffer.concat([carry, buf.subarray(0, got)]) : buf.subarray(0, got);
      const base = pos - carry.length;
      let start = 0;
      for (let nl = data.indexOf(10); nl !== -1; nl = data.indexOf(10, start)) {
        const line = data.toString("utf8", start, nl);
        // Every expedition the line names (a text inside an event can't fake one: its quotes are escaped).
        const named = new Set([...line.matchAll(EXPEDITION_KEY)].map((m) => m[1]));
        const edge = BOUNDARY.exec(line);
        if (edge) named.add(edge[1]);
        for (const id of named) {
          const list = index.lines.get(id) ?? [];
          list.push([base + start, base + nl]);
          index.lines.set(id, list);
        }
        start = nl + 1;
      }
      carry = Buffer.from(data.subarray(start)); // a line still being written waits for next time
      pos += got;
      index.size = base + start;
    }
  } finally { closeSync(fd); }
  return index;
}

// The events of these expeditions, in the order they were written.
export function feedEventsOf(ids: Iterable<string>): CampEvent[] {
  const wanted = new Set(ids);
  const idx = feedIndex();
  if (!idx || !wanted.size) return [];
  const byStart = new Map<number, number>();
  for (const id of wanted) for (const [from, to] of idx.lines.get(id) ?? []) byStart.set(from, to);
  const ranges = [...byStart].sort((a, b) => a[0] - b[0]);
  const out: CampEvent[] = [];
  const fd = openSync(FEED_PATH, "r");
  try {
    for (const [from, to] of ranges) {
      const buf = Buffer.alloc(to - from);
      readSync(fd, buf, 0, buf.length, from);
      try {
        const e = JSON.parse(buf.toString("utf8")) as CampEvent;
        const of = e.expeditionId ?? (e.type === "expedition_start" || e.type === "expedition_end" ? e.id : undefined);
        if (of && wanted.has(of)) out.push(e.expeditionId ? e : { ...e, expeditionId: of });
      } catch { /* a damaged line */ }
    }
  } finally { closeSync(fd); }
  return out;
}

// What the feed recorded of one expedition, as plain text: the plan, who was sent, what they
// said and did. Used to resume a run that was cut off, when there's no final answer to go on.
export function expeditionDigest(id: string, maxChars = 14_000): string {
  const lines: string[] = [];
  const asks = new Map<string, string>();
  for (const e of feedEventsOf([id]) as any[]) {
    const clip = (s: string, n: number) => (String(s).length > n ? String(s).slice(0, n) + "…" : String(s));
    if (e.type === "text") lines.push(`${e.who} said: ${clip(e.text, 1500)}`);
    else if (e.type === "tool") lines.push(`${e.who} used ${e.tool} ${clip(e.input, 160)}`);
    else if (e.type === "file") lines.push(`${e.who} ${e.change} ${e.path}.`);
    else if (e.type === "dispatch") lines.push(`${e.who} was sent on ${a("quest")}.`);
    else if (e.type === "return") lines.push(`${e.who} came back (${e.status}).`);
    else if (e.type === "steer") lines.push(`The user added: ${clip(e.text, 600)}`);
    else if (e.type === "ask") { asks.set(e.id, e.kind); if (e.kind === "plan") lines.push(`Plan submitted:\n${clip(e.body, 2000)}`); }
    else if (e.type === "answered" && asks.get(e.id) === "plan" && askEnd(e) === "you") lines.push(e.answer === "" || /^y$/i.test(e.answer) ? "The user approved that plan." : `The user's answer to the plan: ${e.answer}`);
  }
  const text = lines.join("\n");
  return text.length > maxChars ? "…(earlier steps left out)\n" + text.slice(-maxChars) : text;
}
