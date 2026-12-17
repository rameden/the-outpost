// Today: the page the camp opens on, and where the logo takes you.
//
// Everything else on the page waits to be asked. This is where the camp speaks first: it greets
// you, says in a few plain sentences where things stand, and lays out the morning brief
// (brief.ts) to start the day from:
//   - your week, when Google Calendar is linked (WeekCalendar.tsx);
//   - where you left off, to step straight back in;
//   - plans you approved to start later, as cards under it, each with its Start button;
//   - what's waiting on you: the Inbox's count (inbox.ts) and its first few lines, which open the
//     Inbox (Activity → Inbox), where each is answered and has its next step;
//   - your Jira and Linear tickets under way, the ones waiting on others, and what's upcoming (each saying how
//     long it's been quiet, if it has: ticketstate.ts);
//   - your latest notes;
//   - what happened since last time.
// The message box sits under it, so a new conversation starts from here too.
//
// On a first run it also says what a newcomer needs: if the crew has nothing to run on (no Claude
// sign-in, no API key) it says so with the way to fix it, and with no brief and nothing waiting it
// offers a few requests to try, which go into the message box.
//
// The week's numbers and the switches for what the camp does unasked live in Settings
// (settings/StatsPage.tsx: Stats; settings/DrivePage.tsx: What the outpost does unasked). Nothing here starts by itself: a button brings feedback to the crew,
// resumes a run, or opens the ticket kickoff, and what follows waits for your OK like any other work.

import { KeptNote } from "./KeptNote.tsx";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { examples } from "../feed/Feed.tsx";
import { briefFrom, clock, cx, date, money, plural, weekday, when } from "../utils/format.ts";
import { briefOnly, inboxLabel, inboxPreview, NO_INBOX, type InboxCount } from "../utils/inbox.ts";
import type { Need } from "../utils/needs.ts";
import { switchRuntime } from "../services/runtime.service.ts";
import type { SettingsSection } from "../settings/sections.ts";
import { outpostName } from "../config/outpost.ts";
import { w } from "../utils/words.ts";
import type { View } from "../feed/conversation.ts";
import { OfferCard } from "../settings/OfferCard.tsx";
import type { Brief, BriefLine, CampState, HomePage } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { Banner, Button, Disclosure, Held, LinkButton, Pill, Plate, PlateBody, Select, Stamp } from "../parts/parts.tsx";
import type { TicketStart } from "./JiraPage.tsx";
import { Confirm } from "./Confirm.tsx";
import { HomeSky, type HomeSkyHandle } from "./HomeSky.tsx";
import { NightCard } from "./NightCard.tsx";
import { BriefMemory } from "./BriefMemory.tsx";
import { WeekCalendar } from "./WeekCalendar.tsx";
import { TrickOrTreat } from "../trickortreat/TrickOrTreat.tsx";
import { useCached } from "../services/cache.service.ts";
import { Bone, Skeleton } from "./Skeleton.tsx";

