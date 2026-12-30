// The Slack view (/slack): your channels down the left (public and private; no direct messages),
// the picked channel's messages in the middle, newest first, and a thread beside them when a
// message with replies is chosen. A search of messages takes the middle column's place, and a
// result opens its thread or its channel. Read through Slack's own server, as you.
//
// It only reads, and it isn't Slack: nothing arrives by itself, nothing is marked unread and
// there's no message box. Each column shows what it last read and when, with a Refresh; a column
// is asked for once when it's opened, once more for each older page and each Refresh, and never
// on a timer, since Slack counts every call. When Slack says to wait, the column says for how
// long and its Refresh counts down.
//
// What can be done with a message or a thread is what the rest of the page already does:
//   Attach to message   into the message box of the conversation you came from, and back to it
//                       (the + menu's Attach: read when the message is sent, and linked by the send)
//   Start a conversation   the same, in a new conversation
//   Link to this conversation   tied to it without being read (the + menu's Link)
//   Open in Slack       when its address is known
//   Post to Slack       only on a thread already linked to that conversation: its dialog (SlackPost.tsx)
// Under a project that takes nothing of Slack's the view still reads (it shows Slack to you, not
// to the crew), and the first three are off, with the reason.
//
// Fetched when it's opened: the first screen doesn't draw it. The lists, rows and thread are the
// + menu's own (rows.tsx).

import { Suspense, useEffect, useState, type FormEvent, type ReactNode } from "react";
import "../styles/slack-view.css";
import { shortDate, timeOfDay } from "../../../src/shared/dates.ts";
import { Banner, Button, EmptyState, IconButton, Input, MenuButton, MenuItem, MenuLabel, NavItem, NavList } from "../parts/parts.tsx";
import { complain } from "../components/StatusLine.tsx";
import { Bone, Skeleton } from "../components/Skeleton.tsx";
import { errorText } from "../services/api.service.ts";
import { say } from "../services/bus.service.ts";
import { lazyView } from "../services/build.service.ts";
import { linkSlack } from "../services/slacklinks.service.ts";
import { slackChannel, slackChannels, slackSearch, slackState, type ChannelPage, type SlackState } from "../services/slackmcp.service.ts";
import type { View } from "../feed/conversation.ts";
import { serverTile } from "../settings/sections.ts";
import type { CampState, SlackChannel, SlackHit, SlackLinked, SlackMessage, SlackRef } from "../types/camp.ts";
import { ListEnds, Row, SlackThread, about, namesIn, replyCount, slackRef, useLeft, useSlackList, type Listed, type Named } from "./rows.tsx";

const SlackPost = lazyView(() => import("../components/SlackPost.tsx").then((m) => ({ default: m.SlackPost })));

type Props = {
  S: CampState;
  from: View;                                    // where you were last talking: a conversation, or a new one
  onAttach: (ref: SlackRef, to: View) => void;   // into that page's message, and to it
};
// A message, or the thread under it, as the actions take it. ts: the message the thread hangs
// from. text: that message's words, when this is it (they title a link).
type Target = { channel: Named; ref: SlackRef; text?: string };
type Act = { key: string; label: string; icon: "plus" | "note" | "link" | "check" | "globe" | "reply"; title: string; off?: boolean; run: () => void };

// When a column was read: the time, with the day when that isn't today.
export function readAt(at: number, now = new Date()): string {
  const d = new Date(at);
  return d.toDateString() === now.toDateString() ? timeOfDay(d) : `${shortDate(d)}, ${timeOfDay(d)}`;
}

// A column's heading: what it is, when it was read, and reading it again.
function Head({ title, list, before, children }: { title: ReactNode; list?: Listed<object, unknown>; before?: ReactNode; children?: ReactNode }) {
  const left = useLeft(list?.trouble?.until);
  const asking = !!list && (list.loading || !!list.refreshing);
  return (
    <header className="slk-head">
      {before}
      <h3>{title}</h3>
      {list && <span className="slk-read" role="status">{asking ? "Asking Slack…" : list.at ? `Read ${readAt(list.at)}` : ""}</span>}
      {list && <IconButton icon="refresh" label={left > 0 ? `Refresh in ${left}s` : "Refresh"} disabled={asking || left > 0} title="Ask Slack for this again. Nothing here is read again by itself." onClick={list.refresh}>{left > 0 ? `${left}s` : undefined}</IconButton>}
      {children}
    </header>
  );
}


