// Post to Slack: a reply to a Slack thread linked to the conversation, posted as you through
// Slack's own server and your sign-in on its card, never as the outpost's Slack app. Nothing is
// posted without this dialog: it shows the text exactly as it will go (yours to change), the
// channel, the thread's first line and that it posts as you, with Post and Save as a draft in
// Slack. Opened from a linked thread's chip (empty) or from under an answer (that answer).
//
// Before anything is typed it asks the outpost whether a reply can be posted from here at all,
// and when it can't the buttons are off and it says what to change: the server's entry, the
// sign-in's access, a tool to accept, or a project that posts nothing to Slack, where the text is
// yours to copy and post by hand. What Slack refuses stays in the dialog in its words, with the
// text kept. Posted, the dialog closes and a short notice says so, with Open in Slack when the
// message's address is known.
//
// Fetched when it's first opened: the first screen doesn't draw it.

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Banner, Button, Dialog, Facts, Field, Select, TextArea, Toast, Toaster } from "../parts/parts.tsx";
import { errorText, statusOf } from "../services/api.service.ts";
import { maybeDone } from "../services/sendonce.service.ts";
import { draftToSlack, postToSlack, slackLinked, slackPosting } from "../services/slacklinks.service.ts";
import type { SlackCanWrite, SlackLinked, SlackPosting } from "../types/camp.ts";
import { CopyButton } from "./CopyButton.tsx";
import { Layer } from "./Dialog.tsx";

// Slack's server takes this many characters in one piece of text (SLACK_TEXT_MOST in the outpost).
const TEXT_MOST = 5_000;
const keyOf = (l: Pick<SlackLinked, "channel" | "ts">) => `${l.channel} ${l.ts}`;
const where = (l: SlackLinked) => `#${l.name ?? l.channel}`;
const open = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

// An answer as the reply starts out. Slack's server reads standard Markdown, so the answer goes
// much as it is: bold, lists, code and links to the web show there as they do here. What Slack
// has no use for is written plainly: a link to a file in the project is its words alone, a
// picture is its caption, and a comment nobody sees is left out.
export function forSlack(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, alt: string, url: string) => (/^https?:/i.test(url) ? (alt ? `${alt} (${url})` : url) : alt))
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (all: string, label: string, url: string) => (/^(https?:|mailto:)/i.test(url) ? all : label))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type Told = { tone: "good" | "info"; title: string; more?: string; link?: string };
type Props = {
  conversation: string;
  thread?: Pick<SlackLinked, "channel" | "ts">; // the chip it was opened from; none: from an answer, and with several threads the dialog picks
  from?: string;                                 // the answer it was opened from, as Markdown
  threads?: SlackLinked[];                       // what came with the conversation, until the outpost has said
  onPosted: () => void;                          // a reply was posted: the chips read their links afresh
  onClose: () => void;                           // closed, and its notice gone
};

