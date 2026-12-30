// The Slack threads linked to a conversation, in its heading: a chip for each ("#channel · its
// first line"), or one chip with a list when there are more than three. A chip's menu opens the
// thread (read afresh, as the Slack view draws one: slack/rows.tsx), opens it in Slack when its address is
// known, brings its new replies into your next message, posts a reply to it as you (the dialog is
// SlackPost.tsx, opened by whoever draws these), asks Slack for new replies now, and unlinks it.
//
// Slack is asked what's new when the conversation is opened, for at most five threads and one at
// a time, and when you ask from a menu: never on a timer, since Slack counts every call. The
// outpost answers from memory what it asked in the last five minutes. A thread nothing of which
// has been read to the crew has nothing to be newer than, so it isn't asked about until you do.
// When Slack says to wait, or a read fails, the chip stays as it was and its menu says why.
//
// Fetched when a conversation with a linked thread (or one that began in Slack) is opened: the
// first screen doesn't draw it.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Chip, Dialog, Menu, MenuItem, MenuLabel, MenuSeparator, Popover } from "../parts/parts.tsx";
import { errorText } from "../services/api.service.ts";
import { slackLinked, slackNews, unlinkSlack, type SlackNews } from "../services/slacklinks.service.ts";
import type { Conversation, SlackLinked, SlackRef } from "../types/camp.ts";
import { Layer } from "./Dialog.tsx";
import { complain } from "./StatusLine.tsx";
import { SlackThread } from "../slack/rows.tsx";

export const FOLD_OVER = 3, CHECK_MOST = 5;
const keyOf = (l: SlackLinked) => `${l.channel} ${l.ts} ${l.readTo ?? ""}`;
const where = (l: SlackLinked) => `#${l.name ?? l.channel}`;
const newsOf = (n: SlackNews | undefined) => (n?.new ? `${n.new}${n.more ? "+" : ""} new` : "");
const named = (l: SlackLinked) => `${where(l)} · ${l.title ?? "thread"}`;
const says = (l: SlackLinked, n: SlackNews | undefined) => [named(l), newsOf(n)].filter(Boolean).join(" · ");

type Props = {
  conversation: Pick<Conversation, "id" | "slack">;
  onBring: (ref: SlackRef) => void;   // its new replies (or all of it), into the message being written
  onConnect?: () => void;             // to the Connectors panel, when Slack wants connecting
  onPost?: (l: SlackLinked) => void;  // a reply to this thread, as you: the Post to Slack dialog (SlackPost.tsx)
  looks?: number;                     // moved on when a reply was posted: the links are read afresh
};

