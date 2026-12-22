// The part of an open conversation the page holds. A long conversation isn't read whole: the camp
// sends its newest runs (GET /api/conversation?last=), and the runs before those a page at a time
// as you ask for them ("Load older", &before=). What's read is kept by run, each whole, with where
// it sits in the conversation, so a page read twice or a run sent again never shows twice.
//
// Most of what's held is one unbroken stretch that ends at the conversation's newest run (the
// tail). An earlier run that's still going or waiting on you comes with the newest part however
// old it is: it's held apart, above the line that says how many runs aren't shown, until Load
// older reaches it.
//
// A camp from before parts answers with every event and says nothing of runs: that reads as the
// whole conversation, with nothing older to load.

import type { CampEvent } from "../types/camp.ts";
import { applyEvent, emptyFeed, type FeedNode } from "./reducer.ts";

export const PAST_RUNS = 30; // runs asked for at a time: the newest when a conversation opens, and each Load older

// at: where the run sits in the conversation (0: its first). prev: the run before it, when that
// one didn't come with it.
export type PartRun = { id: string; at: number; prev?: string };
// What the camp answers. runs, total and inRepo come with a part only.
// inRepo: one of the conversation's runs, sent or not, worked in a worktree (see worksInRepo in reducer.ts).
export type PartAnswer = { events?: CampEvent[]; runs?: PartRun[]; total?: number; inRepo?: boolean };
export type HeldRun = PartRun & { events: CampEvent[] };
// runs: oldest first. total: how many runs the conversation has, as last heard.
export type Held = { runs: HeldRun[]; total: number; inRepo: boolean };

const runOf = (e: CampEvent): string | undefined =>
  e.expeditionId ?? (e.type === "expedition_start" || e.type === "expedition_end" ? e.id : undefined);

// An answer, by run. Events of a run the answer doesn't list are left out (there are none, unless the camp changes).
export function heldFrom(answer: PartAnswer): Held {
  const byRun = new Map<string, CampEvent[]>();
  for (const e of answer.events ?? []) {
    const id = runOf(e);
    if (id === undefined) continue;
    const list = byRun.get(id);
    if (list) list.push(e); else byRun.set(id, [e]);
  }
  const listed = answer.runs ?? [...byRun.keys()].map((id, at) => ({ id, at }));
  const runs = listed.map((r) => ({ ...r, events: byRun.get(r.id) ?? [] })).sort((a, b) => a.at - b.at);
  return { runs, total: answer.total ?? runs.length, inRepo: !!answer.inRepo };
}

// Where the tail starts in `runs`: the first of the unbroken stretch that ends at the last run held.
export function tailStart(runs: readonly PartRun[]): number {
  let i = runs.length - 1;
  while (i > 0 && runs[i - 1].at === runs[i].at - 1) i--;
  return Math.max(0, i);
}

// What isn't on the page: the run to ask before, and how many runs are older than the tail and not
// held. Null: the tail reaches the conversation's first run (or nothing is held).
export function olderOf(held: Held | null): { before: string; runs: number } | null {
  if (!held?.runs.length) return null;
  const from = tailStart(held.runs);
  const first = held.runs[from];
  return first.at > 0 ? { before: first.id, runs: first.at - from } : null;
}

// The runs held apart from the tail (see the top of this file).
export function apartOf(held: Held | null): ReadonlySet<string> {
  return new Set(held ? held.runs.slice(0, tailStart(held.runs)).map((r) => r.id) : []);
}

// For a run whose own predecessor isn't held: the run before it (what a changed message is forked
// from), and how many runs lie between it and the held run before it.
export type Gap = { run: string; skipped: number };
export function gapsOf(held: Held | null): ReadonlyMap<string, Gap> {
  const out = new Map<string, Gap>();
  held?.runs.forEach((r, i) => {
    const before = i > 0 ? held.runs[i - 1].at : -1;
    if (r.prev && r.at - before > 1) out.set(r.id, { run: r.prev, skipped: r.at - before - 1 });
  });
  return out;
}

