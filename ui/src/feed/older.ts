// Older runs, read back on demand. The live feed lets its oldest finished cards go to bound the
// page's memory (trimFeed in reducer.ts) and remembers where they were (FeedState.older); "Load
// older" reads them back from the camp's saved feed a page at a time (GET /api/feed/before), and
// turns them into the same cards with the same reducer.
//
// What's read back is kept as the camp's own events, merged by seq, so a page read twice, or a
// stretch read again, never shows a run twice. It's bounded too: past OLDER_KEEP_RUNS runs the
// oldest are let go again, and Load older reads them once more if asked.
//
// While older runs are shown, the live feed goes on letting cards go as new runs finish: the
// stretch between what was read and where the live feed now starts is read in as well (top), so
// nothing goes missing between the two.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../services/api.service.ts";
import type { CampEvent } from "../types/camp.ts";
import { applyEvent, emptyFeed, type FeedNode } from "./reducer.ts";

export const OLDER_PAGE_RUNS = 20;    // runs read per Load older
export const OLDER_KEEP_RUNS = 200;   // runs read back that are kept at most
const OLDER_BASE = 2_000_000_000;     // read-back cards are numbered far above the live feed's (and usePast's), so no id is shared

// What the camp answers: the events of a page of runs, and where the page before it starts (null: nothing older).
export type OlderPage = { events: CampEvent[]; next: number | null };
// What's been read back: its events in order, where to read on from, and the live cursor it reaches up to.
// full: it holds as many runs as it keeps, so going further back would only let go of what was just read.
export type Older = { events: CampEvent[]; next: number | null; top: number; full: boolean };

const runOf = (e: CampEvent): string | undefined =>
  e.expeditionId ?? (e.type === "expedition_start" || e.type === "expedition_end" || e.type === "steer" || e.type === "feedback" ? e.id : undefined);

// Add a page. back: it was read going further back (next moves to it); otherwise it filled in
// the stretch up to the live feed (next stays). top: the live cursor what's read now reaches.
export function addPage(have: Older | null, page: OlderPage, at: { top: number; back: boolean }, keepRuns = OLDER_KEEP_RUNS): Older {
  const bySeq = new Map<number, CampEvent>();
  for (const e of have?.events ?? []) bySeq.set(e.seq, e);
  for (const e of page.events) bySeq.set(e.seq, e);
  let events = [...bySeq.values()].sort((x, y) => x.seq - y.seq);
  let next = at.back || !have ? page.next : have.next;
  const starts = events.filter((e): e is Extract<CampEvent, { type: "expedition_start" }> => e.type === "expedition_start");
  if (starts.length > keepRuns) {
    const cut = starts[starts.length - keepRuns].seq;
    const gone = new Set(starts.slice(0, starts.length - keepRuns).map((e) => e.id));
    events = events.filter((e) => e.seq >= cut && !gone.has(runOf(e) ?? ""));
    next = cut;
  }
  return { events, next, top: Math.max(have?.top ?? 0, at.top), full: starts.length >= keepRuns };
}

export function olderCards(events: readonly CampEvent[]): FeedNode[] {
  return events.reduce((s, e) => applyEvent(s, { ...e, seq: OLDER_BASE + e.seq }), emptyFeed).items;
}

const NONE: FeedNode[] = [];
const ask = (before: number) => api<OlderPage>(`/api/feed/before?before=${before}&runs=${OLDER_PAGE_RUNS}`);

// cursor: the live feed's FeedState.older (undefined: it has let nothing go). on: the view shows
// it (everything); off, what was read is let go.
export function useOlder(cursor: number | undefined, on: boolean) {
  const [older, setOlder] = useState<Older | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const busy = useRef(false);
  const live = on && cursor !== undefined;
  useEffect(() => { if (!live) { setOlder(null); setState("idle"); } }, [live]);

  const load = useCallback(() => {
    const before = older ? older.next : cursor;
    if (before == null || cursor === undefined || busy.current) return;
    busy.current = true;
    setState("loading");
    ask(before)
      .then((p) => { setOlder((h) => addPage(h, p, { top: cursor, back: true })); setState("idle"); })
      .catch(() => setState("failed"))
      .finally(() => { busy.current = false; });
  }, [older, cursor]);

  // More cards were let go since: read in the stretch up to the live feed, all of it before showing it.
  const top = older?.top;
  useEffect(() => {
    if (top === undefined || cursor === undefined || cursor <= top) return;
    let current = true;
    const pages: OlderPage[] = [];
    const fill = (before: number): Promise<void> => ask(before).then((p) => {
      if (!current) return;
      pages.push(p);
      if (p.next !== null && p.next > top) return fill(p.next);
      setOlder((h) => h && pages.reduce<Older>((o, pg) => addPage(o, pg, { top: cursor, back: false }), h));
    });
    fill(cursor).catch(() => { /* tried again when the live feed lets the next card go */ });
    return () => { current = false; };
  }, [cursor, top]);

  const cards = useMemo(() => (older ? olderCards(older.events) : NONE), [older]);
  const more = live && (older ? older.next !== null && !older.full : true);
  return { cards, more, full: live && !!older?.full, state, load };
}
