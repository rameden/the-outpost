// A Jira ticket or a Linear issue in full (TrackerTicket), and what starting work on any ticket drafts: the
// brief and the branch. Both trackers' issues come back in the same shapes, so one view reads either,
// asking the tracker the ticket belongs to. The cards themselves are on the Tickets page (TicketsPage.tsx),
// beside the Outpost's. Nothing here writes to either tracker.
//
// Epics: an epic opens like any ticket, listing the tickets in it.

import { useCached } from "../services/cache.service.ts";
import { dateTime, when } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import { ticketImageUrl } from "../services/api.service.ts";
import { TRACKERS, type Tracker } from "../utils/tracker.ts";
import type { CampState, TicketCard, TicketDetail, TicketRef } from "../types/camp.ts";
import { TicketDebrief } from "./TicketDebrief.tsx";
import { Layer } from "./Dialog.tsx";
import { STATUS_NAMES } from "../stores/tickets.store.ts";
import { Banner, Bone, Button, Dialog, Facts, Icon, KeptNote, Lines, LinkButton, Pill, Skeleton, Tag, TagList } from "../parts/parts.tsx";
// The class a ticket's state pill wears on the Tickets page's cards (TicketsPage.tsx); here it's drawn with the catalog's Pill.
export const pillTone = (g: TicketCard["group"]) => (g === "done" ? "done" : g === "doing" ? "live" : "plain");

// A ticket's text with its images where they sit: a line that's only [image: name] is that image.
// The same name twice (image.png) is the ticket's images of that name in turn. take hands out each
// image once, across the description and the comments; one the text never names is left for the end.
export type TextPart = { text: string } | { image: { id: string; name: string } };
const IMAGE_LINE = /^\s*(?:[-*]\s+|\d+\.\s+)?\[image: (.+)\]\s*$/;
export function withImages(text: string, take: (name: string) => { id: string; name: string } | undefined): TextPart[] {
  const out: TextPart[] = [];
  let held: string[] = [];
  const flush = () => { if (held.join("").trim()) out.push({ text: held.join("\n").trim() }); held = []; };
  for (const line of text.split("\n")) {
    const m = IMAGE_LINE.exec(line), image = m ? take(m[1].trim()) : undefined;
    if (image) { flush(); out.push({ image }); } else held.push(line);
  }
  flush();
  return out;
}
export function imageTaker(images: { id: string; name: string }[]) {
  const left = [...images];
  const take = (name: string) => { const i = left.findIndex((x) => x.name.toLowerCase() === name.toLowerCase()); return i < 0 ? undefined : left.splice(i, 1)[0]; };
  return { take, left };
}
function TicketText({ parts, ticket, tracker }: { parts: TextPart[]; ticket: string; tracker: Tracker }) {
  return <>{parts.map((p, i) => ("text" in p ? <Markdown key={i} text={p.text} /> : <TicketImage key={i} ticket={ticket} tracker={tracker} image={p.image} />))}</>;
}
function TicketImage({ ticket, tracker, image }: { ticket: string; tracker: Tracker; image: { id: string; name: string } }) {
  return <figure className="jira-image"><img src={ticketImageUrl(TRACKERS[tracker].api, ticket, image.id)} alt={image.name} title={image.name} loading="lazy" /></figure>;
}

// The ticket to start work on: "Start work…" hands it to the kickoff stepper (TicketWizard.tsx).
// tracker: "linear" for a Linear issue (its key looks like Jira's); none for Jira's or the Outpost's own.
export type TicketStart = { key: string; summary: string; tracker?: Tracker };

// The brief for work on a ticket, drafted for you to read and change before it's sent. The
// ticket itself rides along as an attachment. notes: anything you added for the crew.
// extras: the names of what you attached for context (designs, a spec, a link), so the crew is told to look.
export function startBrief(t: { key: string; summary: string; criteria: string[] }, notes = "", extras: string[] = []): string {
  const list = t.criteria.length
    ? `Acceptance criteria (from the ticket):\n${t.criteria.map((c) => `- [ ] ${c}`).join("\n")}\n\n`
    : "The ticket lists no acceptance criteria: before changing anything, tell me what you take \"done\" to mean here.\n\n";
  const more = notes.trim() ? `Also, from me:\n${notes.trim()}\n\n` : "";
  const context = extras.length ? `I've also attached ${extras.length === 1 ? "this" : "these"} for context (designs, references): ${extras.join(", ")}. Look at ${extras.length === 1 ? "it" : "them"} before you plan, and say so if ${extras.length === 1 ? "it disagrees" : "any of them disagree"} with the ticket.\n\n` : "";
  return `Work on ${t.key}: ${t.summary}\n\nThe ticket is attached: read it first.\n\n${context}${list}${more}` +
    "When you're done, go through the criteria one by one and say which are met (with the file or test that shows it) and which aren't.";
}
export const ticketBranch = (key: string, summary: string) =>
  `${key}-${summary.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "")}`.replace(/-$/, "");

