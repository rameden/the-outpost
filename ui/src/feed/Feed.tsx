// The live feed, as a back and forth: each run is what you asked (a message on the right) and the
// crew's answer under it (on the left: its quests, the crew's messages and tool calls, and any
// approvals waiting inside it). Several can be running at once.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { crewNow, cx, handleFor, leadName, nameNow, plural } from "../utils/format.ts";
import { Button, Chip, EmptyState, LinkButton, Pill } from "../parts/parts.tsx";
import { OutpostSystem } from "../components/OutpostSystem.tsx";
import { motionOK } from "../utils/motion.ts";
import { MergedWork } from "./context/MergedWork.tsx";
import { StopInBox } from "./context/StopInBox.tsx";
import { Resend, type ResendFrom } from "./context/Resend.tsx";
import { pageFor, type Past, type View } from "./conversation.ts";
import { worksInRepo, type FeedNode } from "./reducer.ts";
import { WorksInRepo } from "./context/WorksInRepo.tsx";
import { FindingsNow } from "./context/FindingsNow.tsx";
import { useHandled } from "../stores/findings.store.ts";
import { useFeed, type FeedStore } from "./store.ts";
import { OLDER_KEEP_RUNS, useOlder } from "./older.ts";
import { Nodes, type OnReply } from "./Nodes.tsx";
import { arrivals, findingsNow, messageIds, reviewsIn, runningIn, type Arrival, type FindingNow } from "./findingsDock.ts";

import { w, a as an } from "../utils/words.ts";
// Also what Today offers a newcomer to try (components/Home.tsx).
export const examples = () => [
  `Have the ${nameNow("Scout")} look into how other agent harnesses handle memory, then the ${nameNow("Scribe")} write it up as a short doc.`,
  `Every weekday at 08:00, summarize anything new in the ${w("camp")} wiki's notes.`,
  `@${handleFor("scout")} What's new in agent memory research this month?`,
];

// Outside a project a blank page is a plain chat with a model; the crew comes in with an @.
const plainExamples = () => [
  "Explain the difference between a rebase and a merge, and when I'd want each.",
  `@${handleFor("scout")} What's new in agent memory research this month?`,
  `@${handleFor("quartermaster")} Have the ${nameNow("Scout")} look into how other agent harnesses handle memory, then the ${nameNow("Scribe")} write it up as a short doc.`,
];

// Who circles the sun on a blank page: everyone in the camp's crew but the Quartermaster, who is the
// sun. Before the crew has loaded there is nobody to list, and the drawing falls back to the camp's own four.
function inRotation() {
  const crew = crewNow().filter((c) => c.id !== "quartermaster");
  return crew.length ? crew : undefined;
}

// Narrow (the same width as the stacked layout in styles/responsive.css): the page scrolls, and the thread
// grows to its full height inside it.
const paged = () => typeof matchMedia === "function" && matchMedia("(max-width: 860px)").matches;
// How far the thread's last line is below the bottom of what you can see. (On the page, the
// message box sticks to the window's foot over it: its height, --dock-h, is counted as hidden.)
// How far down the thread is scrolled (the page, when it's the page that scrolls).
const scrolledTo = (el: HTMLElement) => (paged() ? window.scrollY : el.scrollTop);
const leftBelow = (el: HTMLElement) => paged()
  ? el.getBoundingClientRect().bottom - window.innerHeight + (parseFloat(getComputedStyle(el).getPropertyValue("--dock-h")) || 0)
  : el.scrollHeight - el.scrollTop - el.clientHeight;

// The runs' cards in the thread, top to bottom (Nodes.tsx names each by its run).
const cardsIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>("article.exp[data-id]")];

const EVERYTHING: View = { kind: "all" };
const QUIET_MS = 1000; // how long the thread isn't read out for, as older runs go into it
const NO_PAST: FeedNode[] = [];
const NO_MERGED: ReadonlySet<string> = new Set();

