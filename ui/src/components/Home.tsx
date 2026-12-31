// Today: the page the camp opens on, and where the logo takes you.
//
// It's one screen, with the message box in the middle of it: the crew as a constellation (HomeCrew.tsx),
// which the pull requests that merged since you last looked cross as shooting stars (ShootingStars.tsx),
// the greeting with what's waiting on you, the message box, then a few rows to start with (the last
// conversation, the first thing in the Inbox, the next ticket), plans you approved to start later, offers
// and the night's report. The rest is on the shelf along the bottom (HomeShelf.tsx), a tab each:
//   - This week: your calendar, when Google Calendar is linked (WeekCalendar.tsx);
//   - The brief (brief.ts): what's waiting on you, your Jira and Linear tickets under way, pull requests with
//     reviewers, the tickets waiting on others and what finished since last time, as columns of short cards
//     (each saying how long it's been quiet, if it has: ticketstate.ts), for today or a day looked back on;
//   - Everything else: what's upcoming, your notes, AI news and recent work.
// The message box is App's, so what sits under it is drawn into App's place for it (below).
//
// On a first run it also says what a newcomer needs: if the crew has nothing to run on (no Claude
// sign-in, no API key) it says so with the way to fix it, and with no brief and nothing waiting it
// offers a few requests to try, which go into the message box.
//
// The week's numbers and the switches for what the camp does unasked live in Settings
// (settings/StatsPage.tsx: Stats; settings/DrivePage.tsx: What the outpost does unasked). Nothing here starts by itself: a button brings feedback to the crew,
// resumes a run, or opens the ticket kickoff, and what follows waits for your OK like any other work.

import { KeptNote } from "./KeptNote.tsx";
import { type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, errorText } from "../services/api.service.ts";
import { CAMP_SAYS, sendOnce } from "../services/sendonce.service.ts";
import { examples } from "../feed/Feed.tsx";
import { briefFrom, clock, cx, date, plural, weekday, when, moneySaid } from "../utils/format.ts";
import { briefOnly, inboxLabel, inboxPreview, NO_INBOX, type InboxCount } from "../utils/inbox.ts";
import type { Need } from "../utils/needs.ts";
import { switchRuntime } from "../services/runtime.service.ts";
import type { SettingsSection } from "../settings/sections.ts";
import { outpostName } from "../config/outpost.ts";
import { cap, w } from "../utils/words.ts";
import type { View } from "../feed/conversation.ts";
import { OfferCard } from "../settings/OfferCard.tsx";
import type { Brief, BriefLine, CalendarWeek, CampState, HomePage } from "../types/camp.ts";
import type { FeedStore } from "../feed/store.ts";
import { Icon, type IconName } from "./bits.tsx";
import { Banner, Button, Disclosure, Held, LinkButton, Plate, Select, Stamp, TicketCard } from "../parts/parts.tsx";
import type { TicketStart } from "./JiraPage.tsx";
import { Confirm } from "./Confirm.tsx";
import { HomeCrew } from "./HomeCrew.tsx";
import { Column, Shelf, type ShelfTab } from "./HomeShelf.tsx";
import { HomeSky, type HomeSkyHandle } from "./HomeSky.tsx";
import { ErrorBoundary, ZoneBoundary } from "./ErrorBoundary.tsx";
import { NightCard } from "./NightCard.tsx";
import { BriefMemory } from "./BriefMemory.tsx";
import { TrickOrTreat } from "../trickortreat/TrickOrTreat.tsx";
import { useCached } from "../services/cache.service.ts";
import { Bone, Skeleton } from "./Skeleton.tsx";

import { ACT, ticketToStart } from "../utils/inbox.ts";
import { weekStart, weekUrl } from "../utils/week.ts";
import { lazyView } from "../services/build.service.ts";
import { quietFor } from "../../../src/shared/ticketstate.ts";
import { ticketTone } from "../utils/tracker.ts";
// The week is behind a tab, so it's fetched when it's wanted (App.tsx fetches it ahead, a moment after the page is drawn).
export const WeekCalendar = lazyView(() => import("./WeekCalendar.tsx").then((m) => ({ default: m.WeekCalendar })));
// The shooting stars are fetched when the brief has a merged pull request to show; one that can't be drawn is done without.
const ShootingStars = lazyView(() => import("./ShootingStars.tsx").then((m) => ({ default: m.ShootingStars })));

