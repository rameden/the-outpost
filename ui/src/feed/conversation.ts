// One conversation's view of the feed.
//
// The live feed holds what's running and what the camp server still has in memory. An older
// conversation's runs are read back from the camp's saved feed and turned into the same cards
// by the same reducer, so a conversation looks the same whether it happened a minute or a month ago.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, statusOf } from "../services/api.service.ts";
import type { CampEvent } from "../types/camp.ts";
import { applyEvent, emptyFeed, type ExpNode, type FeedNode, type FeedState } from "./reducer.ts";
import { cardsOf, heldFrom, joinNewest, joinOlder, olderOf, pageOf, PAST_RUNS, startOf, type Held, type Page, type PartAnswer } from "./past.ts";

// What the middle of the page shows: Today (your brief, and where things stand), everything, a
// blank page for a new conversation (optionally filed under a project), one conversation, one
// project's page, or all your projects.
export type View = { kind: "home" } | { kind: "all" } | { kind: "new"; project?: string } | { kind: "conversation"; id: string }
  | { kind: "project"; id: string } | { kind: "projects" } | { kind: "tickets" } | { kind: "slack" } | { kind: "rate" } // rate: every run still to rate, one under another (RatePage.tsx)
  | { kind: "memory"; tab?: MemoryTab; member?: string; page?: string } // Memory: one place's memory (a crew member's, yours, a project's), the map, or the wiki; a wiki page being read
  | { kind: "activity"; tab?: ActivityTab }; // Activity: usage, stats, scheduled jobs, inbox
// A page's key, for what the message box keeps for it (the draft, what's attached).
export const draftKeyOf = (view: View) => view.kind === "conversation" ? `c:${view.id}` : view.kind === "new" ? `new:${view.project ?? ""}` : view.kind === "project" ? `p:${view.id}` : view.kind;
export const MEMORY_TABS = ["member", "map", "wiki"] as const;
export type MemoryTab = (typeof MEMORY_TABS)[number];
// Memory → By member names a place by a short key: a crew member's id, "you" for About you, or a
// project's own where ("project:<id>"). These turn a place's where into that key and back.
export const memoryKey = (where: string) => where.startsWith("agent:") ? where.slice(6) : where === "about" ? "you" : where;
export const memoryWhere = (key: string) => key === "you" ? "about" : key.includes(":") ? key : `agent:${key}`;
export const ACTIVITY_TABS = ["inbox", "pulls", "usage", "stats", "unasked", "jobs"] as const;
export type ActivityTab = (typeof ACTIVITY_TABS)[number];