export function SlackView({ S, from, onAttach }: Props) {
  // Where what's picked here goes: the conversation you came from, when there is one.
  const conversation = from.kind === "conversation" ? S.history.conversations.find((c) => c.id === from.id) : undefined;
  const project = (conversation ? conversation.project : from.kind === "new" ? from.project : undefined) || undefined;
  // Asked by the view for itself: the message box keeps what it knows for the project it's in, which
  // needn't be this one. A failed ask reads as no Slack at all, as it does there.
  const [state, setState] = useState<SlackState | null>(null);
  useEffect(() => {
    let mine = true;
    setState(null);
    slackState(project).then((s) => { if (mine) setState(s); }, () => { if (mine) setState({ state: "none" }); });
    return () => { mine = false; };
  }, [project]);
  const connected = state?.state === "connected";
  const held = connected ? state.held : undefined;
  const onConnect = () => say({ do: "command", name: "connectors", arg: state?.server && serverTile(state.server) }); // Settings → Connectors, on its server's tile

  const [picked, setPicked] = useState<Named | null>(null);                         // the channel in the middle
  const [thread, setThread] = useState<{ channel: Named; ts: string } | null>(null); // the thread beside it
  const [find, setFind] = useState("");           // narrowing the channels
  const [query, setQuery] = useState("");         // the message search's box
  const [searched, setSearched] = useState("");   // the words it was run for (Enter)
  const [listing, setListing] = useState(false);  // a narrow window, gone back to the channels
  const [linkedNow, setLinkedNow] = useState<{ id: string; threads: SlackLinked[] } | null>(null); // as the outpost answered a Link here
  const [posting, setPosting] = useState<{ thread: SlackLinked; n: number } | null>(null);

  const channels = useSlackList<{ rows: SlackChannel[] }, SlackChannel>(connected && !state.noChannels ? "channels" : null, (cursor, now) => slackChannels({ cursor, now }), (p) => p.rows);
  const messages = useSlackList<ChannelPage, SlackMessage>(connected && picked && !searched ? `channel ${picked.id}` : null, (cursor) => slackChannel(picked!.id, cursor), (p) => p.rows);
  const hits = useSlackList<{ rows: SlackHit[] }, SlackHit>(connected && searched ? `search ${searched}` : null, (cursor) => slackSearch(searched, { cursor }), (p) => p.rows);

  if (!state) return <div className="feed pc-dock-feed slk"><Skeleton label="Asking about Slack…"><Bone w="60%" /><Bone w="45%" /></Skeleton></div>;
  if (!connected) {
    const title = state.state === "none" ? "Slack isn't connected" : state.state === "signin" ? "Slack needs signing in to" : "Slack can't be read right now";
    return (
      <div className="feed pc-dock-feed slk slk-off">
        <EmptyState title={title} action={state.state !== "none" ? <Button onClick={onConnect}>Open Connectors</Button> : undefined}>
          {state.say ?? "Its card in Settings → Connectors says what's wrong."}
        </EmptyState>
      </div>
    );
  }

  const linked = (linkedNow && linkedNow.id === conversation?.id ? linkedNow.threads : conversation?.slack) ?? [];
  const linkOf = (t: Target) => linked.find((l) => l.channel === t.ref.channel && l.ts === t.ref.ts);
  const open = (channel: Named) => { setPicked(channel); setThread(null); setSearched(""); setQuery(""); setListing(false); };
  const title = conversation ? `“${conversation.title}”` : "";
  // What can be done with a message or a thread, in order. A project that takes nothing of
  // Slack's has the first three off.
  const acts = (t: Target): Act[] => {
    const tied = linkOf(t), why = held ?? "";
    const fresh: View = { kind: "new", ...(project ? { project } : {}) };
    return [
      ...(conversation ? [{ key: "attach", label: "Attach to message", icon: "plus" as const, off: !!held, title: why || `Put this in the message you're writing in ${title}, and go back to it. It's read when the message is sent.`, run: () => onAttach(t.ref, from) }] : []),
      { key: "start", label: "Start a conversation about this", icon: "note", off: !!held, title: why || "A new conversation with this attached to its first message. Sending it reads the thread and links it.", run: () => onAttach(t.ref, fresh) },
      ...(conversation ? [tied
        ? { key: "link", label: "Linked to this conversation", icon: "check" as const, off: true, title: `Already linked to ${title}: it's in the conversation's heading.`, run: () => {} }
        : { key: "link", label: "Link to this conversation", icon: "link" as const, off: !!held, title: why || `Tie this to ${title} without reading it to anyone: it shows in the conversation's heading.`,
          run: () => void linkSlack(conversation.id, { ...t.ref, text: t.text }).then((got) => setLinkedNow({ id: conversation.id, threads: got.threads })).catch((e) => complain(errorText(e))) }] : []),
      ...(t.ref.permalink ? [{ key: "open", label: "Open in Slack", icon: "globe" as const, title: "Open this message in Slack itself", run: () => { window.open(t.ref.permalink, "_blank", "noopener,noreferrer"); } }] : []),
      ...(tied && conversation ? [{ key: "post", label: "Post to Slack…", icon: "reply" as const, title: "Write a reply and post it to this thread, as you. You see the exact text first.", run: () => setPosting({ thread: tied, n: (posting?.n ?? 0) + 1 }) }] : []),
    ];
  };
  const menu = (t: Target, what: string) => (
    <MenuButton variant="quiet" small menuLabel={`What to do with this ${what}`} placement="bottom-end"
      menu={<>{held && <MenuLabel>{held}</MenuLabel>}{acts(t).map((a) => <MenuItem key={a.key} icon={a.icon} disabled={a.off} title={a.title} onClick={a.run}>{a.label}</MenuItem>)}</>}>Use</MenuButton>
  );
  const threadOf = (channel: Named, ts: string) => thread?.channel.id === channel.id && thread.ts === ts;

  const shown = find.trim().replace(/^#/, "").toLowerCase();
  const listed = shown ? channels.rows.filter((c) => c.name.toLowerCase().includes(shown)) : channels.rows;
  const search = (ev: FormEvent) => { ev.preventDefault(); const words = query.trim(); setSearched(words); if (words) { setThread(null); setListing(false); } };
  const at = thread ? "thread" : (picked || searched) && !listing ? "messages" : "channels";
  const back = <IconButton className="slk-back" icon="chevronLeft" label="Back to your channels" onClick={() => { setListing(true); setThread(null); }} />;

  return (
    <div className="slk" data-at={at} data-thread={thread ? "" : undefined}>
      <div className="conv-head slk-top">
        <h2>Slack</h2>
        <span className="slk-for">{conversation ? <>For {title}</> : "No conversation is open"}</span>
        <form className="slk-search" role="search" onSubmit={search}>
          <Input type="search" aria-label="Search messages" placeholder="Search messages, then Enter…" value={query} autoComplete="off" spellCheck={false}
            onChange={(ev) => { setQuery(ev.target.value); if (!ev.target.value.trim()) setSearched(""); }} />
        </form>
      </div>
      {held && <Banner tone="info" title="Nothing from Slack goes to this conversation" live={false}>{held} You can still read Slack here; Attach, Start and Link are off.</Banner>}
      <div className="slk-cols">
        <section className="slk-col slk-channels" aria-label="Your channels">
          <Head title="Your channels" list={state.noChannels ? undefined : channels} />
          {state.noChannels ? (
            <div className="slk-note">
              <Banner tone="wait" title="Your channels can't be listed" live={false} actions={<Button small onClick={onConnect}>Open Connectors</Button>}>{state.noChannels}</Banner>
              <p className="menu-tip">Search still reads messages: a result opens its channel here.</p>
            </div>
          ) : (
            <>
              <div className="slk-find"><Input type="search" aria-label="Find a channel" placeholder="Find a channel…" value={find} autoComplete="off" spellCheck={false} onChange={(ev) => setFind(ev.target.value)} /></div>
              <div className="slk-scroll">
                {listed.length > 0 && (
                  <NavList label="Slack channels">
                    {listed.map((c) => (
                      <NavItem key={c.id} current={picked?.id === c.id && !searched ? "page" : undefined} title={`Open #${c.name}`} onClick={() => open({ id: c.id, name: c.name })}>
                        <span className="slk-channel"><b>#{c.name}</b><small>{about(c)}</small></span>
                      </NavItem>
                    ))}
                  </NavList>
                )}
                <ListEnds list={{ ...channels, rows: listed }} asking="Asking Slack…" older="More channels" onConnect={onConnect}
                  empty={shown ? (channels.next ? "None of the channels listed so far has that in its name." : "No channel of yours has that in its name.") : "You aren't in any channels."} />
              </div>
            </>
          )}
        </section>

        <section className="slk-col slk-messages" aria-label={searched ? "Messages found" : picked ? `#${picked.name}` : "Messages"}>
          {searched ? (
            <>
              <Head before={back} title={<>Messages matching “{searched}”</>} list={hits}>
                <IconButton icon="x" label="Close the search" onClick={() => { setSearched(""); setQuery(""); setThread(null); }} />
              </Head>
              <div className="slk-scroll">
                <ul className="slack-rows" aria-label="Messages found">
                  {hits.rows.map((h) => {
                    const ts = h.threadTs ?? h.ts, inThread = !!h.threadTs || !!h.replies;
                    return (
                      <Row key={`${h.channel.id} ${h.ts}`} m={h} names={namesIn(hits.rows)} where={`#${h.channel.name}`} chosen={threadOf(h.channel, ts)}>
                        {inThread && <Button variant="quiet" small onClick={() => setThread({ channel: h.channel, ts })}>{h.replies ? replyCount(h.replies) : "Open thread"}</Button>}
                        <Button variant="quiet" small title="Leave the search and read this channel" onClick={() => open(h.channel)}>Open #{h.channel.name}</Button>
                        {menu({ channel: h.channel, ref: slackRef(h.channel, h, h.permalink, h.threadTs), ...(h.threadTs && h.threadTs !== h.ts ? {} : { text: h.text }) }, inThread ? "thread" : "message")}
                      </Row>
                    );
                  })}
                </ul>
                <ListEnds list={hits} asking="Searching Slack…" older="More results" empty="No messages match." onConnect={onConnect} />
              </div>
            </>
          ) : picked ? (
            <>
              <Head before={back} title={`#${picked.name}`} list={messages} />
              <div className="slk-scroll">
                <ul className="slack-rows" aria-label={`Messages in #${picked.name}`}>
                  {messages.rows.map((m) => (
                    <Row key={m.ts} m={m} names={namesIn(messages.rows)} chosen={threadOf(picked, m.ts)}>
                      {!!m.replies && <Button variant="quiet" small title="Read the thread beside the channel" onClick={() => setThread({ channel: picked, ts: m.ts })}>{replyCount(m.replies)}</Button>}
                      {/* (In a channel a message with no count has no thread under it.) */}
                      {menu({ channel: picked, ref: slackRef(picked, { ...m, replies: m.replies ?? 0 }, m.permalink), text: m.text }, m.replies ? "thread" : "message")}
                    </Row>
                  ))}
                </ul>
                <ListEnds list={messages} asking="Asking Slack…" older="Older messages" empty="Nothing has been written in this channel." onConnect={onConnect} />
              </div>
            </>
          ) : (
            <div className="slk-none"><EmptyState quiet title="No channel is open">Pick a channel to read its latest messages, or search messages above.</EmptyState></div>
          )}
        </section>

        {thread && (
          <section className="slk-col slk-thread" aria-label={`Thread in #${thread.channel.name}`}>
            <SlackThread key={`${thread.channel.id} ${thread.ts}`} channel={thread.channel} ts={thread.ts} onConnect={onConnect} head={(total, first, list) => {
              const t: Target = { channel: thread.channel, ref: { channel: thread.channel.id, ts: thread.ts, name: thread.channel.name, replies: first?.replies ?? total ?? 0, ...(first?.permalink ? { permalink: first.permalink } : {}) }, ...(first ? { text: first.text } : {}) };
              return (
                <>
                  <Head title={<>Thread in #{thread.channel.name}{total !== undefined && <small> · {replyCount(total)}</small>}</>} list={list}>
                    <IconButton icon="x" label="Close the thread" onClick={() => setThread(null)} />
                  </Head>
                  <div className="slk-acts" role="group" aria-label="What to do with this thread">
                    {acts(t).map((a) => <Button key={a.key} small icon={a.icon} disabled={a.off} title={a.title} onClick={a.run}>{a.label}</Button>)}
                  </div>
                </>
              );
            }} />
          </section>
        )}
      </div>
      {posting && conversation && (
        <Suspense fallback={null}>
          <SlackPost key={posting.n} conversation={conversation.id} thread={posting.thread} threads={linked} onPosted={() => {}} onClose={() => setPosting(null)} />
        </Suspense>
      )}
    </div>
  );
}
