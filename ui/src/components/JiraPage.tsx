// A Jira ticket or a Linear issue in full (TrackerTicket), and what starting work on any ticket drafts: the
// brief and the branch. Both trackers' issues come back in the same shapes, so one view reads either,
// asking the tracker the ticket belongs to. The cards themselves are on the Tickets page (TicketsPage.tsx),
// beside the Outpost's. Nothing here writes to either tracker.
//
// Epics: an epic opens like any ticket, listing the tickets in it.

import { KeptNote } from "./KeptNote.tsx";
import { useCached } from "../services/cache.service.ts";
import { Bone, Lines, Skeleton } from "./Skeleton.tsx";
import { when } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import { ticketImageUrl } from "../services/api.service.ts";
import { TRACKERS, type Tracker } from "../utils/tracker.ts";
import type { CampState, TicketCard, TicketDetail, TicketRef } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { TicketDebrief } from "./TicketDebrief.tsx";
import { Dialog } from "./Dialog.tsx";
import { STATUS_NAMES } from "../stores/tickets.store.ts";
export const pillOf = (g: TicketCard["group"]) => (g === "done" ? "pill done" : g === "doing" ? "pill live" : "pill");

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
  const facts: [string, string | null | undefined][] = t ? [["Status", t.status], ["Type", t.type], ["Priority", t.priority], ["Assignee", t.assignee ?? "Unassigned"], ["Reporter", t.reporter],
    ["Project", t.project], ["Changed", t.updated ? when(t.updated) : null]] : [];
  // The text with its images in place, the description's first. (images: none from a ticket kept before there were any.)
  const { take, left } = imageTaker(t?.images ?? []);
  const text = { description: withImages(t?.description ?? "", take), comments: (t?.comments ?? []).map((c) => withImages(c.text, take)), left };
  return (
    <Dialog className="dialog file-view jira-ticket" label={`${id}: ${t?.summary ?? summary}`} onClose={onClose}>
        <header className="file-head">
          <span className="jira-key">{id}</span>
          <b>{t?.summary ?? summary}</b>
          {t && <span className={pillOf(t.group)}>{t.status ?? STATUS_NAMES[t.group]}</span>}
          <button type="button" className="hist-icon" aria-label="Close the ticket" title="Close (Esc)" onClick={onClose}>×</button>
        </header>
        <div className="file-body jira-body">
          {t && <KeptNote at={at} error={readError} />}
          {error ? <div className="form-error" role="alert">{error}</div> : !t ? (
            <Skeleton label={`Asking ${T.name}…`}><Bone className="bone-facts" /><Bone w="25%" h="1.1em" /><Lines n={4} /><Bone w="30%" h="1.1em" /><Lines n={2} /></Skeleton>
          ) : (
            <>
              <dl className="jira-facts">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
              {t.labels.length > 0 && <div className="jira-labels">{t.labels.map((l) => <span key={l} className="jira-label">{l}</span>)}</div>}
              {t.epic && (
                <button type="button" className="jira-epic jira-epic-link" title={`Open ${t.epic.key}`} onClick={() => onOpen(t.epic!.key)}>
                  <Icon name="bookmark" /><span className="meta">{t.epic.type ?? "Parent"}</span> <span className="jira-key">{t.epic.key}</span> {t.epic.summary}
                </button>
              )}
              <h3>Description</h3>
              {t.description ? <TicketText ticket={t.key} tracker={tracker} parts={text.description} /> : <div className="meta">No description.</div>}
              {text.left.length > 0 && (
                <>
                  <h3>Attachments ({text.left.length})</h3>
                  <div className="jira-images">{text.left.map((im) => <TicketImage key={im.id} ticket={t.key} tracker={tracker} image={im} />)}</div>
                </>
              )}
              {t.criteria.length > 0 && (
                <>
                  <h3>Acceptance criteria ({t.criteria.length})</h3>
                  <ul className="jira-criteria">{t.criteria.map((c, i) => <li key={i}>{c}</li>)}</ul>
                </>
              )}
              {t.children.length > 0 && (
                <>
                  <h3>{t.type === "Epic" ? "In this epic" : tracker === "linear" ? "Sub-issues" : "Under this ticket"} ({t.children.length}{t.moreChildren ? "+" : ""})</h3>
                  <ul className="jira-children">
                    {t.children.map((c) => (
                      <li key={c.key}>
                        <button type="button" title={`Open ${c.key}`} onClick={() => onOpen(c.key)}>
                          <span className="jira-key">{c.key}</span><span className="jira-summary">{c.summary}</span><span className={pillOf(c.group)}>{c.status ?? STATUS_NAMES[c.group]}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {t.moreChildren && <div className="meta">The first {t.children.length}; the rest are in {T.name}.</div>}
                </>
              )}
              <TicketDebrief ticketKey={id} tracker={tracker} />
              <h3>Comments{t.comments.length ? ` (${t.comments.length + t.earlierComments})` : ""}</h3>
              {t.earlierComments > 0 && <div className="meta">The latest {t.comments.length}; {t.earlierComments} earlier ones are in {T.name}.</div>}
              {!t.comments.length && <div className="meta">None yet.</div>}
              {t.comments.map((c, i) => (
                <div key={i} className="jira-comment">
                  <div className="meta"><b>{c.author}</b>{c.created ? ` · ${when(c.created)}` : ""}</div>
                  <TicketText ticket={t.key} tracker={tracker} parts={text.comments[i]} />
                </div>
              ))}
            </>
          )}
        </div>
          <div className="dialog-actions">
            {t && <a className="btn" href={t.url} target="_blank" rel="noopener noreferrer">Open in {T.name} <Icon name="link" /></a>}
            {onAttach && <button type="button" className="btn" disabled={!t} title="Attach this ticket to the message you're writing" onClick={() => t && onAttach(t, tracker)}>Attach to message</button>}
            {onStart && <button type="button" className="btn primary" disabled={!t} title="Pick this ticket up: check what done means, say where and who, and start" onClick={() => t && onStart({ key: t.key, summary: t.summary, ...(tracker === "linear" ? { tracker } : {}) })}>Start work…</button>}
          </div>
    </Dialog>
  );
}