// The project worth suggesting as your default, while there's none: the one at least
// SUGGEST_AT of your conversations are in, if that's at least half of all of them.
export const SUGGEST_AT = 5;
export function suggestedDefault(history: { conversations: { project: string }[]; defaultProject?: string } | undefined): string | undefined {
  if (!history || history.defaultProject) return undefined;
  const counts = new Map<string, number>();
  for (const c of history.conversations) if (c.project !== "general") counts.set(c.project, (counts.get(c.project) ?? 0) + 1);
  const [top, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  return top && n! >= SUGGEST_AT && n! * 2 >= history.conversations.length ? top : undefined;
}

export function parseView(saved: string | null): View {
  try {
    const v = JSON.parse(saved ?? "") as View;
    if (v?.kind === "all") return { kind: "all" };
    if (v?.kind === "new") return { kind: "new" };
    if (v?.kind === "home") return { kind: "home" };
    if (v?.kind === "projects") return { kind: "projects" };
    if (v?.kind === "rate" || v?.kind === "slack") return { kind: v.kind };
    // "releases": the Release notes page, which is the star chart's drawer now (hub/ReleaseNotes.tsx); it lands on Today.
    if (v?.kind === "tickets" || (v?.kind as string) === "jira") return { kind: "tickets" }; // "jira": the page before it held the Outpost's own tickets too
    if ((v?.kind as string) === "wiki" || v?.kind === "memory") { // "wiki": the page before Memory held the wiki alone
      const m = v as { tab?: unknown; member?: unknown; page?: unknown };
      return { kind: "memory", ...(MEMORY_TABS.includes(m.tab as MemoryTab) ? { tab: m.tab as MemoryTab } : {}), ...(typeof m.member === "string" ? { member: m.member } : {}), ...(typeof m.page === "string" ? { page: m.page } : {}) };
    }
    if (v?.kind === "activity") return { kind: "activity", ...(ACTIVITY_TABS.includes(v.tab as ActivityTab) ? { tab: v.tab as ActivityTab } : {}) };
    if ((v?.kind === "conversation" || v?.kind === "project") && typeof v.id === "string") return { kind: v.kind, id: v.id };
  } catch { /* nothing saved */ }
  return { kind: "home" }; // the page the camp opens on
}

// Saved events → feed cards. They're renumbered far above the live feed's numbers, so a card
// read back from history never shares an id with a live one.
export function cardsFrom(events: CampEvent[]): FeedNode[] {
  return events.reduce((s, e, i) => applyEvent(s, { ...e, seq: 1_000_000_000 + i }), emptyFeed).items;
}

// A conversation's earlier runs, read back from the camp. Loading, loaded (which may be empty) and
// failed are kept apart: a read that failed is never shown as a conversation with nothing in it.
// A failure that may pass (the camp restarting, a dropped connection, a server error) is tried again
// a few times, waiting longer each time, before it's said; a 404 means the conversation is gone, and
// isn't tried again. Switching to another conversation drops the read under way, and an answer that
// comes in late for the one you left is ignored. again: change it to read the conversation afresh
// (App bumps it when the page reconnects after a gap, so runs that finished meanwhile show as done).
//
// A long conversation is read a part at a time (past.ts): its newest runs when it opens, and the
// runs before those as you ask for them. Opening it again starts from the newest part; reading it
// afresh keeps the older runs you'd loaded where it can. When an older page doesn't fit what's
// held (the conversation's runs have moved), the conversation is read again from its newest runs.
export type PastState = "loading" | "loaded" | "failed" | "gone";
// Reading the runs before the ones held: how it's going, and the way to ask. load(ahead): `ahead`
// is called just before the cards change, so whoever draws them can note where the reader is and
// keep them there. (How many runs aren't shown is the page's to say: pageFor, below.)
export type MoreRuns = { state: "idle" | "loading" | "failed"; load: (ahead?: () => void) => void };
export type Past = {
  items: FeedNode[]; state: PastState; error?: string; retry: () => void;
  held?: Held | null;   // what `items` were made from (past.ts). Null: nothing has been read
  more?: MoreRuns;      // none: what's held reaches the conversation's first run
  inRepo?: boolean;     // one of its runs, here or not, had a repository to work in (worksInRepo in reducer.ts)
};
export const PAST_BACKOFF_MS = [1000, 2000, 4000]; // the waits before each try after the first
const transient = (e: unknown) => { const s = statusOf(e); return s === undefined || s === 0 || s === 408 || s === 429 || s >= 500; };
const partUrl = (thread: string, before?: string) =>
  `/api/conversation?id=${encodeURIComponent(thread)}&last=${PAST_RUNS}${before ? `&before=${encodeURIComponent(before)}` : ""}`;
// over: what's held doesn't fit the conversation any more and it's being read again from its newest
// runs. The cards stay, with what they were made from, until the new answer is in.
type Read = { thread: string; key: string; held: Held | null; items: FeedNode[]; state: PastState; error?: string; over?: boolean };
export function usePast(thread: string | null, again = 0): Past {
  const [read, setRead] = useState<Read | null>(null);
  const [tries, setTries] = useState(0); // bumped by Try again: reads the conversation afresh
  // How Load older is going, by conversation: one's page may be on its way when another's is asked for.
  const [more, setMore] = useState<Readonly<Record<string, MoreRuns["state"]>>>({});
  const asking = useRef(new Set<string>()); // the conversations an older page is being read for
  const latest = useRef({ read, thread }); // what's held and the conversation on screen, as of the last draw
  latest.current = { read, thread };
  const key = `${tries}:${again}`;
  useEffect(() => {
    if (!thread) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      api<PartAnswer>(partUrl(thread))
        .then((r) => {
          if (!current) return;
          if (!asking.current.has(thread)) setMore((was) => { if (!(thread in was)) return was; const { [thread]: _, ...rest } = was; return rest; }); // an older page that failed before this read is old news
          setRead((was) => {
            const mine = was?.thread === thread ? was : null;
            const held = joinNewest(mine && !mine.over ? mine.held : null, heldFrom(r));
            return { thread, key, held, items: cardsOf(held, mine?.items), state: "loaded" };
          });
        })
        .catch((e: unknown) => {
          if (!current) return;
          if (statusOf(e) === 404) return setRead({ thread, key, held: null, items: NONE, state: "gone" });
          if (transient(e) && n < PAST_BACKOFF_MS.length) { timer = setTimeout(() => attempt(n + 1), PAST_BACKOFF_MS[n]); return; }
          setRead({ thread, key, held: null, items: NONE, state: "failed", error: e instanceof Error ? e.message : String(e) });
        });
    };
    attempt(0);
    return () => { current = false; clearTimeout(timer); };
  }, [thread, key]);
  const retry = useCallback(() => setTries((n) => n + 1), []);
  // While this conversation is read again, what was read before stays on screen until the new answer is in.
  const mine = read && read.thread === thread ? read : null;
  const fresh = mine?.key === key;
  const held = mine?.held ?? null;
  const cursor = mine?.over ? undefined : olderOf(held)?.before;
  const startOver = useCallback((of: string) => {
    setRead((cur) => (cur?.thread === of && cur.held ? { ...cur, over: true } : cur));
    setTries((n) => n + 1);
  }, []);
  const went = useCallback((of: string, state: MoreRuns["state"]) => setMore((was) => {
    if ((was[of] ?? "idle") === state) return was;
    const { [of]: _, ...rest } = was;
    return state === "idle" ? rest : { ...rest, [of]: state };
  }), []);
  const load = useCallback((ahead?: () => void) => {
    if (!thread || !cursor || asking.current.has(thread)) return;
    asking.current.add(thread);
    went(thread, "loading");
    api<PartAnswer>(partUrl(thread, cursor))
      .then((r) => {
        went(thread, "idle");
        const page = heldFrom(r);
        // Joined on what's held now: the cards only change when the page fits.
        const { read: was, thread: shown } = latest.current;
        if (was?.thread !== thread || !was.held || was.over) return; // you've left, or it's being read again
        const joined = joinOlder(was.held, page, cursor);
        if (!joined) return startOver(thread);
        if (shown === thread) ahead?.();
        setRead((cur) => (cur === was ? { ...was, held: joined, items: cardsOf(joined, was.items) } : cur));
      })
      .catch((e: unknown) => {
        // The run asked before isn't in the conversation any more (the camp filed it elsewhere).
        if (statusOf(e) === 404) { went(thread, "idle"); startOver(thread); return; }
        went(thread, "failed");
      })
      .finally(() => { asking.current.delete(thread); });
  }, [thread, cursor, startOver, went]);
  const moreState = mine?.over ? "loading" : (thread && more[thread]) || "idle";
  const older = useMemo<MoreRuns | undefined>(() => (cursor || mine?.over ? { state: moreState, load } : undefined), [cursor, mine?.over, moreState, load]);
  return useMemo(() => ({ items: mine?.items ?? NONE, state: fresh ? mine!.state : "loading", error: fresh ? mine!.error : undefined, retry, held, more: older, inRepo: !!held?.inRepo }),
    [mine, fresh, retry, older, held]);
}
const NONE: FeedNode[] = [];