// view: everything (the default), a blank page for a new conversation, or one conversation.
// past: that conversation's earlier runs, read back from history; reading: how that read is going
// (still loading, loaded, failed, or the conversation is gone). waiting: a line for a blank page.
// plain: a blank page outside any project, where a message is a plain chat with a model.
// stopInBox: the run whose Stop is the message box's button.
// project: the conversation's project (a changed first message starts a new conversation there).
export function Feed({ store, onReply, onExample, view = EVERYTHING, past = NO_PAST, reading, waiting, plain, stopInBox, project, merged = NO_MERGED }: {
  store: FeedStore; onReply: OnReply; onExample: (text: string) => void; view?: View; past?: FeedNode[]; reading?: Omit<Past, "items">; waiting?: string; plain?: boolean; stopInBox?: string;
  project?: string;
  merged?: ReadonlySet<string>; // worktrees (by path) whose pull request is merged
}) {
  const live = useFeed(store, (s) => s.items);
  const cursor = useFeed(store, (s) => s.older);
  // In a conversation the strip under its title has the worktree's steps, so a run's own box doesn't repeat them.
  const mergedWork = useMemo(() => ({ paths: merged, strip: view.kind === "conversation" }), [merged, view.kind]);
  // Everything: the live feed, under any older runs read back from history (a run in both is shown live).
  const older = useOlder(cursor, view.kind === "all");
  // A conversation: the runs on its page, in order, with where each sits in it (pageFor).
  const held = reading?.held;
  const page = useMemo(() => (view.kind === "conversation" ? pageFor(view.id, live, past, held) : null), [view, live, past, held]);
  const items = useMemo(() => {
    if (page) return page.items;
    if (view.kind !== "all") return NO_PAST;
    if (!older.cards.length) return live;
    const here = new Set(live.flatMap((n) => (n.kind === "exp" ? [n.expId] : [])));
    return [...older.cards.filter((n) => n.kind !== "exp" || !here.has(n.expId)), ...live];
  }, [page, view.kind, live, older.cards]);
  // A long conversation is read a part at a time (past.ts): how many runs aren't on the page, and the way to read more.
  const more = reading?.more;
  const unshown = page?.older?.runs ?? 0;
  const earlier = useMemo(() => (unshown && more ? { runs: unshown, state: more.state, load: more.load } : undefined), [unshown, more]);
  // Runs older than the ones not shown (an old one still waiting on you) go above the line that says how many those are.
  const [above, below] = useMemo(() => (page?.above ? [items.slice(0, page.above), items.slice(page.above)] : [NO_PAST, items]), [items, page?.above]);
  // The camp says it for the runs that aren't here.
  const inRepo = useMemo(() => worksInRepo(items) || (view.kind === "conversation" && !!reading?.inRepo), [items, view.kind, reading?.inRepo]);
  const handled = useHandled();
  // (Made again only when what's become of one changes, as with the runs below, so the reviews aren't drawn again.)
  const findingsKey = useMemo(() => JSON.stringify([...findingsNow(reviewsIn(items), handled, runningIn(items).size > 0)]), [items, handled]);
  const findings = useMemo(() => new Map<string, FindingNow>(JSON.parse(findingsKey)), [findingsKey]);
  // In a conversation: its runs in order, each with the run before it, so a message can be changed and sent again from where it was.
  // (Made again only when that changes, not with every word streamed in, so the messages aren't drawn again.)
  const runsKey = !page ? "" : JSON.stringify(page.runs.map((r, i) => [r.id, r.prev === undefined ? 0 : r.prev, r.skipped, page.items[i].kind === "exp" && (page.items[i] as { end: unknown }).end ? 1 : 0]));
  const resend = useMemo<ResendFrom | null>(() => {
    if (!runsKey) return null;
    const runs = JSON.parse(runsKey) as [string, string | null | 0, number, 0 | 1][];
    return { runs: runs.map(([id, prev, skipped]) => ({ id, prev: prev === 0 ? undefined : prev, skipped })), project, busy: runs.some((r) => !r[3]) };
  }, [runsKey, project]);
  const viewKey = view.kind === "conversation" ? view.id : view.kind;
  // The conversation on screen keeps its runs in the live feed, however many others finish meanwhile.
  useEffect(() => {
    store.pin(view.kind === "conversation" ? view.id : null);
    return () => store.pin(null);
  }, [store, view.kind, viewKey]);
  const box = useRef<HTMLDivElement>(null);
  // Keep the newest lines in view, unless you've scrolled up to read something.
  const stick = useRef(true);
  // Scrolled up from the end: a button to jump back, which says so when something new has come in since.
  const [away, setAway] = useState(false);
  const [fresh, setFresh] = useState(false);
  // The messages there were when you scrolled up, so the button can say who has said what since.
  const latest = useRef(items);
  latest.current = items;
  const seenAt = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Scrolling up means you're reading; coming back near the bottom means follow again. A scroll
    // that only moved down (ours, or the layout shifting under it) doesn't change your choice.
    // On a narrow screen the page scrolls, not the thread (styles/responsive.css), so it's the page that's read.
    const top = () => (paged() ? window.scrollY : el.scrollTop);
    let last = top();
    const onScroll = () => {
      if (leftBelow(el) < 140) stick.current = true;
      else if (top() < last - 2) stick.current = false;
      last = top();
      setAway(!stick.current);
      if (stick.current) { setFresh(false); seenAt.current = null; }
      else seenAt.current ??= messageIds(latest.current);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    // The feed's own box changes height too (the crew row loading in, attachments in the composer).
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    resized?.observe(el);
    return () => { el.removeEventListener("scroll", onScroll); window.removeEventListener("scroll", onScroll); resized?.disconnect(); };
  }, []);
  // Load older keeps you where you are. Just ahead of the older runs going in above, the card at
  // the top of what you can see and where it sits are noted (and the runs there were); once they're
  // in, the thread is scrolled so that card is back where it was.
  //
  // The thread is a live region, and thirty runs going in shouldn't be read out: it's quiet while
  // they do, and one line says what was loaded. The control keeps the keyboard's focus through a
  // load (it's marked disabled, not made so, which would drop it); when the last runs are in and
  // the line goes, focus moves to the first run they brought.
  const place = useRef<{ id: string; top: number; had: ReadonlySet<string>; focused: boolean } | null>(null);
  const control = useRef<HTMLButtonElement>(null);
  const [quiet, setQuiet] = useState(false);
  const [told, setTold] = useState("");
  const loadEarlier = useCallback(() => earlier?.load(() => {
    const el = box.current;
    if (!el) return;
    const cards = cardsIn(el);
    const edge = paged() ? 0 : el.getBoundingClientRect().top;
    const card = cards.find((c) => c.getBoundingClientRect().bottom > edge) ?? cards[0];
    if (!card) return;
    place.current = { id: card.dataset.id!, top: card.getBoundingClientRect().top, had: new Set(cards.map((c) => c.dataset.id!)), focused: !!control.current && document.activeElement === control.current };
    setQuiet(true);
  }), [earlier]);
  useEffect(() => {
    if (!quiet) return;
    const t = setTimeout(() => setQuiet(false), QUIET_MS);
    return () => clearTimeout(t);
  }, [quiet]);
  // Opening another conversation starts at its newest line.
  useLayoutEffect(() => { stick.current = true; setAway(false); setFresh(false); seenAt.current = null; place.current = null; setTold(""); }, [viewKey]);
  useLayoutEffect(() => {
    const el = box.current;
    const kept = place.current;
    place.current = null; // it's good for the one change it was noted ahead of
    if (el && kept) {
      const brought = cardsIn(el).filter((c) => !kept.had.has(c.dataset.id!));
      if (brought.length) setTold(`${brought.length.toLocaleString("en-US")} earlier ${plural(brought.length, "run")} loaded. ${earlier ? `${earlier.runs.toLocaleString("en-US")} more ${earlier.runs === 1 ? "isn't" : "aren't"} shown.` : "That's the start of the conversation."}`);
      if (kept.focused && !control.current && brought[0]) { brought[0].tabIndex = -1; brought[0].focus({ preventScroll: true }); }
    }
    const card = el && kept ? cardsIn(el).find((c) => c.dataset.id === kept.id) : undefined;
    if (el && kept && card) {
      const settle = () => {
        const by = card.getBoundingClientRect().top - kept.top;
        if (by) { if (paged()) window.scrollBy(0, by); else el.scrollTop += by; }
        return scrolledTo(el);
      };
      let at = settle();
      // What was read back isn't news: it doesn't raise "New messages", or count as said since you scrolled up.
      if (seenAt.current) seenAt.current = new Set([...seenAt.current, ...messageIds(items.filter((n) => n.kind === "exp" && !kept.had.has(n.expId)))]);
      if (!stick.current) {
        // The cards that went in above are measured as they come near, which moves this one for a
        // few frames more: it's put back each time, until you scroll yourself.
        if (typeof requestAnimationFrame === "undefined") return;
        let frames = 12;
        let next = requestAnimationFrame(function again() {
          if (scrolledTo(el) !== at) return;
          at = settle();
          if (--frames > 0) next = requestAnimationFrame(again);
        });
        return () => cancelAnimationFrame(next);
      }
    }
    if (el && !stick.current) setFresh(true); // more came in while you were reading further up
    if (!el || !stick.current) return;
    el.scrollTop = el.scrollHeight;
    // A card that's off-screen is only measured once it comes into view, so a long thread gets
    // taller just after this. Stay at the end for the few frames that takes.
    if (typeof requestAnimationFrame === "undefined") return;
    let frames = 12;
    let next = requestAnimationFrame(function again() {
      if (stick.current) el.scrollTop = el.scrollHeight;
      if (--frames > 0) next = requestAnimationFrame(again);
    });
    return () => cancelAnimationFrame(next);
  }, [items]);

  // Back to the newest line, following it again from there (eased, unless you've asked for less motion).
  function jump() {
    const el = box.current;
    if (!el) return;
    stick.current = true;
    setAway(false);
    setFresh(false);
    seenAt.current = null;
    const behavior: ScrollBehavior = motionOK() ? "smooth" : "auto";
    if (paged()) window.scrollBy({ top: leftBelow(el), behavior });
    else if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior });
    else el.scrollTop = el.scrollHeight;
  }

  const since = useMemo(() => (fresh && seenAt.current ? arrivals(items, seenAt.current) : []), [fresh, items]);

  return (
    <>
    <div className="feed pc-dock-feed" id="feed" aria-live={quiet ? "off" : "polite"} aria-busy={quiet || undefined} ref={box}>
      {items.length === 0 && view.kind === "conversation" ? (
        <div className="empty-feed">{waiting ? <div>{waiting}</div> : <PastNote reading={reading} />}</div>
      ) : items.length === 0 ? (
        <div className="empty-feed">
          {/* The camp at rest: the camp's crew circling the Quartermaster, taking turns with a quest. Outside a project, the orbits are empty. */}
          <OutpostSystem crew={plain ? [] : inRotation()} />
          {/* The catalog's EmptyState: a title, the one sentence, and what you could ask, each an outlined Button. */}
          <EmptyState title={plain ? "Ask anything" : view.kind === "new" ? "A new conversation" : `The ${w("camp")} is quiet`}
            action={<div className="examples">
              {(plain ? plainExamples() : examples()).map((text) => <Button key={text} className="example" onClick={() => onExample(text)}>{text}</Button>)}
            </div>}>
            {waiting ?? `Send the ${leadName()} on ${an("expedition")}. You'll approve the plan before anyone leaves ${w("camp")}, then watch the ${w("crew")} work here.`}
          </EmptyState>
        </div>
      ) : <>{view.kind === "all" && older.more && (
        <div className="meta feed-older" role="status">
          {older.state === "failed" ? "Older runs couldn't be loaded. " : "Older runs were cleared from this page to save memory. "}
          <LinkButton inherit icon={false} aria-disabled={older.state === "loading" || undefined} onClick={older.load}>
            {older.state === "loading" ? "Loading…" : older.state === "failed" ? "Try again" : "Load older"}
          </LinkButton>
        </div>
      )}{view.kind === "all" && older.full && (
        <div className="meta feed-older" role="status">This page shows {OLDER_KEEP_RUNS} older runs at most. Earlier ones are in History, by conversation.</div>
      )}<StopInBox.Provider value={stopInBox}><Resend.Provider value={resend}><WorksInRepo.Provider value={inRepo}><FindingsNow.Provider value={findings}><MergedWork.Provider value={mergedWork}>{above.length > 0 && <Nodes nodes={above} onReply={onReply} />}{earlier && (
        <div className="meta feed-older">
          {earlier.state === "failed" ? "The earlier runs couldn't be loaded. " : `${earlier.runs.toLocaleString("en-US")} earlier ${plural(earlier.runs, "run")} ${earlier.runs === 1 ? "isn't" : "aren't"} shown. `}
          <LinkButton ref={control} inherit icon={false} aria-disabled={earlier.state === "loading" || undefined} onClick={loadEarlier}>
            {earlier.state === "loading" ? "Loading…" : earlier.state === "failed" ? "Try again" : "Load older"}
          </LinkButton>
        </div>
      )}<Nodes nodes={below} onReply={onReply} /></MergedWork.Provider></FindingsNow.Provider></WorksInRepo.Provider></Resend.Provider></StopInBox.Provider></>}
    </div>
    <span className="sr-only" role="status">{told}</span>
    {away && items.length > 0 && (
      <div className="jump-latest">
        <Chip icon="chevron" tone={fresh ? "news" : "plain"} dot={fresh ? "live" : undefined} onClick={jump}
          title={fresh ? "Something new came in: go to the newest message" : "Go to the newest message"}>
          {since.length ? <Arrived list={since} /> : fresh ? "New messages" : "Jump to latest"}
        </Chip>
      </div>
    )}
    </>
  );
}

