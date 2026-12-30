// The + menu's Slack panel: your channels (public and private; no direct messages), a channel's
// latest messages, a thread, and a search of messages. Attach takes a thread, or one message, into
// the message you're writing: it's read when the message is sent (Composer.tsx). Link ties a thread
// to the conversation without reading it to anyone: it shows in the conversation's heading
// (SlackLinks.tsx), which opens it with SlackThread, the thread's view here.
//
// Every list is one call when you open it and one more each time you ask for the next page:
// Slack counts these against its limits, so nothing here polls or reads ahead, and the message
// search runs when you press Enter, not as you type. When Slack says to wait, the wait is shown
// with a button to try again. An answer the outpost couldn't read into rows is shown as it came,
// with nothing to attach on it.

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { dateTime, shortDate, timeOfDay } from "../../../src/shared/dates.ts";
import { slackDate, type SlackNames } from "../../../src/shared/slackmrkdwn.ts";
import { Banner, Button, Input, Menu, MenuItem } from "../parts/parts.tsx";
import { slackChannel, slackChannels, slackSearch, slackThread, type ChannelPage, type SlackGot, type SlackState, type ThreadPage } from "../services/slackmcp.service.ts";
import type { SlackChannel, SlackHit, SlackMessage, SlackRef } from "../types/camp.ts";
import { Bone, Skeleton } from "./Skeleton.tsx";
import { SlackText } from "./SlackText.tsx";

type Named = { id: string; name: string };
type View = { at: "channels" } | { at: "channel"; channel: Named } | { at: "thread"; channel: Named; ts: string; back: View };

// When a message was sent: the day and the time, with the year when it isn't this one.
export function slackWhen(ts: string, now = new Date()): string {
  const d = slackDate(ts);
  return !d ? "" : d.getFullYear() === now.getFullYear() ? `${shortDate(d)}, ${timeOfDay(d)}` : dateTime(d);
}
const replyCount = (n: number) => `${n} ${n === 1 ? "reply" : "replies"}`;