const isRun = (n: FeedNode): n is ExpNode => n.kind === "exp";

// The cards to show: a conversation's earlier runs from history, with whatever of it is in the live
// feed (a run that's in both is shown live, since that copy keeps updating), in the order and with
// the places past.ts's pageOf gives them. above, older and runs are that account, for the cards
// that are here.
//
// held: what `past` was made from. Null: nothing has been read. Left out (by a caller that knows
// nothing of parts): `past` is the whole conversation up to the live runs.
//
// The live feed is a new list every time anything streams in, in any conversation. A card nothing
// happened to keeps its identity, though, so when this conversation's cards are the very same ones
// as last time the very same answer is handed back: the page showing it isn't worked out again (and
// doesn't say "New messages") because a reply is coming in somewhere else.
export type OnPage = Page & { items: FeedNode[] };
const lastPages = new Map<string, { past: FeedNode[]; held: Held | null | undefined; mine: ExpNode[]; out: OnPage }>();
const sameCards = (a: FeedNode[], b: FeedNode[]) => a.length === b.length && a.every((n, i) => n === b[i]);
const wholeOf = (past: FeedNode[]): Held => {
  const runs = past.filter(isRun).map((n, at) => ({ id: n.expId, at, events: [], started: startOf(n.time) }));
  return { runs, total: runs.length, inRepo: false };
};
export function pageFor(thread: string, live: FeedNode[], past: FeedNode[], held?: Held | null): OnPage {
  const mine = live.filter((n): n is ExpNode => isRun(n) && n.thread === thread);
  const last = lastPages.get(thread);
  if (last && last.past === past && last.held === held && sameCards(last.mine, mine)) return last.out;
  const page = pageOf(held !== undefined ? held : past.length ? wholeOf(past) : null, mine.map((n) => ({ id: n.expId, ended: !!n.end, started: startOf(n.time) })));
  const card = new Map<string, ExpNode>();
  for (const n of past) if (isRun(n)) card.set(n.expId, n);
  for (const n of mine) card.set(n.expId, n);
  const out: OnPage = { items: [], runs: [], above: 0, older: page.older };
  page.runs.forEach((r, i) => {
    const n = card.get(r.id);
    if (!n) return; // held, with nothing recorded of it to draw
    if (i < page.above) out.above++;
    out.runs.push(r);
    out.items.push(n);
  });
  lastPages.delete(thread); // kept newest last, and only a few: one per conversation on screen is all that's needed
  lastPages.set(thread, { past, held, mine, out });
  if (lastPages.size > 8) lastPages.delete(lastPages.keys().next().value!);
  return out;
}
export function cardsFor(view: View, live: FeedNode[], past: FeedNode[], held?: Held | null): FeedNode[] {
  if (view.kind === "all") return live;
  if (view.kind !== "conversation") return NONE;
  return pageFor(view.id, live, past, held).items;
}

