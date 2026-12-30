// What the + menu's Slack panel (components/SlackPicker.tsx), a linked thread's dialog
// (components/SlackLinks.tsx) and the Slack view (SlackView.tsx) all draw Slack with: a list read
// a page at a time, a message's row, a channel's line, and a thread read afresh.
//
// Every list is one call when it's first shown and one more each time you ask: for the next page,
// or to read it again (Refresh). Slack counts these against its limits, so nothing here polls,
// reads ahead or reads again by itself. A list keeps what it last read and when; a Refresh that
// fails leaves that as it was and says why. When Slack says to wait, the wait counts down (a
// clock on the page: nothing is asked) and the list is asked again only when you ask. An answer
// the outpost couldn't read into rows is shown as it came.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { dateTime, shortDate, timeOfDay } from "../../../src/shared/dates.ts";
import { slackDate, type SlackNames } from "../../../src/shared/slackmrkdwn.ts";
import { Banner, Button } from "../parts/parts.tsx";
import { slackThread, type SlackGot, type ThreadPage } from "../services/slackmcp.service.ts";
import type { SlackChannel, SlackMessage, SlackRef } from "../types/camp.ts";
import { Bone, Skeleton } from "../components/Skeleton.tsx";
import { SlackText } from "../components/SlackText.tsx";

export type Named = { id: string; name: string };

// When a message was sent: the day and the time, with the year when it isn't this one.
export function slackWhen(ts: string, now = new Date()): string {
  const d = slackDate(ts);
  return !d ? "" : d.getFullYear() === now.getFullYear() ? `${shortDate(d)}, ${timeOfDay(d)}` : dateTime(d);
}
export const replyCount = (n: number) => `${n} ${n === 1 ? "reply" : "replies"}`;

// The seconds left until a time (ms), counted down on the page's own clock; 0 once it's passed.
export function useLeft(until: number | undefined): number {
  const left = () => (until ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : 0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!until || until <= Date.now()) return;
    const t = setInterval(() => { tick((n) => n + 1); if (until <= Date.now()) clearInterval(t); }, 1000);
    return () => clearInterval(t);
  }, [until]);
  return left();
}

// One list, read a page at a time. key: what's listed (null: nothing is asked). ask: one page
// (now: you asked for it again, so the outpost asks Slack whatever it has in memory). join: how a
// later page goes in with what's there (a thread's older replies go under its first message).
// at: when what's shown was read (ms). until: when Slack takes calls again, after it said to wait.
export type Trouble = { say: string; until?: number; connect?: boolean };
// loading: a first read or a next page is on its way. refreshing: it's being read again, what was last read still showing.
export type Listed<Page, Row> = { rows: Row[]; first?: Page; raw: string[]; next?: string; at?: number; loading: boolean; refreshing?: boolean; trouble?: Trouble; more: () => void; again: () => void; refresh: () => void };
type How = "fresh" | "more" | "refresh";
export function useSlackList<Page extends object, Row>(key: string | null, ask: (cursor: string | undefined, now: boolean) => Promise<SlackGot<Page>>, rowsOf: (page: Page) => Row[], join: (had: Row[], more: Row[]) => Row[] = (a, b) => [...a, ...b]): Listed<Page, Row> {
  const [got, setGot] = useState<Omit<Listed<Page, Row>, "more" | "again" | "refresh">>({ rows: [], raw: [], loading: !!key });
  const turn = useRef(0);
  const last = useRef<{ cursor?: string; how: How }>({ how: "fresh" }); // what was asked for last, to ask for it again
  const load = useCallback(async (cursor: string | undefined, how: How) => {
    const mine = how === "more" ? turn.current : ++turn.current;
    last.current = { cursor, how };
    setGot((g) => (how === "fresh" ? { rows: [], raw: [], loading: true } : how === "more" ? { ...g, loading: true, trouble: undefined } : { ...g, refreshing: true, trouble: undefined }));
    const page = await ask(cursor, how === "refresh");
    if (mine !== turn.current) return;
    setGot((g) => {
      const had = { ...g, loading: false, refreshing: false };
      if ("failed" in page) return { ...had, trouble: { say: page.failed } };
      if ("wait" in page) return { ...had, trouble: { say: page.say, until: Date.now() + page.wait * 1000 } };
      if ("not" in page) return { ...had, trouble: { say: page.say, connect: true } };
      // (A list read again starts over: what was read before gives way to what's there now.)
      const at = how === "more" ? had.at : (page as { at?: number }).at ?? Date.now();
      if ("raw" in page) return { ...had, ...(how === "more" ? { raw: [...had.raw, page.raw] } : { rows: [], first: undefined, raw: [page.raw] }), next: page.next, at };
      return how === "more" ? { ...had, rows: join(had.rows, rowsOf(page)), first: had.first ?? page, next: page.next } : { ...had, rows: rowsOf(page), first: page, raw: [], next: page.next, at };
    });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (key) void load(undefined, "fresh"); else { turn.current++; setGot({ rows: [], raw: [], loading: false }); } }, [key, load]);
  return {
    ...got,
    more: () => void load(got.next, "more"),
    again: () => void load(last.current.cursor, last.current.how === "fresh" && got.at ? "refresh" : last.current.how),
    refresh: () => { if (key) void load(undefined, got.at ? "refresh" : "fresh"); },
  };
}