import { ACT, ticketToStart } from "../utils/inbox.ts";
import { quietFor } from "../../../src/shared/ticketstate.ts";
const said = (status: string) => { const s = status.replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); }; // "Stopped", "Over budget"
const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const count = (n: number, one: string, many = `${one}s`) => `${WORDS[n] ?? n} ${n === 1 ? one : many}`;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// "Good morning, Ryley." by the clock on your wall.
export function greeting(now: Date, name?: string): string {
  const h = now.getHours();
  return `Good ${h < 5 ? "evening" : h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"}${name ? `, ${name}` : ""}.`;
}
// Where things stand, in a few plain sentences: what the brief says, the way you'd say it.
// held: how many plans you approved to start later are still waiting (they're live, not in the brief).
// live: today, what's waiting on you is the Inbox's count, the same number the header shows; the
// brief's own list (an earlier day's, or what only the brief found) is said only without it.
export function kickoff(b: Brief, held = 0, live?: InboxCount): string {
  const out: string[] = [];
  const first = live?.waiting ? undefined : b.needs[0];
  if (live?.waiting) out.push(waitingLine(live));
  else if (first) out.push(`${live ? `The brief found ${lower(count(b.needs.length, "thing"))}` : `${count(b.needs.length, "thing")} ${b.needs.length === 1 ? "is" : "are"}`} waiting on you${b.needs.length === 1 ? ":" : ", starting with"} ${first.title} (${lower(first.says)}).`);
  else if (!held) out.push("Nothing is waiting on you.");
  if (held) out.push(heldLine(held));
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
// The dot before a ticket's state, from the tracker's own word for it: green for finished, amber for under way, grey for not started (or a word it doesn't know).
export const stateTone = (status: string) => /done|closed|resolved|released/i.test(status) ? "done" : /progress|review|doing|testing|\bqa\b|blocked/i.test(status) ? "doing" : "todo";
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

export function Home({ S, setView, onStartTicket, onOpenNote, onOpenMemory, refresh, needs = NO_NEEDS, inbox = NO_INBOX, asks = 0, onOpenInbox = onOpenMemory, onOpenSettings, onExample }: {
  S: CampState; setView: (v: View) => void;
  onStartTicket: (t: TicketStart) => void;
  onOpenNote: (id: string) => void; onOpenMemory: () => void;
  refresh?: () => void;
  // What's waiting on you is the Inbox's (inbox.ts): its count, the live list it's counted from, and the way there.
  needs?: Need[]; inbox?: InboxCount; asks?: number; onOpenInbox?: () => void;
  onOpenSettings?: (s: SettingsSection) => void;
  onExample?: (text: string) => void; // a request to try, put in the message box
}) {
  const [day, setDay] = useState<string | null>(null);     // an earlier day's brief, picked from the list
  const [earlier, setEarlier] = useState<Brief | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const sky = useRef<HomeSkyHandle>(null); // the stars drift as the page scrolls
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
    api<Brief>(`/api/brief?day=${day}`).then((b) => { if (current) setEarlier(b); }, () => { if (current) setEarlier(null); });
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
      const r = a.do === "address" ? await api<{ thread: string }>("/api/pulls/address", { url: a.url }) : await api<{ thread: string }>("/api/send", { resume: a.run });
      setView({ kind: "conversation", id: r.thread });
    });
  };
  // A plan held for later, started from here: it carries on its conversation, which opens.
  const startPlan = (h: HomePage["held"][number]) => doing(h.ask, async () => {
    const r = await api<{ thread: string }>("/api/send", { start: h.ask });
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
  const rewrite = () => doing("brief", async () => { await api("/api/brief", {}); setDay(null); await load(); });

  const brief = day ? earlier : home?.brief ?? null;
  const fresh = !!home?.brief && home.brief.day === home.today;
  const [last, ...recent] = S.history.conversations.slice(0, 5);
  const nameOf = (id: string) => S.history.projects.find((p) => p.id === id)?.name;
  const now = new Date();
  // Today: the first few things in the Inbox, then what only the brief found. Each opens the Inbox.
  const preview = day ? [] : inboxPreview(S, needs, asks, 3);
  const found = day || !home?.brief ? [] : briefOnly(home.brief.needs, needs);
  const more = day ? 0 : inboxPreview(S, needs, asks, Infinity).length - preview.length; // lines the preview left out
  // A newcomer's page, so it offers something to try: nothing is waiting, and there's no brief yet
  // or nothing has ever been asked (the morning brief writes itself, so a brief alone isn't a sign of use).
  const blank = !!home && !day && !held.length && !inbox.waiting && !found.length && (!home.brief || !S.history.conversations.length);
  // Where a conversation stands, as the mark before a plate's title: Finished, Running, or what stopped it.
  const mark = (c: { status: string }): Mark => ({ status: c.status === "done" ? "done" : c.status === "running" ? "run" : "fail", statusLabel: c.status === "done" ? "Finished" : c.status === "running" ? "Running" : said(c.status) });

  const section = (title: string, lines: BriefLine[], hint?: string) => !!lines.length && (
    <section>
      <div className="section-label">{title} · {lines.length}</div>
      <ul className="list home-lines">
        {lines.map((l) => (
          <li className="home-line" key={`${l.kind}:${l.title}`}>
            <span className="home-line-text">
              {l.conversation
                ? <LinkButton icon={false} inherit className="home-line-title" title="Open its conversation" onClick={() => setView({ kind: "conversation", id: l.conversation! })}>{l.title}</LinkButton>
                : <span className="home-line-title">{l.title}</span>}
              <span className="meta">{l.says}</span>
            </span>
            {l.url && <a className="home-line-out" href={l.url} target="_blank" rel="noopener noreferrer" title={l.kind === "ticket" ? "Open the ticket" : "Open the pull request"} aria-label={`Open ${l.title} in a new tab`}><Icon name="link" /></a>}
            {l.act && !day && <Button small disabled={busy === l.title} aria-label={busy === l.title ? undefined : `${ACT[l.act.do].replace("…", "")}: ${l.title}`} onClick={() => act(l)}>{busy === l.title ? "Starting…" : ACT[l.act.do]}</Button>}
          </li>
        ))}
      </ul>
      {hint && <div className="meta">{hint}</div>}
    </section>
  );

  // Cards for your tickets, what's upcoming and your recent work: each the catalog's Plate, as every record in the
  // app is. A ticket's reads top down: its key with the link to it, the title, a line on where the tracker has it
  // (a dot for the state, then priority and how long it's been quiet), and a foot with where it stands here and its
  // one next step. Any other card has its Stamp (or, for a conversation, the mark before its title) in its head and
  // a line and its next step in the foot. A card with somewhere to go opens it from anywhere on the card; the link
  // and the step sit above that.
  type Mark = { status: "done" | "run" | "fail"; statusLabel: string };
  type Card = { id: string; tag?: string; meta?: string; stamp?: ReactNode; ticket?: { status?: string }; mark?: Mark; title: string; name?: string; open?: () => void; foot?: string; url?: string; urlTitle?: string; line?: BriefLine };
  const card = (c: Card) => {
    const action = c.line?.act && !day && <Button small disabled={busy === c.line.title} aria-label={busy === c.line.title ? undefined : `${ACT[c.line.act.do].replace("…", "")}: ${c.title}`} onClick={() => act(c.line!)}>{busy === c.line.title ? "Starting…" : ACT[c.line.act.do]}</Button>;
    const link = c.url && <a className="home-line-out" href={c.url} target="_blank" rel="noopener noreferrer" title={c.urlTitle} aria-label={`Open ${c.name ?? c.title} in a new tab`}><Icon name="link" /></a>;
    const title = c.open ? <LinkButton icon={false} inherit className="opens-title" aria-label={c.name ?? c.title} title="Open its conversation" onClick={c.open}>{c.title}</LinkButton> : c.title;
    if (c.ticket) {
      const state = [c.ticket.status, c.meta].filter(Boolean).join(" · ");
      return (
        <li key={c.id}>
          <Plate className={cx("home-ticket", c.open && "plate-opens")} no={c.tag || undefined} title={title} action={link || undefined}
            foot={(c.foot || action) && <><span className="pc-meta">{c.foot}</span>{action}</>}>
            {state && <div className="pc-plate__body home-ticket-state">{c.ticket.status && <span className={cx("home-ticket-dot", stateTone(c.ticket.status))} aria-hidden="true" />}{state}</div>}
          </Plate>
        </li>
      );
    }
    const words = [c.meta, c.foot].filter(Boolean).join(" · ");
    return (
      <li key={c.id}>
        <Plate className={cx(c.open && "plate-opens")} no={c.tag || undefined} status={c.mark?.status} statusLabel={c.mark?.statusLabel} stamp={c.stamp} title={title}
          foot={(words || link || action) && <><span className="pc-meta">{words}</span>{link}{action}</>} />
      </li>
    );
  };
  const cards = (title: string, items: Card[], count = true) => !!items.length && (
    <section>
      <div className="section-label">{title}{count ? ` · ${items.length}` : ""}</div>
      <ul className="plate-grid home-cards">{items.map(card)}</ul>
    </section>
  );
  // A ticket's line says where its tracker has it ("In Progress · High") and, for one under way, where it stands here last.
  const ticketCard = (l: BriefLine, underWay: boolean): Card => {
    const [, key = "", summary = l.title] = /^([A-Z][A-Z0-9]+-\d+)\s+(.*)$/.exec(l.title) ?? [];
    const parts = l.says.split(" · "), here = underWay ? parts.pop() : undefined, [status, ...rest] = parts;
    const quiet = quietFor(l.changed, false);
    return { id: l.title, tag: key, meta: [...rest, quiet].filter(Boolean).join(" · "), ticket: { status }, title: summary, name: l.title, foot: here, url: l.url, urlTitle: "Open the ticket", line: l, ...(l.conversation ? { open: () => setView({ kind: "conversation", id: l.conversation! }) } : {}) };
  };
  // A scheduled job: what it is, and when it runs.
  const jobCard = (l: BriefLine): Card => ({ id: `job:${l.title}`, stamp: <Stamp>Scheduled</Stamp>, title: l.title, foot: l.says, line: l });

  return (<>
    <HomeSky ref={sky} />
    <div className="feed pc-dock-feed proj-page home" onScroll={(ev) => sky.current?.scrolled(ev.currentTarget.scrollTop)}>
      <header className="home-hero">
        <div className="home-date">{weekday(now)}, {date(now)}<TrickOrTreat /></div>
        <h2>{greeting(now, home?.name)}</h2>
        <p className="home-kickoff" role="status">
          {!home ? "One moment: reading where things stand…" : brief ? kickoff(brief, day ? 0 : held.length, day ? undefined : inbox) : inbox.waiting ? `${waitingLine(inbox)} There's no brief yet.` : held.length ? `${heldLine(held.length)} There's no brief yet.` : "There's no brief yet. Write one, and this is where your day starts: what's waiting on you, your tickets, what's upcoming and your notes."}
        </p>
        <div className="home-hero-foot">
          <span className="meta">{brief ? (day ? `The brief for ${date(day)}.` : fresh ? `Written ${when(brief.written)}.` : `This is ${briefFrom(brief.day, home?.today ?? brief.day)}.`) : ""}</span>
          {!!home?.days.length && (
            <Select aria-label="Which day's brief" value={day ?? ""} onChange={(ev) => setDay(ev.target.value || null)}>
              <option value="">Latest brief</option>
              {home.days.filter((d) => d !== home.brief?.day).map((d) => <option key={d} value={d}>{date(d)}</option>)}
            </Select>
          )}
          <Button small disabled={busy === "brief"} title="Look at GitHub, Jira and Linear again and write today's brief now" onClick={rewrite}>{busy === "brief" ? "Writing…" : fresh ? "Write it again" : "Write today's brief"}</Button>
        </div>
      </header>
      {note && <Banner tone="bad" title={note} />}
      {home && !day && <KeptNote at={homeAt} error={homeError} />}
      {!day && <RunsOn S={S} refresh={refresh} onOpenSettings={onOpenSettings} />}

      {!home && !note && (
        <Skeleton label="Reading where things stand" className="home-skeleton">
          <Bone w="18%" /><Bone className="bone-card" /><Bone w="22%" /><Bone className="bone-card" />
        </Skeleton>
      )}

      {/* Your week, when Google Calendar is linked and Google still takes the sign-in. */}
      {!day && S.gcal?.connected && !S.gcal.broken && <WeekCalendar now={now} />}

      {blank && onExample && (
        <section aria-label="Requests to try">
          <div className="section-label">New here? Try one of these</div>
          <div className="examples home-examples">
            {examples().map((text) => <Button key={text} title="Put this in the message box" onClick={() => onExample(text)}>{text}</Button>)}
          </div>
          <div className="meta">Pressing one puts it in the message box below: change it as you like, then send.</div>
        </section>
      )}

      {last && !day && (
        <section>
          <div className="section-label">Where you left off</div>
          <Plate title={last.title} {...mark(last)}
            action={<Button small variant="primary" onClick={() => setView({ kind: "conversation", id: last.id })}>Pick it back up</Button>}
            foot={<span className="pc-meta">{[nameOf(last.project), last.jira ?? last.linear, when(last.updated)].filter(Boolean).join(" · ")}</span>} />
        </section>
      )}

      {held.length > 0 && !day && (
        <section>
          <div className="section-label">Ready to start · {held.length}</div>
          <div className="home-held-cards">
            {held.map((h) => (
              <Held key={h.ask}
                title={<LinkButton icon={false} inherit className="home-held-title" title="Open its conversation" onClick={() => setView({ kind: "conversation", id: h.conversation })}>{h.title}</LinkButton>}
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

      {removing && (
        <Confirm title="Remove this plan?" action="Remove the plan" danger onConfirm={() => void removePlan(removing)} onCancel={() => setRemoving(null)}>
          <p>“{removing.title}”, approved {when(removing.held)}, comes off Ready to start and won't be started. Its conversation stays as it is.</p>
        </Confirm>
      )}

      {!day && home?.offers.map((o) => <OfferCard key={o.key} offer={o} onDone={() => void load()} />)}
      {!day && home?.night && <NightCard night={home.night} onOpenMemory={onOpenMemory} onOpenInbox={onOpenInbox} onDone={() => void load()} />}

      {!day && (inbox.total > 0 || found.length > 0) && (
        <section aria-label={inbox.waiting || found.length ? "Waiting on you" : "New in the inbox"}>
          <div className="section-label">{inbox.waiting ? `Waiting on you · ${inbox.waiting}` : found.length ? "Waiting on you" : "New in the inbox"}</div>
          {(preview.length > 0 || found.length > 0) && (
            <ul className="list home-lines">
              {preview.map((l) => (
                <li className="home-line" key={l.key}>
                  <span className="home-line-text">
                    <LinkButton icon={false} inherit className="home-line-title" title="Open the Inbox, where this is answered" onClick={onOpenInbox}>{l.title}</LinkButton>
                    <span className="meta">{l.says}</span>
                  </span>
                </li>
              ))}
              {found.slice(0, Math.max(0, 4 - preview.length)).map((l) => (
                <li className="home-line" key={`${l.kind}:${l.title}`}>
                  <span className="home-line-text">
                    <LinkButton icon={false} inherit className="home-line-title" title="Open the Inbox, where its next step is" onClick={onOpenInbox}>{l.title}</LinkButton>
                    <span className="meta">{l.says} · from the brief</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="home-inbox-foot">
            <Button small variant="primary" onClick={onOpenInbox}>Open the inbox</Button>
            <span className="meta">{[inboxLabel(inbox), more > 0 ? `${more} more in the Inbox` : ""].filter(Boolean).join(" · ") || "Each has its next step in the Inbox."}</span>
          </div>
        </section>
      )}

      {brief && (
        <>
          {day && section("Waiting on you", brief.needs)}
          {/* Today on your calendar: on today's page the week above already shows it, so this is for a day looked back on (or when the week can't show). */}
          {brief.calendar && (day || !S.gcal?.connected || !!S.gcal.broken) && (
            <section aria-label="Today on your calendar">
              <div className="section-label">{day ? "That day on your calendar" : "Today on your calendar"} · {brief.calendar.events.length}{brief.calendar.more ? "+" : ""}</div>
              {brief.calendar.events.length ? (
                <ul className="list home-lines">
                  {brief.calendar.events.map((e) => (
                    <li className="home-line" key={e.id}>
                      <span className="home-line-text">
                        <span className="home-line-title">{e.title}</span>
                        <span className="meta">{[e.allDay ? "All day" : `${clock(e.start)}–${clock(e.end)}`, e.location, e.answer === "needsAction" ? "not answered" : e.answer].filter(Boolean).join(" · ")}</span>
                      </span>
                      {e.url && <a className="home-line-out" href={e.url} target="_blank" rel="noopener noreferrer" title="Open in Google Calendar" aria-label={`Open ${e.title} in Google Calendar`}><Icon name="link" /></a>}
                    </li>
                  ))}
                </ul>
              ) : <div className="meta">Nothing on the calendars you picked.</div>}
            </section>
          )}
          {section("In motion", brief.moving)}
          {cards("Your tickets", brief.tickets.map((l) => ticketCard(l, true)))}
          {cards("Waiting on others", (brief.others ?? []).map((l) => ticketCard(l, true)))}
          {cards("Upcoming", brief.next.map((l) => l.kind === "job" ? jobCard(l) : ticketCard(l, false)))}
          {brief.yourNotes.length > 0 && (
            <section>
              <div className="section-label">Your notes · {brief.yourNotes.length}</div>
              <ul className="plate-grid home-notes">
                {brief.yourNotes.map((n) => (
                  <li key={n.id}>
                    <Plate className="plate-opens note-plate" title={<LinkButton icon={false} inherit className="opens-title" title="Open this note" onClick={() => onOpenNote(n.id)}>{n.title}</LinkButton>}
                      foot={<span className="pc-meta">{when(n.updated)}</span>}>
                      {n.text && n.text !== n.title && <PlateBody><span className="note-card-text">{n.text}</span></PlateBody>}
                    </Plate>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {(brief.done.finished.length > 0 || brief.done.merged.length > 0) && (
            <section>
              <div className="section-label">Since last time</div>
              <div className="home-since">
                {brief.done.finished.map((f) => <LinkButton icon={false} inherit key={f.conversation} className="home-since-item" onClick={() => setView({ kind: "conversation", id: f.conversation })}><Pill>{f.title} · {f.runs} {plural(f.runs, "run")} finished</Pill></LinkButton>)}
                {brief.done.merged.map((m) => <a key={m.url} className="home-since-item" href={m.url} target="_blank" rel="noopener noreferrer"><Pill>{m.title} · merged</Pill></a>)}
              </div>
              <div className="meta">{brief.done.requests} {plural(brief.done.requests, "request")}{brief.done.byMae ? `, ${brief.done.byMae} of them started by ${outpostName()}` : ""}{brief.done.cost ? ` · ${money(brief.done.cost)} at API prices` : ""}</div>
            </section>
          )}
          <BriefMemory memory={brief.memory} S={S} refresh={refresh} onOpenMemory={onOpenMemory} />
          {!!brief.news?.length && (
            <section>
              <div className="section-label">AI news for Outpost · {brief.news.length}</div>
              <ul className="list home-lines">
                {brief.news.map((x) => (
                  <li className="home-line" key={x.url}>
                    <span className="home-line-text">
                      <span className="home-line-title">{x.title}</span>
                      <span className="meta">{[x.says, x.why].filter(Boolean).join(" ")}</span>
                    </span>
                    <a className="home-line-out" href={x.url} target="_blank" rel="noopener noreferrer" title="Open the source" aria-label={`Open ${x.title} in a new tab`}><Icon name="link" /></a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {brief.notes.map((n) => <Banner key={n} tone="wait" title={n} />)}
        </>
      )}

      {!day && cards("Recent work", recent.map((c) => ({
        id: c.id, tag: c.jira ?? c.linear, meta: nameOf(c.project), mark: mark(c), title: c.title,
        open: () => setView({ kind: "conversation", id: c.id }), foot: when(c.updated),
      })), false)}
    </div>
  </>);
}