export function SlackLinks({ conversation, onBring, onConnect = () => {}, onPost, looks = 0 }: Props) {
  const id = conversation.id;
  // What the outpost says is linked (with addresses it could write, and the thread a conversation
  // from Slack began in); until it has, what came with the conversation.
  const [listed, setListed] = useState<{ threads: SlackLinked[]; held?: string } | null>(null);
  const [news, setNews] = useState<Record<string, SlackNews & { asking?: boolean }>>({});
  const [reading, setReading] = useState<SlackLinked | null>(null); // the thread that's open
  const threads = listed?.threads ?? conversation.slack ?? [];
  const asked = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const ask = async (l: SlackLinked, now: boolean) => {
    const key = keyOf(l);
    setNews((n) => ({ ...n, [key]: { ...n[key], asking: true } }));
    const got = await slackNews(id, l, now);
    // (A failed ask keeps what was known, with why.)
    if (live.current) setNews((n) => ({ ...n, [key]: got.trouble ? { ...n[key], asking: false, trouble: got.trouble } : { new: got.new, more: got.more, replies: got.replies } }));
    return got;
  };

  const linkedAs = JSON.stringify(conversation.slack ?? []);
  useEffect(() => {
    let mine = true;
    void slackLinked(id).then(async (got) => {
      if (!mine) return;
      setListed(got);
      if (asked.current || got.held) return;
      asked.current = true; // once for each time the conversation is opened
      // Those with something to be newer than, and those whose title Slack hasn't been asked for yet.
      for (const l of got.threads.filter((t) => t.readTo || !t.title).slice(0, CHECK_MOST)) {
        if (!mine) return;
        if ((await ask(l, false)).waited) return; // Slack said to wait: the rest aren't asked
      }
    }).catch(() => { /* what came with the conversation stays */ });
    return () => { mine = false; };
  }, [id, linkedAs, looks]); // eslint-disable-line react-hooks/exhaustive-deps

  const unlink = (l: SlackLinked) => void unlinkSlack(id, l).then((got) => { if (live.current) setListed((had) => ({ ...had, threads: got.threads })); }).catch((e) => complain(errorText(e)));
  const bring = (l: SlackLinked) => onBring({ channel: l.channel, ts: l.ts, ...(l.name ? { name: l.name } : {}), ...(l.permalink ? { permalink: l.permalink } : {}), ...(l.readTo ? { since: l.readTo } : {}) });

  // What one thread's menu offers. back: the way to the list it was picked from.
  const rows = (l: SlackLinked, back?: () => void, close?: () => void) => {
    const n = news[keyOf(l)], held = listed?.held, done = (run: () => void) => () => { run(); close?.(); };
    return (
      <>
        {back && <MenuItem icon="chevronLeft" onClick={back}>All {threads.length} threads</MenuItem>}
        <MenuLabel>{says(l, n)}</MenuLabel>
        {l.gateway && <MenuLabel>This conversation began in this thread.</MenuLabel>}
        {(held || n?.trouble) && <MenuLabel>{held ?? n!.trouble}</MenuLabel>}
        {!held && <MenuItem icon="eye" onClick={done(() => setReading(l))}>Open the thread</MenuItem>}
        {l.permalink && <MenuItem icon="globe" onClick={done(() => window.open(l.permalink, "_blank", "noopener,noreferrer"))}>Open in Slack</MenuItem>}
        {!held && <MenuItem icon="plus" title={l.readTo ? "Only what has been said since the thread was last sent, attached to your next message" : "The whole thread, attached to your next message: nothing of it has been sent yet"}
          onClick={done(() => bring(l))}>{l.readTo ? "Bring in new replies" : "Bring in the thread"}</MenuItem>}
        {onPost && <MenuItem icon="reply" title="Write a reply and post it to this thread, as you. You see the exact text first." onClick={done(() => onPost(l))}>Post to Slack…</MenuItem>}
        {!held && l.readTo && <MenuItem icon="refresh" disabled={n?.asking} title="Ask Slack now what has been said since" onClick={done(() => void ask(l, true))}>{n?.asking ? "Asking Slack…" : "Check for new replies"}</MenuItem>}
        <MenuSeparator />
        <MenuItem icon="x" danger title="Take this thread off the conversation. Nothing in Slack changes." onClick={done(() => unlink(l))}>Unlink</MenuItem>
      </>
    );
  };

  if (!threads.length) return null;
  const fresh = threads.filter((l) => news[keyOf(l)]?.new).length;
  return (
    <>
      {threads.length > FOLD_OVER
        ? <Folded count={threads.length} fresh={fresh} list={(pick) => threads.map((l) => <MenuItem key={keyOf(l)} icon="at" onClick={() => pick(l)}>{says(l, news[keyOf(l)])}</MenuItem>)} rows={rows} />
        : threads.map((l) => <One key={`${l.channel} ${l.ts}`} label={named(l)} title={`A Slack thread linked to this conversation${l.title ? `: ${l.title}` : ""}`} fresh={newsOf(news[keyOf(l)])}>{rows(l)}</One>)}
      {reading && createPortal(
        <Layer>
          <Dialog title={`Thread in ${where(reading)}`} sub="Read from Slack just now" onClose={() => setReading(null)} wide>
            <div className="slack-reading"><SlackThread channel={{ id: reading.channel, name: reading.name ?? reading.channel }} ts={reading.ts} onConnect={onConnect} /></div>
          </Dialog>
        </Layer>,
        document.body, // out of the heading's row, which would lay the dialog out as one more of its parts
      )}
    </>
  );
}

// One thread's chip, and its menu. The count is a part of its own, so a long first line is cut and
// "3 new" never is.
function One({ label, title, fresh, children }: { label: string; title: string; fresh: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const at = useRef<HTMLSpanElement>(null);
  return (
    <span className="slack-chip" ref={at}>
      <Chip icon="at" menu tone={fresh ? "news" : "plain"} title={title} onClick={() => setOpen((o) => !o)}>
        <span className="slack-chip-words">{label}</span>{fresh && <span className="slack-chip-new"> · {fresh}</span>}
      </Chip>
      <Popover open={open} onClose={() => setOpen(false)} anchor={at}>
        <Menu label={title} className="slack-chip-menu">{children}</Menu>
      </Popover>
    </span>
  );
}

// More than three: one chip, a list of them, and each one's menu in the list's place.
function Folded({ count, fresh, list, rows }: { count: number; fresh: number; list: (pick: (l: SlackLinked) => void) => React.ReactNode; rows: (l: SlackLinked, back: () => void, close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<SlackLinked | null>(null);
  const at = useRef<HTMLSpanElement>(null);
  const close = () => { setOpen(false); setPicked(null); };
  return (
    <span className="slack-chip" ref={at}>
      <Chip icon="at" menu tone={fresh ? "news" : "plain"} title="The Slack threads linked to this conversation" onClick={() => (open ? close() : setOpen(true))}>
        <span className="slack-chip-words">{count} Slack threads</span>{!!fresh && <span className="slack-chip-new"> · {fresh} with new replies</span>}
      </Chip>
      <Popover open={open} onClose={close} anchor={at} closeOnPick={false}>
        <Menu label="Linked Slack threads" className="slack-chip-menu">{picked ? rows(picked, () => setPicked(null), close) : list(setPicked)}</Menu>
      </Popover>
    </span>
  );
}