// An open conversation with nothing to show yet: still being read, read and empty, or not read at all.
function PastNote({ reading }: { reading?: Omit<Past, "items"> }) {
  if (reading?.state === "gone") return <div>There's no conversation at this address. It may have been removed from your history.</div>;
  if (reading?.state === "failed") return (
    <div role="alert" title={reading.error}>This conversation couldn't be loaded.{" "}
      <LinkButton inherit icon={false} onClick={reading.retry}>Try again</LinkButton></div>
  );
  if (reading?.state === "loaded") return <div>Nothing has been said in this conversation yet.</div>;
  return <div>Loading this conversation…</div>;
}

// Who has said what since you scrolled up: the last two to speak, a review by its findings.
const SHOWN_ARRIVALS = 2;
function Arrived({ list }: { list: Arrival[] }) {
  const shown = list.slice(-SHOWN_ARRIVALS);
  const more = list.length - shown.length;
  return (
    <span className="arrived">
      {shown.map((a, i) => (
        <span key={a.who} className="arrival">
          {i > 0 && <span className="arrival-sep" aria-hidden="true">·</span>}
          <span>{a.who}: {a.findings ? `${a.findings} ${a.findings === 1 ? "finding" : "findings"}` : "new message"}</span>
          {a.blockers > 0 && <Pill tone="bad">{a.blockers} must fix</Pill>}
        </span>
      ))}
      {more > 0 && <span className="arrival-sep">+{more} more</span>}
    </span>
  );
}