// One list, read a page at a time. key: what's listed (null: nothing is asked). ask: one page.
// join: how a later page goes in with what's there (a thread's older replies go under its first message).
type Trouble = { say: string; wait?: number; connect?: boolean };
type Listed<Page, Row> = { rows: Row[]; first?: Page; raw: string[]; next?: string; loading: boolean; trouble?: Trouble; more: () => void; again: () => void };
function useSlackList<Page extends object, Row>(key: string | null, ask: (cursor?: string) => Promise<SlackGot<Page>>, rowsOf: (page: Page) => Row[], join: (had: Row[], more: Row[]) => Row[] = (a, b) => [...a, ...b]): Listed<Page, Row> {
  const [got, setGot] = useState<Omit<Listed<Page, Row>, "more" | "again">>({ rows: [], raw: [], loading: !!key });
  const turn = useRef(0);
  const load = useCallback(async (cursor: string | undefined, fresh: boolean) => {
    const mine = fresh ? ++turn.current : turn.current;
    setGot((g) => (fresh ? { rows: [], raw: [], loading: true } : { ...g, loading: true, trouble: undefined }));
    const page = await ask(cursor);
    if (mine !== turn.current) return;
    setGot((g) => {
      const had = { ...g, loading: false };
      if ("failed" in page) return { ...had, trouble: { say: page.failed } };
      if ("wait" in page) return { ...had, trouble: { say: page.say, wait: page.wait } };
      if ("not" in page) return { ...had, trouble: { say: page.say, connect: true } };
      if ("raw" in page) return { ...had, raw: [...had.raw, page.raw], next: page.next };
      return { ...had, rows: join(had.rows, rowsOf(page)), first: had.first ?? page, next: page.next };
    });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = useRef<string | undefined>(undefined); // the page that was asked for last, to ask for it again
  useEffect(() => { last.current = undefined; if (key) void load(undefined, true); else { turn.current++; setGot({ rows: [], raw: [], loading: false }); } }, [key, load]);
  return { ...got, more: () => { last.current = got.next; void load(got.next, false); }, again: () => void load(last.current, last.current === undefined) };
}

// What a list says besides its rows: that it's being asked for, what Slack sent that couldn't be
// read into rows, that Slack said to wait or something went wrong, and the way to the next page.
function ListEnds({ list, asking, older, empty, onConnect }: { list: Listed<object, unknown>; asking: string; older: string; empty: string; onConnect: () => void }) {
  return (
    <>
      {list.raw.map((text, i) => <pre key={i} className="slack-raw" aria-label="Slack's answer, as it came">{text}</pre>)}
      {list.loading && <Skeleton label={asking} className="menu-skeleton"><Bone w="85%" /><Bone w="70%" /><Bone w="78%" /></Skeleton>}
      {list.trouble && (
        <Banner tone={list.trouble.wait ? "wait" : "bad"} title={list.trouble.say}
          actions={list.trouble.connect ? <Button small onClick={onConnect}>Open Connectors</Button> : <Button small onClick={list.again}>Try again</Button>} />
      )}
      {!list.loading && !list.trouble && !list.rows.length && !list.raw.length && <div className="menu-tip">{empty}</div>}
      {!list.loading && !list.trouble && list.next && <div className="slack-more"><Button variant="quiet" small onClick={list.more}>{older}</Button></div>}
    </>
  );
}

// One message: who, when, what they wrote, and what can be done with it.
function Row({ m, names, where, clamp, children }: { m: SlackMessage; names: SlackNames; where?: string; clamp?: boolean; children?: ReactNode }) {
  return (
    <li className="slack-row">
      <div className="slack-row-head"><b>{m.user.name}</b><small>{[where, slackWhen(m.ts)].filter(Boolean).join(" · ")}</small></div>
      <div className={clamp ? "slack-row-text slack-clamp" : "slack-row-text"}><SlackText text={m.text} names={names} /></div>
      {children && <div className="slack-row-acts">{children}</div>}
    </li>
  );
}
// What a channel's row says under its name: that it's private or archived, then its topic (or what
// it's for) on one line, its markup read.
function about(c: SlackChannel): ReactNode {
  const marks = [c.kind === "private" ? "private" : "", c.archived ? "archived" : ""].filter(Boolean).join(" · ");
  const topic = (c.topic || c.purpose || "").replace(/\s+/g, " ").trim();
  return <>{marks}{marks && topic ? " · " : ""}{topic && <SlackText text={topic} links={false} />}</>;
}
const namesIn = (rows: SlackMessage[]): SlackNames => { const known = new Map(rows.map((m) => [m.user.id, m.user.name])); return (id) => known.get(id); };

// A thread, read afresh: the message it hangs from, then its replies, the older ones a page at a
// time. head: what goes over it, told how many replies it has and the message it hangs from.
export function SlackThread({ channel, ts, on = true, head, onConnect }: { channel: Named; ts: string; on?: boolean; head?: (total: number | undefined, first: SlackMessage | undefined) => ReactNode; onConnect: () => void }) {
  const thread = useSlackList<ThreadPage, SlackMessage>(on ? `thread ${channel.id} ${ts}` : null, (cursor) => slackThread(channel.id, ts, cursor), (p) => p.rows,
    // Older replies: under the message the thread hangs from, over the ones already there.
    (had, more) => (had.length ? [had[0], ...more.filter((m) => !had.some((h) => h.ts === m.ts)), ...had.slice(1)] : more));
  const first = thread.rows[0];
  return (
    <>
      {head?.(thread.first?.replies, first)}
      <ul className="slack-rows" aria-label="Thread">
        {first && <Row m={first} names={namesIn(thread.rows)} />}
        {!thread.loading && !thread.trouble && thread.next && <li className="slack-more"><Button variant="quiet" small onClick={thread.more}>Older replies</Button></li>}
        {thread.rows.slice(1).map((m) => <Row key={m.ts} m={m} names={namesIn(thread.rows)} />)}
      </ul>
      <ListEnds list={{ ...thread, next: undefined }} asking="Asking Slack…" older="" empty="Slack sent nothing for this thread." onConnect={onConnect} />
    </>
  );
}

const LINK = "Link to this conversation: it shows in the conversation's heading, and nothing of it is read to anyone";
// onLink: a thread tied to the conversation without being read (none: the panel only attaches).
export function SlackPicker({ state, onPick, onLink, onConnect }: { state: SlackState | null; onPick: (ref: SlackRef) => void; onLink?: (ref: SlackRef) => void; onConnect: () => void }) {
  const [view, setView] = useState<View>({ at: "channels" });
  const [query, setQuery] = useState("");
  const [prefix, setPrefix] = useState("");       // the channel names asked for, once typing pauses
  const [searched, setSearched] = useState("");   // the words a message search was run for (Enter)
  const on = state?.state === "connected" && !state.held;
  const typed = query.trim();
  useEffect(() => {
    const t = setTimeout(() => setPrefix(typed.replace(/^#/, "").toLowerCase()), typed ? 250 : 0);
    return () => clearTimeout(t);
  }, [typed]);
  const go = (to: View) => { setView(to); setQuery(""); setSearched(""); };

  const inChannel = view.at === "channel" ? view.channel : undefined;
  const channels = useSlackList<{ rows: SlackChannel[] }, SlackChannel>(on && view.at === "channels" ? `channels ${prefix}` : null, (cursor) => slackChannels({ prefix: prefix || undefined, cursor }), (p) => p.rows);
  // Your channels as first listed, so a name can be found by its middle too (Slack matches from the start).
  const all = useRef<SlackChannel[]>([]);
  if (!prefix && channels.rows.length) all.current = channels.rows;
  const shownChannels = prefix ? [...channels.rows, ...all.current.filter((c) => c.name.toLowerCase().includes(prefix) && !channels.rows.some((r) => r.id === c.id))] : channels.rows;
  const messages = useSlackList<ChannelPage, SlackMessage>(on && inChannel && !searched ? `channel ${inChannel.id}` : null, (cursor) => slackChannel(inChannel!.id, cursor), (p) => p.rows);
  const hits = useSlackList<{ rows: SlackHit[] }, SlackHit>(on && searched && view.at !== "thread" ? `search ${inChannel?.id ?? ""} ${searched}` : null, (cursor) => slackSearch(searched, { channel: inChannel?.id, cursor }), (p) => p.rows);

  if (!state) return <Skeleton label="Asking about Slack…" className="menu-skeleton"><Bone w="85%" /><Bone w="70%" /></Skeleton>;
  if (state.state !== "connected") {
    return (
      <div className="menu-tip jira-off">{state.say ?? "Slack can't be read right now."}
        {state.state !== "none" && <Button small onClick={onConnect}>Open Connectors</Button>}
      </div>
    );
  }
  if (state.held) return <div className="menu-tip jira-off">{state.held}</div>;

  const search = (ev: FormEvent) => { ev.preventDefault(); setSearched(typed); };
  const box = (label: string, placeholder: string) => (
    <form className="fly-pad" onSubmit={search}>
      <Input type="search" autoFocus aria-label={label} placeholder={placeholder} value={query} autoComplete="off" spellCheck={false}
        onChange={(ev) => { setQuery(ev.target.value); if (ev.target.value.trim() !== searched) setSearched(""); }} />
    </form>
  );
  const head = (back: View, title: ReactNode, act?: ReactNode) => (
    <div className="slack-head">
      <Button variant="quiet" small icon="chevronLeft" aria-label="Back" onClick={() => go(back)} />
      <b>{title}</b>
      {act}
    </div>
  );
  const refOf = (channel: Named, m: SlackMessage, permalink?: string, threadTs?: string): SlackRef => ({ channel: channel.id, ts: threadTs ?? m.ts, name: channel.name, ...(permalink ? { permalink } : {}), ...(m.replies !== undefined ? { replies: m.replies } : {}) });
  const attach = (channel: Named, m: SlackMessage, permalink?: string, threadTs?: string) => onPick(refOf(channel, m, permalink, threadTs));
  // Linked: the thread, with the words of the message it hangs from when this is that message (they title it).
  const linkTo = (channel: Named, m: SlackMessage, permalink?: string, threadTs?: string) => onLink && (
    <Button variant="quiet" small title={LINK} onClick={() => onLink({ ...refOf(channel, m, permalink, threadTs), link: true, ...(threadTs && threadTs !== m.ts ? {} : { text: m.text }) })}>Link</Button>
  );
  const hitRows = (
    <>
      <ul className="slack-rows" aria-label="Messages found">
        {hits.rows.map((h) => {
          const at = h.threadTs ?? h.ts;
          return (
            <Row key={`${h.channel.id} ${h.ts}`} m={h} names={namesIn(hits.rows)} where={inChannel ? undefined : `#${h.channel.name}`} clamp>
              {(h.threadTs || !!h.replies) && <Button variant="quiet" small onClick={() => go({ at: "thread", channel: h.channel, ts: at, back: view })}>{h.replies ? replyCount(h.replies) : "Open thread"}</Button>}
              {linkTo(h.channel, h, h.permalink, h.threadTs)}
              <Button small title="Attach to your message: read when it's sent" onClick={() => attach(h.channel, h, h.permalink, h.threadTs)}>{h.threadTs || h.replies ? "Attach thread" : "Attach"}</Button>
            </Row>
          );
        })}
      </ul>
      <ListEnds list={hits} asking="Searching Slack…" older="More results" empty="No messages match." onConnect={onConnect} />
    </>
  );

  if (view.at === "thread") {
    return (
      <SlackThread channel={view.channel} ts={view.ts} on={on} onConnect={onConnect} head={(total, first) => head(view.back, <>Thread in #{view.channel.name}{total !== undefined ? <small> · {replyCount(total)}</small> : null}</>, <>
        {onLink && <Button variant="quiet" small title={LINK} onClick={() => onLink({ channel: view.channel.id, ts: view.ts, name: view.channel.name, link: true, ...(first ? { text: first.text } : {}) })}>Link to this conversation</Button>}
        <Button variant="primary" small title="Attach to your message: read when it's sent" onClick={() => onPick({ channel: view.channel.id, ts: view.ts, name: view.channel.name, replies: first?.replies ?? total ?? 0 })}>Attach thread</Button>
      </>)} />
    );
  }
  if (view.at === "channel") {
    return (
      <>
        {head({ at: "channels" }, `#${view.channel.name}`)}
        {box(`Search #${view.channel.name}`, "Words, then Enter to search here…")}
        {searched ? hitRows : (
          <>
            <ul className="slack-rows" aria-label={`Messages in #${view.channel.name}`}>
              {messages.rows.map((m) => (
                <Row key={m.ts} m={m} names={namesIn(messages.rows)} clamp>
                  {!!m.replies && <Button variant="quiet" small onClick={() => go({ at: "thread", channel: view.channel, ts: m.ts, back: view })}>{replyCount(m.replies)}</Button>}
                  {/* (In a channel a message with no count has no thread under it: the chip can say so.) */}
                  {linkTo(view.channel, m)}
                  <Button small title="Attach to your message: read when it's sent" onClick={() => attach(view.channel, { ...m, replies: m.replies ?? 0 })}>{m.replies ? "Attach thread" : "Attach"}</Button>
                </Row>
              ))}
            </ul>
            <ListEnds list={messages} asking="Asking Slack…" older="Older messages" empty="Nothing in this channel yet." onConnect={onConnect} />
          </>
        )}
      </>
    );
  }
  return (
    <>
      {box("Find a Slack channel, or search messages", "A channel's name, or words then Enter…")}
      {typed && !searched && <div className="slack-more"><Button variant="quiet" small icon="search" onClick={() => setSearched(typed)}>Search messages for “{typed}”</Button></div>}
      {searched ? hitRows : (
        <>
          <div className="menu-label">{prefix ? "Channels" : "Your channels"}</div>
          {shownChannels.length > 0 && (
            <Menu label="Slack channels" className="fly-rows">
              {shownChannels.map((c) => (
                <MenuItem key={c.id} title={`Open #${c.name}`} onClick={() => go({ at: "channel", channel: { id: c.id, name: c.name } })}>
                  <span className="fly-row"><b>#{c.name}</b><small>{about(c)}</small></span>
                </MenuItem>
              ))}
            </Menu>
          )}
          <ListEnds list={{ ...channels, rows: shownChannels }} asking="Asking Slack…" older="More channels" empty={prefix ? "No channel of yours starts with that. Press Enter to search messages." : "You aren't in any channels."} onConnect={onConnect} />
        </>
      )}
    </>
  );
}