export function SlackPost({ conversation, thread, from = "", threads: had = [], onPosted, onClose }: Props) {
  const [threads, setThreads] = useState(had);
  const [picked, setPicked] = useState(thread ? keyOf(thread) : had[0] ? keyOf(had[0]) : "");
  const [text, setText] = useState(() => forSlack(from));
  const [can, setCan] = useState<SlackPosting | null>(null);
  const [busy, setBusy] = useState<"post" | "draft" | null>(null);
  // maybe: it got no answer (or the outpost says Slack gave it none), so it may have gone through all the same.
  const [failed, setFailed] = useState<{ what: "post" | "draft"; why: string; maybe: boolean } | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // (One function for as long as it's open: the notice counts its seconds from the first it's given.)
  const closing = useRef(onClose);
  closing.current = onClose;
  const close = useCallback(() => closing.current(), []);

  useEffect(() => {
    let mine = true;
    void slackLinked(conversation).then((got) => {
      if (!mine) return;
      setThreads(got.threads);
      setPicked((p) => (got.threads.some((l) => keyOf(l) === p) ? p : got.threads[0] ? keyOf(got.threads[0]) : ""));
    }).catch(() => { /* what came with the conversation stays */ });
    const no = (why: string): SlackCanWrite => ({ ok: false, why });
    void slackPosting(conversation).then((got) => { if (mine) setCan({ post: got.post ?? no("This outpost can't post to Slack yet."), draft: got.draft ?? no("This outpost can't save a draft in Slack yet.") }); })
      .catch((e) => { if (mine) setCan({ post: no(errorText(e)), draft: no(errorText(e)) }); });
    return () => { mine = false; };
  }, [conversation]);

  const to = threads.find((l) => keyOf(l) === picked);
  const said = text.trim();
  const stuck = can && !can.post.ok && !can.draft.ok ? can.post : null; // neither can be done: one reason, said once
  const byHand = stuck?.lacks === "project";
  const off = (what: SlackCanWrite | undefined) => !can || !what?.ok || !to || !said || !!busy;

  async function go(kind: "post" | "draft") {
    if (!to || !said) return;
    setBusy(kind); setFailed(null);
    const reply = { conversation, channel: to.channel, ts: to.ts, text: said };
    try {
      if (kind === "post") {
        const got = await postToSlack(reply);
        onPosted();
        const unread = got.unread ? `${got.unread === 1 ? "One reply" : `${got.unread} replies`} written before yours ${got.unread === 1 ? "hasn't" : "haven't"} been brought into this conversation yet, so the chip still counts ${got.unread === 1 ? "it" : "them"} and yours.` : undefined;
        const link = got.permalink ?? got.threads.find((l) => keyOf(l) === picked)?.permalink ?? to.permalink;
        if (live.current) setTold({ tone: "good", title: `Posted to ${where(to)}, as you.`, more: unread, link });
      } else {
        const got = await draftToSlack(reply);
        if (live.current) setTold({ tone: "info", title: `Saved as a draft in ${where(to)}. Nothing was posted.`, more: "It's in Drafts & sent in Slack, for you to send or throw away.", link: got.link });
      }
    } catch (e) {
      // (A 409 here is the outpost's record of this same attempt, sent once with no answer on file.)
      if (live.current) setFailed({ what: kind, why: errorText(e), maybe: maybeDone(e) || statusOf(e) === 409 });
    }
    if (live.current) setBusy(null);
  }

  // Posted or saved: the dialog has gone, and the notice stays a while in the corner.
  if (told) {
    return createPortal(
      <Toaster>
        <Toast tone={told.tone} title={told.title} life={told.more ? 12_000 : 6_000} onClose={close}
          action={told.link ? <Button small variant="quiet" onClick={() => open(told.link!)}>Open in Slack</Button> : undefined}>
          {told.more}
        </Toast>
      </Toaster>,
      document.body,
    );
  }

  const long = said.length > TEXT_MOST;
  const hint = long ? `${said.length.toLocaleString("en-US")} characters. Slack's server takes ${TEXT_MOST.toLocaleString("en-US")} in one piece of text, so it may refuse this or cut it.`
    : "Posted exactly as written. Slack reads Markdown, so bold, lists, code and links show there as they do here.";
  return createPortal(
    <Layer>
      <Dialog title="Post to Slack" width={620} onClose={() => { if (!busy) close(); }} closeOnScrim={false}
        foot={<>
          <Button variant="quiet" disabled={!!busy} onClick={close}>Cancel</Button>
          {byHand && <CopyButton text={() => said} label="Copy the text" title="Copy the text, to post it in Slack yourself" />}
          <Button disabled={off(can?.draft)} title={can && !can.draft.ok ? can.draft.why : "Saved in Slack's Drafts & sent, for you to send from there. Nothing is posted."} onClick={() => void go("draft")}>{busy === "draft" ? "Saving…" : "Save as a draft in Slack"}</Button>
          <Button variant="primary" disabled={off(can?.post)} title={can && !can.post.ok ? can.post.why : undefined} onClick={() => void go("post")}>{busy === "post" ? "Posting…" : "Post"}</Button>
        </>}>
        <div className="slack-post">
          {stuck && (
            <Banner tone="wait" live={false} title={byHand ? "Nothing from this conversation is posted from here." : "A reply can't be posted from here yet."}>{stuck.why}</Banner>
          )}
          {can && !stuck && !can.post.ok && <Banner tone="wait" live={false} title="It can be saved as a draft, not posted.">{can.post.why}</Banner>}
          {can && !stuck && !can.draft.ok && <Banner tone="info" live={false} title="It can be posted, not saved as a draft.">{can.draft.why}</Banner>}
          {threads.length > 1 && (
            <Field label="Thread">
              <Select value={picked} disabled={!!busy} onChange={(e) => setPicked(e.target.value)}>
                {threads.map((l) => <option key={keyOf(l)} value={keyOf(l)}>{where(l)} · {l.title ?? "thread"}</option>)}
              </Select>
            </Field>
          )}
          {to ? (
            <Facts items={[
              ["Channel", where(to)],
              ["Thread", to.title ?? "Its first line hasn't been read yet"],
              ["Posts as", "You, through your Slack sign-in. Not the outpost's Slack app."],
            ]} />
          ) : <p className="meta">No Slack thread is linked to this conversation.</p>}
          <Field label="Reply" hint={hint} error={long}>
            <TextArea rows={9} value={text} disabled={!!busy} data-autofocus placeholder="What to say in the thread" onChange={(e) => setText(e.target.value)} />
          </Field>
          {failed && <Banner tone="bad" title={failed.maybe ? (failed.what === "post" ? "It may have been posted." : "The draft may have been saved.") : failed.what === "post" ? "It wasn't posted." : "The draft wasn't saved."}>{failed.why}</Banner>}
        </div>
      </Dialog>
    </Layer>,
    document.body, // out of the conversation's column: over the whole page, as the feed's dialogs are
  );
}