const said = (status: string) => { const s = status.replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); }; // "Stopped", "Over budget"
const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const count = (n: number, one: string, many = `${one}s`) => `${WORDS[n] ?? n} ${n === 1 ? one : many}`;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// "Good morning, Ryley." by the clock on your wall.
export function greeting(now: Date, name?: string): string {
  const h = now.getHours();
  return `Good ${h < 5 ? "evening" : h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"}${name ? `, ${name}` : ""}.`;
}
// Just what's waiting on you and what's ready to start. short: how many, without the first of them (the line under the greeting).
function standing(b: Brief, held: number, live?: InboxCount, short = false): string[] {
  const out: string[] = [];
  const first = live?.waiting ? undefined : b.needs[0];
  if (live?.waiting) out.push(waitingLine(live));
  else if (first) {
    const n = b.needs.length, many = count(n, "thing");
    const say = live ? `The brief found ${lower(many)} waiting on you` : `${many} ${n === 1 ? "is" : "are"} waiting on you`;
    out.push(short ? `${say}.` : `${say}${n === 1 ? ":" : ", starting with"} ${first.title} (${lower(first.says)}).`);
  }
  else if (!held) out.push("Nothing is waiting on you.");
  if (held) out.push(heldLine(held));
  return out;
}

// Where things stand, in a few plain sentences: what the brief says, the way you'd say it.
// held: how many plans you approved to start later are still waiting (they're live, not in the brief).
// live: today, what's waiting on you is the Inbox's count, the same number the header shows; the
// brief's own list (an earlier day's, or what only the brief found) is said only without it.
export function kickoff(b: Brief, held = 0, live?: InboxCount): string {
  const out = standing(b, held, live);
  const first = live?.waiting ? undefined : b.needs[0];
  if (b.moving.length) out.push(`${count(b.moving.length, "pull request")} ${b.moving.length === 1 ? "is" : "are"} with reviewers.`);
  const others = b.others?.length ?? 0;
  if (b.tickets.length) out.push(`You're in the middle of ${lower(count(b.tickets.length, "ticket"))}${others ? `, and ${lower(count(others, "more is", "more are"))} waiting on others` : ""}.`);
  else if (others) out.push(`${count(others, "ticket")} of yours ${others === 1 ? "is" : "are"} waiting on others.`);
  const next = b.next.find((l) => l.kind === "ticket");
  if (next) out.push(`${next.title} is next up.`);
  const d = b.done;
  if (d.finished.length || d.merged.length) {
    out.push(`Since last time, ${[d.finished.length ? `${lower(count(d.finished.length, "conversation"))} had work finish` : "", d.merged.length ? `${lower(count(d.merged.length, "pull request"))} merged` : ""].filter(Boolean).join(" and ")}.`);
  }
  if (!first && !live?.waiting && !held && !b.moving.length && !b.tickets.length && !others && !next) out.push("A good day to start something.");
  return out.join(" ");
}

// "Three things are waiting on you in the Inbox."
export const waitingLine = (c: InboxCount) => `${count(c.waiting, "thing")} ${c.waiting === 1 ? "is" : "are"} waiting on you in the Inbox.`;
const NO_NEEDS: Need[] = [];
const heldLine = (n: number) => `${count(n, "plan")} you approved ${n === 1 ? "is" : "are"} ready to start when you are.`;

