// The part of an open conversation the page holds. A long conversation isn't read whole: the camp
// sends its newest runs (GET /api/conversation?last=), and the runs before those a page at a time
// as you ask for them ("Load older", &before=). What's read is kept by run, each whole, with where
// it sits in the conversation, so a page read twice or a run sent again never shows twice.
//
// Most of what's held is one unbroken stretch that ends at the conversation's newest run (the
// tail). An earlier run that's still going or waiting on you comes with the newest part however
// old it is: it's held apart, above the line that says how many runs aren't shown, until Load
// older reaches it. What the page shows of all this, with the live feed's runs, is pageOf below.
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
// inRepo: one of the conversation's runs, sent or not, had a repository to work in (src/shared/inrepo.ts).
export type PartAnswer = { events?: CampEvent[]; runs?: PartRun[]; total?: number; inRepo?: boolean };
// started: when it began, as its first event says (ms).
export type HeldRun = PartRun & { events: CampEvent[]; started?: number };
export const startOf = (time: string | undefined): number | undefined => { const at = Date.parse(time ?? ""); return Number.isNaN(at) ? undefined : at; };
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
  const runs = listed.map((r) => { const events = byRun.get(r.id) ?? []; return { ...r, events, started: startOf(events[0]?.time) }; }).sort((a, b) => a.at - b.at);
  return { runs, total: answer.total ?? runs.length, inRepo: !!answer.inRepo };
}

// Where the tail starts in `runs`: the first of the unbroken stretch that ends at the last run held.
export function tailStart(runs: readonly PartRun[]): number {
  let i = runs.length - 1;
  while (i > 0 && runs[i - 1].at === runs[i].at - 1) i--;
  return Math.max(0, i);
}

// ---------- What's on the page ----------
// The one account of the runs on the page, which the cards, the line that says how many runs
// aren't shown, and Edit all go by. It's worked out from what's held and what the live feed has of
// the conversation, since the two are filled apart: the live feed can hold runs the held part
// doesn't reach back to (the camp replays its last events to a page that connects, and a tab kept
// open keeps the runs it saw).
//
// What's held says where each of its runs sits. A live run that isn't held sits before or after the
// tail: after it when it began after the tail's newest run did (it started since the read), and
// before it otherwise, since the tail has no holes. (Where the starts don't say, by where the live
// feed has it: after every run of the tail, or not.) One that's older and finished is left out
// while there are older runs to load: where it sits among them isn't known, and Load older brings
// it with its place. One that's older and still going is shown above the line.
//
// prev: the run before it in the conversation. Null: the camp said it's the first. Undefined: the
// page can't say (nothing has been read yet, or the run is older than what's held), and nothing
// may be forked from a guess. skipped: the runs between it and the run shown before it that aren't
// on the page.
export type PageRun = { id: string; prev: string | null | undefined; skipped: number };
export type Page = {
  runs: PageRun[];  // oldest first
  above: number;    // how many of them go above the line: older than the runs not shown
  older: { before: string; runs: number } | null; // the runs not shown: how many, and the run to ask before
};
export type LiveRun = { id: string; ended: boolean; started?: number };
export function pageOf(held: Held | null, live: readonly LiveRun[]): Page {
  // Nothing read yet (or the read failed): the live runs as they come, the first of them after who knows what.
  if (!held) return { runs: live.map((r, i) => ({ id: r.id, prev: i > 0 ? live[i - 1].id : undefined, skipped: 0 })), above: 0, older: null };
  const from = tailStart(held.runs);
  const first = held.runs[from] as HeldRun | undefined;
  const more = !!first && first.at > 0;
  const isHeld = new Set(held.runs.map((r) => r.id));
  const inTail = new Set(held.runs.slice(from).map((r) => r.id));
  let lastOfTail = -1;
  live.forEach((r, i) => { if (inTail.has(r.id)) lastOfTail = i; });
  const newest = held.runs[held.runs.length - 1]?.started;
  const since = (r: LiveRun, i: number) => (r.started !== undefined && newest !== undefined && r.started !== newest ? r.started > newest : i > lastOfTail);
  const runs: PageRun[] = [];
  const place = (r: HeldRun, i: number): PageRun => {
    const before = i > 0 ? held.runs[i - 1] : undefined;
    return { id: r.id, prev: r.at === 0 ? null : before?.at === r.at - 1 ? before.id : r.prev, skipped: r.at - (before?.at ?? -1) - 1 };
  };
  held.runs.slice(0, from).forEach((r, i) => runs.push(place(r, i)));
  live.forEach((r, i) => {
    if (!isHeld.has(r.id) && !since(r, i) && !(more && r.ended)) runs.push({ id: r.id, prev: undefined, skipped: 0 });
  });
  const above = runs.length;
  held.runs.slice(from).forEach((r, i) => runs.push(place(r, from + i)));
  live.forEach((r, i) => {
    if (isHeld.has(r.id) || !since(r, i)) return;
    // The first run since the read follows the newest one read; with none read, the camp had none.
    runs.push({ id: r.id, prev: runs.length > above ? runs[runs.length - 1].id : above ? undefined : null, skipped: 0 });
  });
  const unshown = more ? first!.at - above : 0;
  return { runs, above, older: unshown > 0 ? { before: first!.id, runs: unshown } : null };
}

// The runs older than the tail, going by what's held alone: how many, and the run to ask before.
// Null: the tail reaches the conversation's first run (or nothing is held).
export const olderOf = (held: Held | null): Page["older"] => pageOf(held, []).older;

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
// with nothing in it doesn't fit either: it was asked for because there were runs before `before`.
export function joinOlder(have: Held, page: Held, before: string): Held | null {
  const first = have.runs[tailStart(have.runs)];
  const last = page.runs[page.runs.length - 1];
  if (!first || first.id !== before || !last) return null;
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
