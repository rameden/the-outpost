// The + menu's Slack panel: your channels (public and private; no direct messages), a channel's
// latest messages, a thread, and a search of messages. Attach takes a thread, or one message, into
// the message you're writing: it's read when the message is sent (Composer.tsx). Link ties a thread
// to the conversation without reading it to anyone: it shows in the conversation's heading
// (SlackLinks.tsx). The lists, the rows and the thread are the Slack view's own (slack/rows.tsx),
// and the panel's first screen has the way to that view.
//
// Every list is one call when you open it and one more each time you ask for the next page:
// Slack counts these against its limits, so nothing here polls or reads ahead, and the message
// search runs when you press Enter, not as you type. A channel's name typed in the box is looked
// for in the list that's already here when that is all of your channels; Slack is asked for names
// only while there's a further page of them it hasn't sent. An answer the outpost couldn't read
// into rows is shown as it came, with nothing to attach on it.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, Input, Menu, MenuItem } from "../parts/parts.tsx";
import { say } from "../services/bus.service.ts";
import { slackChannel, slackChannels, slackSearch, type ChannelPage, type SlackState } from "../services/slackmcp.service.ts";
import { LINK, ListEnds, Row, SlackThread, about, namesIn, replyCount, slackRef, useSlackList, type Named } from "../slack/rows.tsx";
import type { SlackChannel, SlackHit, SlackMessage, SlackRef } from "../types/camp.ts";
import { Bone, Skeleton } from "./Skeleton.tsx";

type View = { at: "channels" } | { at: "channel"; channel: Named } | { at: "thread"; channel: Named; ts: string; back: View };

// onLink: a thread tied to the conversation without being read (none: the panel only attaches).
export function SlackPicker({ state, onPick, onLink, onConnect }: { state: SlackState | null; onPick: (ref: SlackRef) => void; onLink?: (ref: SlackRef) => void; onConnect: () => void }) {
  const [view, setView] = useState<View>({ at: "channels" });
  const [query, setQuery] = useState("");
  const [prefix, setPrefix] = useState("");       // the channel name typed, once typing pauses
  const [searched, setSearched] = useState("");   // the words a message search was run for (Enter)
  const on = state?.state === "connected" && !state.held;
  const typed = query.trim();
  useEffect(() => {
    const t = setTimeout(() => setPrefix(typed.replace(/^#/, "").toLowerCase()), typed ? 250 : 0);
    return () => clearTimeout(t);
  }, [typed]);
  const go = (to: View) => { setView(to); setQuery(""); setSearched(""); };

  const inChannel = view.at === "channel" ? view.channel : undefined;
  // Your channels as listed with nothing typed, so a name can be found by its middle too (Slack matches from the start), and whether that's all of them (no further page).
  const all = useRef<SlackChannel[]>([]);
  const whole = useRef(false);
  // The names Slack is asked for: none once all of your channels are here. A name is then looked for in the page, since Slack counts every call and one "slow down" from it holds off every read for a while.
  const asked = whole.current ? "" : prefix;
  // (of: the names a page was asked for, so a list that was asked for a name is never taken for all of yours.)
  const channels = useSlackList<{ rows: SlackChannel[]; at?: number; of?: string }, SlackChannel>(on && view.at === "channels" ? `channels ${asked}` : null, async (cursor) => { const page = await slackChannels({ prefix: asked || undefined, cursor }); return "rows" in page ? { ...page, of: asked } : page; }, (p) => p.rows);
  if (channels.first?.of === "") { all.current = channels.rows; whole.current = !channels.next; }
  const starts = (c: SlackChannel) => c.name.toLowerCase().startsWith(prefix);
  const found = prefix ? all.current.filter((c) => c.name.toLowerCase().includes(prefix)) : [];
  // As Slack's own answer has them: the names that start with what's typed, then the ones that only hold it.
  const shownChannels = !prefix ? channels.rows
    : !asked ? [...found.filter(starts), ...found.filter((c) => !starts(c))]
    : [...channels.rows, ...found.filter((c) => !channels.rows.some((r) => r.id === c.id))];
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
  const attach = (channel: Named, m: SlackMessage, permalink?: string, threadTs?: string) => onPick(slackRef(channel, m, permalink, threadTs));
  // Linked: the thread, with the words of the message it hangs from when this is that message (they title it).
  const linkTo = (channel: Named, m: SlackMessage, permalink?: string, threadTs?: string) => onLink && (
    <Button variant="quiet" small title={LINK} onClick={() => onLink({ ...slackRef(channel, m, permalink, threadTs), link: true, ...(threadTs && threadTs !== m.ts ? {} : { text: m.text }) })}>Link</Button>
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
          {!typed && <div className="slack-more"><Button variant="quiet" small icon="expand" title="Slack as a page of its own: your channels, their messages and a thread side by side" onClick={() => say({ do: "command", name: "slack" })}>Open the Slack view</Button></div>}
        </>
      )}
    </>
  );
}