// What the crew runs on is missing: said plainly, with the action that fixes it. The header's chip
// says the same in a word. Nothing shows when the crew can run.
export function RunsOn({ S, refresh, onOpenSettings }: { S: CampState; refresh?: () => void; onOpenSettings?: (s: SettingsSection) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const sub = S.runtime === "claude-code";
  const signIn = sub && S.login && !S.login.ok ? S.login.problem || "Claude Code isn't signed in." : "";
  const noKey = !sub && !S.anthropic?.connected && !(S.providers ?? []).some((p) => p.connected);
  if (!signIn && !noKey) return null;
  // Ask the camp to look at Claude Code's sign-in again (it's read when the camp is told what to run on).
  const again = async () => {
    setBusy(true); setNote("");
    try { await api("/api/runtime", { runtime: "claude-code" }); refresh?.(); } catch (e) { setNote(errorText(e)); }
    setBusy(false);
  };
  return (
    <section className="home-setup" aria-label={`What the ${w("crew")} runs on`}>
      <Banner tone="bad" title={signIn ? `The ${w("crew")} can't work yet: the Claude sign-in is missing.` : `The ${w("crew")} can't work yet: there's no API key.`}
        actions={signIn
          ? <>
            <Button small variant="primary" disabled={busy} onClick={() => void again()}>{busy ? "Checking…" : "Check again"}</Button>
            <Button small onClick={() => onOpenSettings?.("models")}>Use an API key instead</Button>
          </>
          : <>
            <Button small variant="primary" onClick={() => onOpenSettings?.("models")}>Add an API key</Button>
            <Button small onClick={() => void switchRuntime("claude-code", refresh ?? (() => {}))}>Use my Claude subscription</Button>
          </>}>
        {signIn
          ? <>{signIn} When you've signed in, press Check again.</>
          : <>The {w("camp")} is set to run on the API, and no key is saved for Anthropic or any other provider. Add one, or run the {w("crew")} on your Claude subscription instead.</>}
      </Banner>
      {note && <Banner tone="bad" title={note} />}
    </section>
  );
}

export function Home({ S, setView, onStartTicket, onOpenNote, onOpenMemory, refresh, needs = NO_NEEDS, inbox = NO_INBOX, asks = 0, onOpenInbox = onOpenMemory, onOpenSettings, onExample, store, below, onAsk, onOpenAgent, onAddCrew }: {
  S: CampState; setView: (v: View) => void;
  onStartTicket: (t: TicketStart) => void;
  onOpenNote: (id: string) => void; onOpenMemory: () => void;
  refresh?: () => void;
  // What's waiting on you is the Inbox's (inbox.ts): its count, the live list it's counted from, and the way there.
  needs?: Need[]; inbox?: InboxCount; asks?: number; onOpenInbox?: () => void;
  onOpenSettings?: (s: SettingsSection, tile?: string) => void;
  onExample?: (text: string) => void; // a request to try, put in the message box
  // The crew over the greeting: what each is on, their name into the message box, their page, and a new one.
  store?: FeedStore; onAsk?: (handle: string) => void; onOpenAgent?: (id: string) => void; onAddCrew?: () => void;
  // Where what's under the message box is drawn: App's place for it, null until it's there. Left out, it follows on here.
  below?: HTMLElement | null;
}) {
  const [day, setDay] = useState<string | null>(null);     // an earlier day's brief, picked from the list
  const [earlier, setEarlier] = useState<Brief | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [shelf, setShelf] = useState<string | null>(null); // which of the shelf's tabs is open
  // The stars drift as the page scrolls.
  const sky = useRef<HomeSkyHandle>(null);
  useEffect(() => {
    const pane = below?.parentElement;
    if (!pane) return;
    const onScroll = () => sky.current?.scrolled(pane.scrollTop);
    pane.addEventListener("scroll", onScroll, { passive: true });
    return () => pane.removeEventListener("scroll", onScroll);
  }, [below]);
  // Read again when the record moves: a run ends, a conversation appears, a suggestion is settled.
  const stamp = `${S.history.conversations.length}|${S.history.conversations[0]?.updated ?? ""}|${S.memoryProposals?.length ?? 0}|${S.triggers?.length ?? 0}`;
  // What Home said last is kept, so it shows at once; it's asked for again on arriving and as the record moves.
  const { data, at: homeAt, error: homeError, refetch: load } = useCached<HomePage>("/api/home");
  // Only a whole answer is shown: one kept by an older page, or cut off on the way, is as good as none
  // (the page reads it at once, so it would fail here before it could ask again).
  const home = data && Array.isArray(data.days) ? data : null;
  useEffect(() => { void load(); }, [load, stamp]);
  // With nothing read yet the error is the page's; with an earlier read on show it's a quiet "as of" line.
  useEffect(() => { if (homeError && !data) setNote(homeError); }, [homeError, data]);
  useEffect(() => {
    if (!day) return setEarlier(null);
    let current = true;
    setEarlier(null);
    // A day's brief that can't be read is said, and the page goes back to the latest: "no brief yet" is only for none.
    api<Brief>(`/api/brief?day=${day}`).then((b) => { if (current) setEarlier(b); }, (e) => { if (current) { setNote(`The brief for ${date(day)} couldn't be read, so this is the latest one. ${errorText(e)}`); setDay(null); } });
    return () => { current = false; };
  }, [day]);

  const doing = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key); setNote("");
    try { await work(); } catch (e) { setNote(errorText(e)); }
    setBusy(null);
  };
  const act = (l: BriefLine) => {
    const a = l.act;
    if (!a) return;
    if (a.do === "start") return onStartTicket(ticketToStart(l));
    void doing(l.title, async () => {
      const r = a.do === "address" ? await sendOnce<{ thread: string }>("/api/pulls/address", { url: a.url }) : await sendOnce<{ thread: string }>("/api/send", { resume: a.run }, CAMP_SAYS);
      setView({ kind: "conversation", id: r.thread });
    });
  };
  // A plan held for later, started from here: it carries on its conversation, which opens.
  const startPlan = (h: HomePage["held"][number]) => doing(h.ask, async () => {
    const r = await sendOnce<{ thread: string }>("/api/send", { start: h.ask }, CAMP_SAYS);
    setView({ kind: "conversation", id: r.thread });
  });
  // A plan held for later, taken off Ready to start without starting it (its conversation stays).
  const [removing, setRemoving] = useState<HomePage["held"][number] | null>(null);
  const removePlan = (h: HomePage["held"][number]) => doing(`aside:${h.ask}`, async () => {
    setRemoving(null);
    await api("/api/plans/aside", { ask: h.ask });
    await load();
  });
  const held = home?.held ?? [];
  const rewrite = () => doing("brief", async () => { await sendOnce("/api/brief", {}); setDay(null); await load(); });

  const brief = day ? earlier : home?.brief ?? null;
  const fresh = !!home?.brief && home.brief.day === home.today;
  const [last, ...recent] = S.history.conversations.slice(0, 5);
  const nameOf = (id: string) => S.history.projects.find((p) => p.id === id)?.name;
  const now = new Date();
  // Today: what's in the Inbox, then what only the brief found. Each opens the Inbox.
  const preview = inboxPreview(S, needs, asks, Infinity);
  const found = home?.brief ? briefOnly(home.brief.needs, needs) : [];
  // A newcomer's page, so it offers something to try: nothing is waiting, and there's no brief yet
  // or nothing has ever been asked (the morning brief writes itself, so a brief alone isn't a sign of use).
  const blank = !!home && !held.length && !inbox.waiting && !found.length && (!home.brief || !S.history.conversations.length);
  // Where a conversation stands, as the mark before a plate's title: Finished, Running, or what stopped it.
  const mark = (c: { status: string }): Mark => ({ status: c.status === "done" ? "done" : c.status === "running" ? "run" : "fail", statusLabel: c.status === "done" ? "Finished" : c.status === "running" ? "Running" : said(c.status) });

  // A line in a column: its title, what it says, a way out to the web and its one next step.
  type Line = { key: string; title: string; says?: string; open?: () => void; openTitle?: string; url?: string; urlTitle?: string; urlLabel?: string; action?: ReactNode };
  const line = (l: Line) => (
    <li className="home-line" key={l.key}>
      <span className="home-line-text">
        {l.open
          ? <LinkButton icon={false} inherit className="home-line-title" title={l.openTitle} onClick={l.open}>{l.title}</LinkButton>
          : <span className="home-line-title">{l.title}</span>}
        {l.says && <span className="meta">{l.says}</span>}
      </span>
      {l.url && <a className="home-line-out" href={l.url} target="_blank" rel="noopener noreferrer" title={l.urlTitle} aria-label={l.urlLabel}><Icon name="link" /></a>}
      {l.action}
    </li>
  );
  const step = (l: BriefLine, title: string) => l.act && !day && (
    <Button small disabled={busy === l.title} aria-label={busy === l.title ? undefined : `${ACT[l.act.do].replace("…", "")}: ${title}`} onClick={() => act(l)}>{busy === l.title ? "Starting…" : ACT[l.act.do]}</Button>
  );
  const conversation = (id: string) => () => setView({ kind: "conversation", id });
  const briefLine = (l: BriefLine) => line({
    key: `${l.kind}:${l.title}`, title: l.title, says: l.says, ...(l.conversation ? { open: conversation(l.conversation), openTitle: "Open its conversation" } : {}),
    url: l.url, urlTitle: l.kind === "ticket" ? "Open the ticket" : "Open the pull request", urlLabel: `Open ${l.title} in a new tab`, action: step(l, l.title),
  });

  // The cards on the shelf, short ones: a ticket or a pull request is the catalog's TicketCard, with its key and where
  // its tracker has it on one line, the title, and a line on the rest with its one next step; a conversation or a job is
  // its Plate. A card with somewhere to go opens it from anywhere on the card; the link and the step sit above that.
  type Mark = { status: "done" | "run" | "fail"; statusLabel: string };
  type Card = { id: string; no?: string; state?: string; tone?: ReturnType<typeof ticketTone>; stamp?: ReactNode; mark?: Mark; title: string; name?: string; open?: () => void; foot?: string; url?: string; line?: BriefLine };
  const card = (c: Card) => {
    const action = c.line && step(c.line, c.title);
    const title = c.open ? <LinkButton icon={false} inherit className="opens-title" aria-label={c.name ?? c.title} title="Open its conversation" onClick={c.open}>{c.title}</LinkButton> : c.title;
    return (
      <li key={c.id}>
        {c.no !== undefined
          ? <TicketCard className={cx("home-tk", c.open && "plate-opens")} no={c.no} title={title} state={c.state} tone={c.tone} href={c.url} hrefLabel={`Open ${c.name ?? c.title} in a new tab`} foot={c.foot} action={action || undefined} />
          : <Plate className={cx("home-tk", c.open && "plate-opens")} status={c.mark?.status} statusLabel={c.mark?.statusLabel} stamp={c.stamp} title={title}
            foot={(c.foot || action) && <><span className="pc-meta">{c.foot}</span>{action}</>} />}
      </li>
    );
  };
  // A ticket's line says where its tracker has it ("In Progress · High") and, for one under way, where it stands here last.
  const ticketCard = (l: BriefLine, underWay: boolean): Card => {
    const [, key = "", summary = l.title] = /^([A-Z][A-Z0-9]+-\d+)\s+(.*)$/.exec(l.title) ?? [];
    const parts = l.says.split(" · "), here = underWay ? parts.pop() : undefined, [status, ...rest] = parts;
    return {
      id: l.title, no: key, state: status, tone: status ? ticketTone(status) : undefined, title: summary, name: l.title, url: l.url, line: l,
      foot: [...rest, quietFor(l.changed, false), here].filter(Boolean).join(" · "), ...(l.conversation ? { open: conversation(l.conversation) } : {}),
    };
  };
  const pullOf = (title: string) => { const [, no, rest] = /^(#\d+)\s+(.*)$/.exec(title) ?? []; return { no: no ?? "", title: rest ?? title }; };
  const pullCard = (l: BriefLine): Card => ({ id: `${l.kind}:${l.title}`, ...pullOf(l.title), name: l.title, foot: l.says, url: l.url, line: l, ...(l.conversation ? { open: conversation(l.conversation) } : {}) });
  // A scheduled job: what it is, and when it runs.
  const jobCard = (l: BriefLine): Card => ({ id: `job:${l.title}`, stamp: <Stamp>Scheduled</Stamp>, title: l.title, foot: l.says, line: l });

  const upcoming = brief && brief.next.length > 0 && <Column key="next" title="Upcoming" items={brief.next.map((l) => card(l.kind === "job" ? jobCard(l) : ticketCard(l, false)))} />;
  const notes = brief && brief.yourNotes.length > 0 && (
    <Column key="notes" title="Your notes" items={brief.yourNotes.map((n) => line({
      key: n.id, title: n.title, says: [n.text && n.text !== n.title ? n.text : "", when(n.updated)].filter(Boolean).join(" · "), open: () => onOpenNote(n.id), openTitle: "Open this note",
    }))} />
  );
  const news = brief && !!brief.news?.length && (
    <Column key="news" title="AI news for Outpost" items={brief.news.map((x) => line({
      key: x.url, title: x.title, says: [x.says, x.why].filter(Boolean).join(" "), url: x.url, urlTitle: "Open the source", urlLabel: `Open ${x.title} in a new tab`,
    }))} />
  );
  // The calendar the brief wrote down: for a day looked back on, or when the week itself can't show.
  const calendar = brief?.calendar && (
    <Column key="calendar" label={day ? "That day on your calendar" : "Today on your calendar"} title={day ? "That day on your calendar" : "Today on your calendar"}
      count={`${brief.calendar.events.length}${brief.calendar.more ? "+" : ""}`}
      items={brief.calendar.events.map((e) => line({
        key: e.id, title: e.title, url: e.url ?? undefined, urlTitle: "Open in Google Calendar", urlLabel: `Open ${e.title} in Google Calendar`,
        says: [e.allDay ? "All day" : `${clock(e.start)}–${clock(e.end)}`, e.location, e.answer === "needsAction" ? "not answered" : e.answer].filter(Boolean).join(" · "),
      }))}>
      {!brief.calendar.events.length && <div className="meta">Nothing on the calendars you picked.</div>}
    </Column>
  );
  const done = brief?.done;
  const waitingHere = !day && (inbox.total > 0 || found.length > 0);
  const noteBanner = note && <Banner tone="bad" title={note} />;

  const theBrief = (
    <>
      {shelf === "brief" && noteBanner}
      <p className="shelf-kickoff" aria-live="polite">
        {!home ? "One moment: reading where things stand…" : day && !earlier ? "One moment: reading that day's brief…" : brief ? kickoff(brief, day ? 0 : held.length, day ? undefined : inbox) : "There's no brief yet. Write one, and this is where your day starts: what's waiting on you, your tickets, what's upcoming and your notes."}
      </p>
      <div className="shelf-cols">
        {waitingHere && (
          <Column label={inbox.waiting || found.length ? "Waiting on you" : "New in the inbox"} title={inbox.waiting || found.length ? "Waiting on you" : "New in the inbox"} count={inbox.waiting || found.length}
            items={[
              ...preview.map((l) => line({ key: l.key, title: l.title, says: l.says, open: onOpenInbox, openTitle: "Open the Inbox, where this is answered" })),
              ...found.map((l) => line({ key: `${l.kind}:${l.title}`, title: l.title, says: `${l.says} · from the brief`, open: onOpenInbox, openTitle: "Open the Inbox, where its next step is" })),
            ]}>
            <div className="home-inbox-foot">
              <Button small variant="primary" onClick={onOpenInbox}>Open the inbox</Button>
              <span className="meta">{inboxLabel(inbox) || "Each has its next step in the Inbox."}</span>
            </div>
          </Column>
        )}
        {day && brief && brief.needs.length > 0 && <Column title="Waiting on you" items={brief.needs.map(briefLine)} />}
        {day && calendar}
        {brief && brief.tickets.length > 0 && <Column title="In progress" items={brief.tickets.map((l) => card(ticketCard(l, true)))} />}
        {brief && brief.moving.length > 0 && <Column title="With reviewers" items={brief.moving.map((l) => card(pullCard(l)))} />}
        {brief && !!brief.others?.length && <Column title="Waiting on others" items={brief.others.map((l) => card(ticketCard(l, true)))} />}
        {done && done.finished.length + done.merged.length > 0 && (
          <Column label="Finished since last time" title="Finished" items={[
            ...done.finished.map((f) => card({ id: f.conversation, mark: { status: "done", statusLabel: "Finished" }, title: f.title, foot: `${f.runs} ${plural(f.runs, "run")} finished`, open: conversation(f.conversation) })),
            ...done.merged.map((m) => card({ id: m.url, ...pullOf(m.title), name: m.title, state: "Merged", tone: "done", url: m.url })),
          ]}>
            <div className="meta">{done.requests} {plural(done.requests, "request")}{done.byMae ? `, ${done.byMae} of them started by ${outpostName()}` : ""}{done.cost ? ` · ${moneySaid(done.cost, done.guessed)} at API prices` : ""}</div>
          </Column>
        )}
        {day && <>{upcoming}{notes}{news}</>}
      </div>
      {brief && <BriefMemory memory={brief.memory} S={S} refresh={refresh} onOpenMemory={onOpenMemory} />}
      {brief?.notes.map((n) => <Banner key={n} tone="wait" title={n} />)}
    </>
  );
  const briefTools = (
    <>
      <span className="meta">{brief ? (day ? `The brief for ${date(day)}.` : fresh ? `Written ${when(brief.written)}.` : `This is ${briefFrom(brief.day, home?.today ?? brief.day)}.`) : ""}</span>
      {!!home?.days.length && (
        <Select aria-label="Which day's brief" value={day ?? ""} onChange={(ev) => setDay(ev.target.value || null)}>
          <option value="">Latest brief</option>
          {home.days.filter((d) => d !== home.brief?.day).map((d) => <option key={d} value={d}>{date(d)}</option>)}
        </Select>
      )}
      <Button small disabled={busy === "brief"} title="Look at GitHub, Jira and Linear again and write today's brief now" onClick={rewrite}>{busy === "brief" ? "Writing…" : fresh ? "Write it again" : "Write today's brief"}</Button>
    </>
  );
  const recentWork = !day && recent.length > 0 && (
    <Column key="recent" title="Recent work" items={recent.map((c) => card({
      id: c.id, mark: mark(c), title: c.title, foot: [c.jira ?? c.linear, nameOf(c.project), when(c.updated)].filter(Boolean).join(" · "), open: conversation(c.id),
    }))} />
  );
  const linked = S.gcal?.connected && !S.gcal.broken; // Google Calendar is linked and Google still takes the sign-in
  const week = linked ? <ZoneBoundary name="Your week"><Suspense fallback={<Skeleton label="Loading your week…"><Bone h="180px" /></Skeleton>}><WeekCalendar now={now} /></Suspense></ZoneBoundary>
    : <>
      {calendar}
      <div className="shelf-link">
        <span className="meta">{S.gcal?.broken ? "Google no longer takes the sign-in for your calendar." : "Link Google Calendar and your week shows here."}</span>
        {onOpenSettings && <Button small onClick={() => onOpenSettings("connectors", "gcal")}>Open Connectors</Button>}
      </div>
    </>;
  const b = home?.brief;
  const inBrief = b ? [b.tickets.length && `${b.tickets.length} in progress`, b.moving.length && `${b.moving.length} with reviewers`, b.others?.length && `${b.others.length} with others`].filter(Boolean).join(", ") || "Nothing under way" : home ? "Not written yet" : "";
  const elseNames = [upcoming && "Upcoming", notes && "Notes", news && "AI news", recentWork && "Recent work"].filter((x): x is string => !!x);
  const tabs: ShelfTab[] = [
    { id: "week", icon: "calendar", name: "This week", line: linked ? <NextEvent now={now} /> : S.gcal?.broken ? "Google Calendar needs signing in" : "Google Calendar isn't linked", headed: !!linked, body: week },
    { id: "brief", icon: "list", name: "The brief", line: inBrief, tools: briefTools, body: theBrief },
    { id: "else", icon: "clock", name: "Everything else", line: elseNames.length ? cap(elseNames.join(", ").toLowerCase().replace("ai news", "AI news")) : "Nothing yet",
      body: elseNames.length ? <div className="shelf-cols">{upcoming}{notes}{news}{recentWork}</div> : <p className="shelf-kickoff">Nothing yet: what's upcoming, your notes, AI news and recent work show here.</p> },
  ];
  // Only the brief can be another day's, so leaving it goes back to the latest.
  const openShelf = (id: string | null) => { setShelf(id); if (id !== "brief") setDay(null); };

  // What to start with, each a row that goes there: back to the last conversation, the first thing in the Inbox, the next ticket.
  const first = preview[0] ?? found[0];
  const next = b?.next.find((l) => l.kind === "ticket" && l.act?.do === "start");
  const row = (icon: IconName, title: string, says: string, go: () => void, off = false) => (
    <li key={icon}>
      <Button variant="quiet" className="start-row" disabled={off} onClick={go}>
        <Icon name={icon} /><span className="start-row-title">{title}</span><span className="start-row-says">{says}</span>
      </Button>
    </li>
  );
  const rows = !home ? [] : [
    last && row("play", `Pick “${last.title}” back up`, [mark(last).statusLabel, nameOf(last.project), last.jira ?? last.linear, when(last.updated)].filter(Boolean).join(" · "), conversation(last.id)),
    first && row("inbox", first.title, inbox.waiting ? `Waiting on you · ${inbox.waiting}` : found.length ? "Waiting on you" : "New in the inbox", onOpenInbox),
    next && row("flag", `Start ${next.title}`, "Next up", () => act(next)),
    !b && row("note", "Write today's brief", busy === "brief" ? "Writing…" : "Not written yet", () => { setShelf("brief"); void rewrite(); }, busy === "brief"),
  ].filter(Boolean);

  const lowerHalf = (
    <>
      <div className="home-lower">
        {!home && !note && (
          <Skeleton label="Reading where things stand" className="home-skeleton">
            <Bone className="bone-card" /><Bone className="bone-card" />
          </Skeleton>
        )}
        {rows.length > 0 && <ul className="start-rows" aria-label="Start with">{rows}</ul>}

        {blank && onExample && (
          <section aria-label="Requests to try">
            <div className="section-label">New here? Try one of these</div>
            <div className="examples home-examples">
              {examples().map((text) => <Button key={text} title="Put this in the message box" onClick={() => onExample(text)}>{text}</Button>)}
            </div>
            <div className="meta">Pressing one puts it in the message box above: change it as you like, then send.</div>
          </section>
        )}

        {held.length > 0 && (
          <section>
            <div className="section-label">Ready to start · {held.length}</div>
            <div className="home-held-cards">
              {held.map((h) => (
                <Held key={h.ask}
                  title={<LinkButton icon={false} inherit className="home-held-title" title="Open its conversation" onClick={conversation(h.conversation)}>{h.title}</LinkButton>}
                  note={<>
                    {[h.steps ? `${h.steps} ${plural(h.steps, "step")}` : "", nameOf(h.project)].filter(Boolean).join(" · ")}
                    <Disclosure summary="The plan"><div className="home-held-plan">{h.plan}</div></Disclosure>
                  </>}
                  when={`approved ${when(h.held)}`}
                  actions={<>
                    <Button small variant="primary" disabled={busy === h.ask} aria-label={busy === h.ask ? undefined : `Start the plan for ${h.title}`} onClick={() => void startPlan(h)}>{busy === h.ask ? "Starting…" : "Start plan"}</Button>
                    <Button small variant="quiet" disabled={busy === `aside:${h.ask}`} aria-label={`Remove ${h.title}`} onClick={() => setRemoving(h)}>Remove</Button>
                  </>} />
              ))}
            </div>
          </section>
        )}

        {home?.offers.map((o) => <OfferCard key={o.key} offer={o} onDone={() => void load()} />)}
        {home?.night && <NightCard night={home.night} onOpenMemory={onOpenMemory} onOpenInbox={onOpenInbox} onDone={() => void load()} />}
      </div>
      <Shelf tabs={tabs} open={shelf} onOpen={openShelf} />
    </>
  );

  return (<>
    <HomeSky ref={sky} />
    <div className="feed pc-dock-feed proj-page home">
      <HomeCrew S={S} store={store} onAsk={onAsk} onOpenAgent={onOpenAgent} onAdd={onAddCrew}>
        {!!b?.done.merged.length && <ErrorBoundary fallback={() => null}><Suspense fallback={null}><ShootingStars merged={b.done.merged} /></Suspense></ErrorBoundary>}
      </HomeCrew>
      <header className="home-hero">
        <h2>{greeting(now, home?.name)}</h2>
        <div className="home-lead">
          <span className="home-date">{weekday(now)}, {date(now)}.<TrickOrTreat /></span>{" "}
          <p className="home-kickoff" role="status">
            {!home ? "One moment: reading where things stand…" : b ? standing(b, held.length, inbox, true).join(" ") : [inbox.waiting ? waitingLine(inbox) : "", held.length ? heldLine(held.length) : "", "There's no brief yet."].filter(Boolean).join(" ")}
          </p>
        </div>
      </header>
      {shelf !== "brief" && noteBanner}
      {home && <KeptNote at={homeAt} error={homeError} />}
      <RunsOn S={S} refresh={refresh} onOpenSettings={onOpenSettings} />
    </div>
    {below === undefined ? lowerHalf : below && createPortal(lowerHalf, below)}
    {removing && (
      <Confirm title="Remove this plan?" action="Remove the plan" danger onConfirm={() => void removePlan(removing)} onCancel={() => setRemoving(null)}>
        <p>“{removing.title}”, approved {when(removing.held)}, comes off Ready to start and won't be started. Its conversation stays as it is.</p>
      </Confirm>
    )}
  </>);
}

// What's next on your calendar today, on the shelf's This week tab. It reads the week the calendar shows, so opening it is at once.
function NextEvent({ now }: { now: Date }) {
  const { data } = useCached<CalendarWeek>(weekUrl(weekStart(now)));
  if (!data) return null;
  const today = data.events.filter((e) => !e.allDay && Date.parse(e.end) > now.getTime() && new Date(e.start).toDateString() === now.toDateString()).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const [e, ...rest] = today;
  if (!e) return "Nothing more today";
  return `${Date.parse(e.start) <= now.getTime() ? "Now" : clock(e.start)} ${e.title}, then ${rest.length ? `${rest.length} more today` : "clear"}`;
}