const ended = (r: HeldRun) => r.events.some((e) => e.type === "expedition_end");

// The newest part, read again (the page reconnected after a gap), joined to what was held. The
// fresh copy of a run wins. Older runs loaded before are kept when the fresh part reaches back to
// them and they had all finished when they were read: one that was still going may have ended
// since, with nothing here to say so, so then the page starts again from the newest part. A run
// that was held apart goes unless the camp sent it again (it does while it's still waiting).
//
// Places are only good within one answer: a run can leave a conversation (the camp files it under
// another), and every run after it moves up one. So what's kept has to agree with the fresh part by
// name too: a run in both sits at the same place, and the run before the fresh part is the last one kept.
export function joinNewest(have: Held | null, fresh: Held): Held {
  if (!have?.runs.length || !fresh.runs.length) return fresh;
  const first = fresh.runs[tailStart(fresh.runs)];
  const sent = new Map(fresh.runs.map((r) => [r.id, r.at]));
  if (have.runs.some((r) => sent.has(r.id) && sent.get(r.id) !== r.at)) return fresh;
  const kept = have.runs.slice(tailStart(have.runs)).filter((r) => r.at < first.at && !sent.has(r.id));
  const last = kept[kept.length - 1];
  if (!last || last.at !== first.at - 1 || (first.prev !== undefined && first.prev !== last.id) || !kept.every(ended)) return fresh;
  return { runs: [...kept, ...fresh.runs].sort((a, b) => a.at - b.at), total: fresh.total, inRepo: fresh.inRepo || have.inRepo };
}

// A page of older runs, joined on: the runs just before `before`, the run that was asked before.
// Null: it doesn't fit what's held any more (what's held was read again while the page was on its
// way, or the conversation's runs have moved), so the conversation has to be read again. A page
// with nothing in it changes nothing.
export function joinOlder(have: Held, page: Held, before: string): Held | null {
  const first = have.runs[tailStart(have.runs)];
  if (!first || first.id !== before) return null;
  if (!page.runs.length) return have;
  const last = page.runs[page.runs.length - 1];
  if (last.at !== first.at - 1 || (first.prev !== undefined && first.prev !== last.id)) return null;
  // A run held apart that the page reaches is in the page now; one older still stays apart.
  const sent = new Set(page.runs.map((r) => r.id));
  return { runs: [...have.runs.filter((r) => !sent.has(r.id)), ...page.runs].sort((a, b) => a.at - b.at), total: page.total, inRepo: have.inRepo || page.inRepo };
}

// Held runs → feed cards, by the same reducer as the live feed, in one pass: a later run settles
// what an earlier one left open (a next step it offered, choices it gave), so the runs can't be
// turned into cards one at a time.
//
// Each event is numbered by its run's place and its own place in the run, far above the live
// feed's numbers: a card keeps its id when older runs are joined on above it, and never shares one
// with a live card. had: the cards as they were. A card that comes out the same is handed back as
// the very same one, so joining a page on doesn't draw the rows already there again.
const PAST_BASE = 1_000_000_000;
const RUN_SPAN = 1_000_000;
const texts = new WeakMap<FeedNode, string>(); // a card is never changed in place, so it's written out once
const textOf = (n: FeedNode) => { let t = texts.get(n); if (t === undefined) { t = JSON.stringify(n); texts.set(n, t); } return t; };
export function cardsOf(held: Held, had: readonly FeedNode[] = []): FeedNode[] {
  let s = emptyFeed;
  for (const r of held.runs) r.events.forEach((e, i) => { s = applyEvent(s, { ...e, seq: PAST_BASE + r.at * RUN_SPAN + Math.min(i, RUN_SPAN - 1) }); });
  if (!had.length) return s.items;
  const before = new Map(had.map((n) => [n.id, n]));
  return s.items.map((n) => { const was = before.get(n.id); return was && textOf(was) === textOf(n) ? was : n; });
}
