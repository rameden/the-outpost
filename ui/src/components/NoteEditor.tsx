// The note open in the Notes panel (Notes.tsx): writing it, its ticket, and what it can be sent to.
// Three ways to see your words: writing them, as a checklist to tick (NoteChecklist.tsx), or formatted.
// A note that has a checklist opens as one.

import { useEffect, useRef, useState } from "react";
import { cx, nameNow, youActed } from "../utils/format.ts";
import { Markdown } from "./Markdown.tsx";
import { NoteChecklist } from "./NoteChecklist.tsx";
import { checklistOf } from "../../../src/shared/checklist.ts";
import { editNote, isWriting, keepIdea, openNote, removeNote, ticketBrief, ticketText, titleOf, writeTicket } from "../stores/notes.store.ts";
import type { Note } from "../types/camp.ts";
import { createTicket, filedFrom, showTicket as openTicket, turnIntoTickets, useTickets } from "../stores/tickets.store.ts";
import { Icon } from "./bits.tsx";
import { ask } from "./Confirm.tsx";
import { w } from "../utils/words.ts";

export function NoteEditor({ note, unsaved, failed, nightShift = false, onInsert, onAttach, onOpenConversation, project }: {
  note: Note; unsaved: boolean; failed: boolean; nightShift?: boolean; onInsert?: (text: string) => void; onAttach?: (note: Note) => void; onOpenConversation?: (id: string) => void; project?: { id: string; name: string };
}) {
  const [view, setView] = useState<"write" | "list" | "read">(() => (checklistOf(note.text).total ? "list" : "write"));
  const preview = view === "read";
  const toggle = (v: "list" | "read") => setView((was) => (was === v ? "write" : v));
  // Which side of the note is showing, once it has a ticket: your words, or the ticket written from them.
  const [side, setSide] = useState<"note" | "ticket">("note");
  const ticket = note.ticket;
  const writing = isWriting(note);
  const suggested = !!note.idea && !note.idea.kept;
  // The ticket shows as soon as it's written, if you were here waiting for it.
  const waited = useRef(writing);
  useEffect(() => { if (waited.current && !writing && ticket) setSide("ticket"); waited.current = writing; }, [writing, ticket]);
  const showTicket = side === "ticket" && !!ticket;
  const write = () => void writeTicket(note.id, project?.id);
  // Start work from the ticket: the brief goes in the message box, the ticket rides along as a file.
  const start = () => { if (!ticket) return; onAttach?.({ ...note, title: ticket.title, text: ticketText(ticket) }); onInsert?.(ticketBrief(ticket)); };
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // A note just started opens ready to type in (not one that's only come back open with the page).
  useEffect(() => { if (!note.title && !note.text && youActed()) box.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const empty = !note.text.trim();
  const blank = empty && !note.title.trim();
  const noBox = "Open a conversation first: this page has no message box.";
  // Outpost tickets made from this note, and making them.
  const filed = filedFrom(useTickets().tickets, note.id);
  const from = { kind: "note" as const, id: note.id, title: titleOf(note) };
  const [filing, setFiling] = useState(false);
  const turn = () => turnIntoTickets({ text: [note.title.trim(), note.text.trim()].filter(Boolean).join("\n\n"), kind: "note", title: titleOf(note), project: project?.id, from });
  async function addTicket() {
    if (!ticket || filing) return;
    setFiling(true);
    try { openTicket((await createTicket({ title: ticket.title, criteria: ticket.criteria, description: ticket.description, project: project?.id, from })).key); }
    catch { /* the ticket store says why */ }
    setFiling(false);
  }

  // What goes in the message: the part of the note you've selected, or all of it.
  const picked = () => {
    const el = box.current;
    const part = el && el.selectionEnd > el.selectionStart ? el.value.slice(el.selectionStart, el.selectionEnd) : "";
    return (part.trim() ? part : note.text).trim();
  };
  async function copy() {
    try { await navigator.clipboard.writeText(showTicket ? ticketText(ticket!) : picked()); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard here: select and copy by hand */ }
  }
  async function remove() {
    if (!blank && !await ask({ title: `Delete “${titleOf(note)}”?`, body: "The note is deleted for good.", action: "Delete note", danger: true })) return;
    void removeNote(note.id);
  }

  return (
    <div className="note-edit">
      <div className="note-bar">
        <button type="button" className="hist-icon" aria-label="All notes" title="Back to all your notes" onClick={() => openNote(null)}><Icon name="chevronLeft" /></button>
        <input className="note-title" aria-label="Title" placeholder={empty ? "Untitled note" : titleOf({ title: "", text: note.text })} maxLength={120} value={note.title}
          onChange={(ev) => editNote(note.id, { title: ev.target.value })} />
        <button type="button" className={cx("hist-icon", view === "list" && "on")} aria-pressed={view === "list"} aria-label="Checklist" title={view === "list" ? "Back to writing" : "Checklist: tick items off, and add to them"}
          disabled={showTicket} onClick={() => toggle("list")}><Icon name="checklist" /></button>
        <button type="button" className={cx("hist-icon", preview && "on")} aria-pressed={preview} aria-label="Preview" title={preview ? "Back to writing" : "Preview: show the note formatted"}
          disabled={showTicket || (empty && !preview)} onClick={() => toggle("read")}><Icon name="eye" /></button>
        <button type="button" className="hist-icon" aria-label={copied ? "Copied" : showTicket ? "Copy the ticket" : "Copy the note"} title={showTicket ? "Copy the ticket, as Markdown" : "Copy the note (or the part you've selected)"} disabled={empty && !showTicket} onClick={copy}><Icon name={copied ? "check" : "copy"} /></button>
        <button type="button" className="hist-icon" aria-label="Delete this note" title={suggested ? "Delete this suggestion: it won't be suggested again" : "Delete this note"} onClick={remove}><Icon name="trash" /></button>
      </div>
      {ticket && (
        <div className="tabs note-sides" role="tablist" aria-label="The note, or its ticket">
          <button type="button" role="tab" className="tab" aria-selected={!showTicket} onClick={() => setSide("note")}>Note</button>
          <button type="button" role="tab" className="tab" aria-selected={showTicket} onClick={() => setSide("ticket")}>Ticket</button>
        </div>
      )}
      {suggested && !showTicket && (
        <div className="note-idea" role="note">
          <span>The {w("camp")} suggested this. Keep it and it's yours; delete it and it won't be suggested again.</span>
          <button type="button" className="btn small" onClick={() => void keepIdea(note.id)}>Keep</button>
        </div>
      )}
      {showTicket ? (
        <div className="note-read note-ticket" role="tabpanel" aria-label="Ticket">
          {ticket!.stale && <div className="note-stale" role="note">The note has changed since this was written. <button type="button" className="linkish" disabled={writing} onClick={write}>Write it again</button></div>}
          <Markdown text={ticketText(ticket!)} />
        </div>
      ) : view === "list"
        ? <NoteChecklist note={note} nightShift={nightShift} />
        : preview
        ? <div className="note-read"><Markdown text={note.text} /></div>
        : <textarea ref={box} className="note-text" aria-label="The note" spellCheck placeholder="Write here. Markdown works: # headings, - lists, - [ ] checklist items, `code`." value={note.text}
            onChange={(ev) => editNote(note.id, { text: ev.target.value })} />}
      {!showTicket && !!note.idea?.criteria.length && (
        <div className="note-criteria">
          <b>Done would mean</b>
          <ul>{note.idea.criteria.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </div>
      )}
      <div className="note-foot">
        <span className={cx("note-saved", failed && "bad")} role="status">{failed ? "Not saved" : unsaved ? "Saving…" : blank ? "" : "Saved"}</span>
        {note.from && (onOpenConversation
          ? <button type="button" className="linkish note-from" title="Go to the conversation this note was started from" onClick={() => onOpenConversation(note.from!.conversation)}>From {note.from.title || "a conversation"}</button>
          : <span className="note-from">From {note.from.title || "a conversation"}</span>)}
        {filed.length > 0 && (
          <span className="note-filed">Filed as {filed.slice(0, 3).map((t, i) => (
            <span key={t.key}>{i > 0 && ", "}<button type="button" className="linkish jira-key" title={`Open ${t.key}: ${t.title}`} onClick={() => openTicket(t.key)}>{t.key}</button></span>
          ))}{filed.length > 3 && ` and ${filed.length - 3} more`}</span>
        )}
      </div>
      {writing && (
        <div className="note-writing" role="status">
          <span>Writing the ticket{project ? `: the ${nameNow("Scout")} is reading ${project.name}'s code first` : ""}. It takes a minute or two.</span>
          {onOpenConversation && <button type="button" className="linkish" onClick={() => onOpenConversation(note.writing!.run)}>Watch</button>}
        </div>
      )}
      {showTicket ? (
        <div className="note-actions">
          <button type="button" className="btn small primary" disabled={!onInsert || !onAttach} title={onInsert ? "Put the brief in your message, with the ticket attached. Nothing is sent until you send it." : noBox} onClick={start}>Start work</button>
          <button type="button" className="btn small" disabled={writing || blank} title="Have it written again from the note as it stands now" onClick={write}>Write it again</button>
          <button type="button" className="btn small" disabled={filing} title="File this as a ticket, to track on the Tickets page" onClick={addTicket}>{filing ? "Adding…" : "Add to tickets"}</button>
          {ticket!.conversation && onOpenConversation && <button type="button" className="linkish" title={`The conversation in which the ${nameNow("Scout")} read the code and wrote this`} onClick={() => onOpenConversation(ticket!.conversation!)}>How it was written</button>}
        </div>
      ) : (
        <div className="note-actions">
          <button type="button" className="btn small primary" disabled={empty || !onInsert} title={onInsert ? "Put this note's text (or the part you've selected) in your message" : noBox}
            onClick={() => onInsert?.(picked())}>Add to message</button>
          <button type="button" className="btn small" disabled={empty || !onAttach} title={onAttach ? "Attach this note to your message as a file, as it stands now" : noBox}
            onClick={() => onAttach?.(note)}>Attach as a file</button>
          {!ticket && <button type="button" className="btn small" disabled={blank || writing || unsaved && failed}
            title={project ? `Have the ${nameNow("Scout")} read ${project.name}'s code and write this up as a ticket the ${w("crew")} can work from: a title, acceptance criteria, and where it goes` : `Have the ${nameNow("Scout")} write this up as a ticket the ${w("crew")} can work from. Outside a project it can't read any code, so its technical notes will be guesses: open a project first for a grounded one.`}
            onClick={write}>Write up as a ticket</button>}
          <button type="button" className="btn small" disabled={empty} title="Split this note into tickets, one per piece of work: you choose which to file" onClick={turn}>Turn into tickets</button>
        </div>
      )}
    </div>
  );
}