// The newest run of a conversation that's in the live feed (what a reply should follow).
export function latestLiveRun(live: FeedNode[], thread: string): string | undefined {
  for (let i = live.length - 1; i >= 0; i--) {
    const n = live[i];
    if (isRun(n) && n.thread === thread) return n.expId;
  }
  return undefined;
}

// What's happening in each conversation right now, for the sidebar: is something running in it,
// and how many decisions are waiting on you.
//
// The feed changes many times a second while an answer is being written, and almost none of
// those changes touch this. So when the answer comes out the same as last time, the very same
// object is handed back: whatever reads it (the whole page does) isn't drawn again for nothing.
export type Activity = Record<string, { running: boolean; needs: number }>;
let memo: { items: FeedNode[]; asks: FeedState["asks"]; out: Activity } | null = null;
function sameActivity(a: Activity, b: Activity): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => !!b[k] && a[k].running === b[k].running && a[k].needs === b[k].needs);
}
export function activityOf(s: FeedState): Activity {
  if (memo && memo.items === s.items && memo.asks === s.asks) return memo.out;
  let out: Activity = {};
  const threadOf = new Map<string, string>();
  for (const n of s.items) {
    if (!isRun(n) || !n.thread) continue;
    threadOf.set(n.expId, n.thread);
    if (!n.end) (out[n.thread] ??= { running: false, needs: 0 }).running = true;
  }
  for (const a of s.asks) {
    const thread = a.expId ? threadOf.get(a.expId) : undefined;
    if (thread) (out[thread] ??= { running: false, needs: 0 }).needs++;
  }
  if (memo && sameActivity(memo.out, out)) out = memo.out;
  memo = { items: s.items, asks: s.asks, out };
  return out;
}