// What a list says besides its rows: that it's being asked for, what Slack sent that couldn't be
// read into rows, that Slack said to wait (counted down) or something went wrong, and the way to
// the next page.
export function ListEnds({ list, asking, older, empty, onConnect }: { list: Listed<object, unknown>; asking: string; older: string; empty: ReactNode; onConnect: () => void }) {
  const left = useLeft(list.trouble?.until);
  const waits = list.trouble?.until !== undefined;
  return (
    <>
      {list.raw.map((text, i) => <pre key={i} className="slack-raw" aria-label="Slack's answer, as it came">{text}</pre>)}
      {list.loading && <Skeleton label={asking} className="menu-skeleton"><Bone w="85%" /><Bone w="70%" /><Bone w="78%" /></Skeleton>}
      {list.trouble && (
        <Banner tone={waits ? "wait" : "bad"} title={waits ? comeBack(left) : list.trouble.say}
          actions={list.trouble.connect ? <Button small onClick={onConnect}>Open Connectors</Button> : <Button small onClick={list.again}>Try again</Button>} />
      )}
      {!list.loading && !list.trouble && !list.rows.length && !list.raw.length && <div className="menu-tip">{empty}</div>}
      {!list.loading && !list.trouble && list.next && <div className="slack-more"><Button variant="quiet" small onClick={list.more}>{older}</Button></div>}
    </>
  );
}
export const comeBack = (left: number) => (left > 0 ? `Slack is taking no more calls for a moment. Come back in ${left} second${left === 1 ? "" : "s"}.` : "Slack said to wait, and the wait is over.");

// One message: who, when, what they wrote, and what can be done with it. chosen: the one whose
// thread is open beside the list.
export function Row({ m, names, where, clamp, chosen, children }: { m: SlackMessage; names: SlackNames; where?: string; clamp?: boolean; chosen?: boolean; children?: ReactNode }) {
  return (
    <li className={chosen ? "slack-row slack-row-chosen" : "slack-row"} aria-current={chosen || undefined}>
      <div className="slack-row-head"><b>{m.user.name}</b><small>{[where, slackWhen(m.ts)].filter(Boolean).join(" · ")}</small></div>
      <div className={clamp ? "slack-row-text slack-clamp" : "slack-row-text"}><SlackText text={m.text} names={names} /></div>
      {children && <div className="slack-row-acts">{children}</div>}
    </li>
  );
}
// What a channel's row says under its name: that it's private or archived, then its topic (or what
// it's for) on one line, its markup read.
export function about(c: SlackChannel): ReactNode {
  const marks = [c.kind === "private" ? "private" : "", c.archived ? "archived" : ""].filter(Boolean).join(" · ");
  const topic = (c.topic || c.purpose || "").replace(/\s+/g, " ").trim();
  return <>{marks}{marks && topic ? " · " : ""}{topic && <SlackText text={topic} links={false} />}</>;
}
export const namesIn = (rows: SlackMessage[]): SlackNames => { const known = new Map(rows.map((m) => [m.user.id, m.user.name])); return (id) => known.get(id); };

// A thread, read afresh: the message it hangs from, then its replies, the older ones a page at a
// time. head: what goes over it, told how many replies it has, the message it hangs from, and the
// list itself (when it was read, and reading it again).
export function SlackThread({ channel, ts, on = true, head, onConnect }: { channel: Named; ts: string; on?: boolean; head?: (total: number | undefined, first: SlackMessage | undefined, list: Listed<ThreadPage, SlackMessage>) => ReactNode; onConnect: () => void }) {
  const thread = useSlackList<ThreadPage, SlackMessage>(on ? `thread ${channel.id} ${ts}` : null, (cursor) => slackThread(channel.id, ts, cursor), (p) => p.rows,
    // Older replies: under the message the thread hangs from, over the ones already there.
    (had, more) => (had.length ? [had[0], ...more.filter((m) => !had.some((h) => h.ts === m.ts)), ...had.slice(1)] : more));
  const first = thread.rows[0];
  return (
    <>
      {head?.(thread.first?.replies, first, thread)}
      <ul className="slack-rows" aria-label="Thread">
        {first && <Row m={first} names={namesIn(thread.rows)} />}
        {!thread.loading && !thread.trouble && thread.next && <li className="slack-more"><Button variant="quiet" small onClick={thread.more}>Older replies</Button></li>}
        {thread.rows.slice(1).map((m) => <Row key={m.ts} m={m} names={namesIn(thread.rows)} />)}
      </ul>
      <ListEnds list={{ ...thread, next: undefined }} asking="Asking Slack…" older="" empty="Slack sent nothing for this thread." onConnect={onConnect} />
    </>
  );
}

// A thread, or one message, as a message being written or a link carries it. threadTs: the thread
// a search's result is in, when it's a reply.
export const slackRef = (channel: Named, m: SlackMessage, permalink?: string, threadTs?: string): SlackRef =>
  ({ channel: channel.id, ts: threadTs ?? m.ts, name: channel.name, ...(permalink ? { permalink } : {}), ...(m.replies !== undefined ? { replies: m.replies } : {}) });

export const LINK = "Link to this conversation: it shows in the conversation's heading, and nothing of it is read to anyone";