// One ticket in full, over the page. tracker: which tracker it's in (Jira when not said).
// onOpen: go to another ticket from this one (its epic, or one of the tickets in it), in the same tracker.
// onAttach / onStart: left out where there's no message being written to attach it to (a
// ticket opened from its conversation, which is already about it).
export function TrackerTicket({ id, summary, tracker = "jira", onClose, onAttach, onOpen, onStart }: {
  id: string; summary: string; tracker?: Tracker; S?: CampState; onClose: () => void; onAttach?: (issue: TicketRef, tracker: Tracker) => void; onOpen: (key: string) => void; onStart?: (start: TicketStart) => void;
}) {
  const T = TRACKERS[tracker];
  // A ticket opened before shows as it was at once, and its tracker is asked again behind it.
  const { data, at, error: readError } = useCached<TicketDetail>(`${T.api}/ticket?key=${encodeURIComponent(id)}`);
  const t = data ?? null;
  const error = t ? "" : readError;
  const facts: [string, string | null | undefined][] = t ? [["Status", t.status ?? STATUS_NAMES[t.group]], ["Type", t.type], ["Priority", t.priority], ["Assignee", t.assignee ?? "Unassigned"], ["Reporter", t.reporter],
    ["Project", t.project], ["Changed", t.updated ? when(t.updated) : null]] : [];
  // The text with its images in place, the description's first. (images: none from a ticket kept before there were any.)
  const { take, left } = imageTaker(t?.images ?? []);
  const text = { description: withImages(t?.description ?? "", take), comments: (t?.comments ?? []).map((c) => withImages(c.text, take)), left };
  return (
    <Layer className="tracker-ticket">
      <Dialog wide width={820} no={id} title={t?.summary ?? (summary || (error ? `${T.name} didn't answer` : `Asking ${T.name}…`))} onClose={onClose} foot={<>
        <span className="pc-foot__left">
          {t ? <a className="pc-btn pc-btn--quiet" href={t.url} target="_blank" rel="noopener noreferrer"><Icon name="link" />Open in {T.name}</a>
            : <Button variant="quiet" icon="link" disabled>Open in {T.name}</Button>}
        </span>
        {onAttach && <Button disabled={!t} title="Attach this ticket to the message you're writing" onClick={() => t && onAttach(t, tracker)}>Attach to message</Button>}
        {onStart && <Button variant="primary" data-autofocus disabled={!t} title="Pick this ticket up: check what done means, say where and who, and start" onClick={() => t && onStart({ key: t.key, summary: t.summary, ...(tracker === "linear" ? { tracker } : {}) })}>Start work…</Button>}
      </>}>
        {error ? <Banner tone="bad" title={`${T.name} didn't answer.`}>{error}</Banner> : !t ? (
          <Skeleton label={`Asking ${T.name}…`}><Bone w="60%" h={18} /><Lines n={3} /><Bone w="40%" h={14} /><Lines n={4} /></Skeleton>
        ) : (
          <>
            {at > 0 && <KeptNote at={dateTime(new Date(at))} error={readError} />}
            <Facts items={facts.filter(([, v]) => v) as [string, string][]} />
            {t.labels.length > 0 && <TagList label="Labels">{t.labels.map((l) => <Tag key={l}>{l}</Tag>)}</TagList>}
            {t.epic && (
              <p className="tracker-epic">In <LinkButton inherit icon={false} title={`Open ${t.epic.key}`} onClick={() => onOpen(t.epic!.key)}>{t.epic.type ?? "Parent"} <code>{t.epic.key}</code> {t.epic.summary}</LinkButton></p>
            )}
            <h3 className="pc-ticket__h">Description</h3>
            {t.description ? <div className="pc-ticket__desc"><TicketText ticket={t.key} tracker={tracker} parts={text.description} /></div> : <p className="pc-ticket__none">No description.</p>}
            {text.left.length > 0 && (
              <>
                <h3 className="pc-ticket__h">Attachments ({text.left.length})</h3>
                <div className="jira-images">{text.left.map((im) => <TicketImage key={im.id} ticket={t.key} tracker={tracker} image={im} />)}</div>
              </>
            )}
            {t.criteria.length > 0 && (
              <>
                <h3 className="pc-ticket__h">Acceptance criteria ({t.criteria.length})</h3>
                <ul className="pc-crit">{t.criteria.map((c, i) => <li key={i}>{c}</li>)}</ul>
              </>
            )}
            {t.children.length > 0 && (
              <>
                <h3 className="pc-ticket__h">{t.type === "Epic" ? "In this epic" : tracker === "linear" ? "Sub-issues" : "Under this ticket"} ({t.children.length}{t.moreChildren ? "+" : ""})</h3>
                <ul className="jira-children">
                  {t.children.map((c) => (
                    <li key={c.key}>
                      <Button variant="quiet" title={`Open ${c.key}`} onClick={() => onOpen(c.key)}>
                        <code>{c.key}</code><span>{c.summary}</span><Pill tone={pillTone(c.group)}>{c.status ?? STATUS_NAMES[c.group]}</Pill>
                      </Button>
                    </li>
                  ))}
                </ul>
                {t.moreChildren && <p className="pc-ticket__from">The first {t.children.length}; the rest are in {T.name}.</p>}
              </>
            )}
            <TicketDebrief ticketKey={id} tracker={tracker} />
            <h3 className="pc-ticket__h">Comments{t.comments.length ? ` (${t.comments.length + t.earlierComments})` : ""}</h3>
            {t.earlierComments > 0 && <p className="pc-ticket__from">The latest {t.comments.length}; {t.earlierComments} earlier ones are in {T.name}.</p>}
            {!t.comments.length && <p className="pc-ticket__none">None yet.</p>}
            {t.comments.map((c, i) => (
              <div key={i} className="jira-comment">
                <span className="jira-comment__by"><b>{c.author}</b>{c.created ? ` · ${when(c.created)}` : ""}</span>
                <div className="pc-ticket__desc"><TicketText ticket={t.key} tracker={tracker} parts={text.comments[i]} /></div>
              </div>
            ))}
          </>
        )}
      </Dialog>
    </Layer>
  );
}
