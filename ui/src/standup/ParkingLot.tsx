// The last stop on the standup route: per-board Parking Lot notes (separate from sidebar notes)
// alongside today's quick-parked topics raised during standup.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addItem, checklistLines, checklistOf, setItem, toItems, uncheckAll } from "../../../src/shared/checklist.ts";
import { Icon } from "../components/bits.tsx";
import { Markdown, MarkdownLine } from "../components/Markdown.tsx";
import { titleOf } from "../stores/notes.store.ts";
import { isStandupNoteEmpty, type ParkingTopic, type StandupNote } from "../stores/standup.store.ts";
import { cx, plural, when } from "../utils/format.ts";

export interface ParkingLotProps {
  topics: readonly ParkingTopic[];
  onRemove: (id: string) => void;
  notes: readonly StandupNote[];
  onAddNote: () => string;
  onEditNote: (id: string, change: { title?: string; text?: string }) => void;
  onDeleteNote: (id: string) => void;
  navButtons: ReactNode;
}

function noteExcerpt(note: Pick<StandupNote, "title" | "text">): string {
  const lines = note.text.split("\n").map((l) => l.trim()).filter(Boolean);
  return (note.title.trim() ? lines : lines.slice(1)).join("\n").slice(0, 400);
}

interface BoardNoteChecklistProps {
  text: string;
  onChange: (nextText: string) => void;
}

function BoardNoteChecklist({ text, onChange }: BoardNoteChecklistProps) {
  const [adding, setAdding] = useState("");
  const boxRef = useRef<HTMLInputElement>(null);
  const lines = checklistLines(text);
  const { done, total } = checklistOf(text);

  function add() {
    if (!adding.trim()) return;
    onChange(addItem(text, adding));
    setAdding("");
    boxRef.current?.focus();
  }

  return (
    <div className="note-read note-list su-lot-note-read">
      {total === 0 && (
        <div className="note-list-none">
          <span>{text.trim() ? "This note has no checklist yet." : "Add the first item below."}</span>
          {text.trim() && (
            <button
              type="button"
              className="linkish"
              title="Make each line of the note an item you can tick"
              onClick={() => onChange(toItems(text))}
            >
              Turn its lines into items
            </button>
          )}
        </div>
      )}
      <ul className="note-items" aria-label="Checklist">
        {lines.map((l, i) => {
          if (l.kind === "item") {
            return (
              <li
                key={i}
                className={cx("note-item", l.done && "done")}
                style={l.indent ? { paddingLeft: Math.min(l.indent, 8) * 8 } : undefined}
              >
                <label>
                  <input
                    type="checkbox"
                    checked={l.done}
                    onChange={(ev) => onChange(setItem(text, l.line, ev.target.checked))}
                  />
                  <span>{l.text ? <MarkdownLine text={l.text} /> : <i className="meta">(empty)</i>}</span>
                </label>
              </li>
            );
          }
          if (!l.text.trim() || /^\s*```/.test(l.text)) return null;
          if (l.code) return <li key={i} className="note-line code"><code>{l.text}</code></li>;
          return (
            <li key={i} className={cx("note-line", /^\s*#/.test(l.text) && "head")}>
              <MarkdownLine text={l.text} />
            </li>
          );
        })}
      </ul>
      <form className="note-add" onSubmit={(ev) => { ev.preventDefault(); add(); }}>
        <input
          ref={boxRef}
          aria-label="Add a checklist item"
          placeholder="Add an item…"
          maxLength={500}
          value={adding}
          onChange={(ev) => setAdding(ev.target.value)}
        />
        <button type="submit" className="su-btn su-btn-sm" disabled={!adding.trim()}>Add</button>
      </form>
      {total > 0 && (
        <div className="note-list-foot">
          <span className="meta" role="status">{done} of {total} done</span>
          <button type="button" className="linkish" disabled={!done} onClick={() => onChange(uncheckAll(text))}>
            Uncheck all
          </button>
        </div>
      )}
    </div>
  );
}

interface BoardNoteEditorProps {
  note: StandupNote;
  autoFocusBody: boolean;
  onEdit: (change: { title?: string; text?: string }) => void;
  onBack: () => void;
  onDelete: () => void;
}

function BoardNoteEditor({ note, autoFocusBody, onEdit, onBack, onDelete }: BoardNoteEditorProps) {
  const [view, setView] = useState<"write" | "list" | "read">(() => (checklistOf(note.text).total ? "list" : "write"));
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocusBody && view === "write") boxRef.current?.focus();
  }, [autoFocusBody, view]);

  useEffect(() => () => clearTimeout(copyTimerRef.current), []);

  const empty = !note.text.trim();
  const blank = isStandupNoteEmpty(note);
  const preview = view === "read";
  const toggle = (v: "list" | "read") => setView((was) => (was === v ? "write" : v));

  async function copy() {
    try {
      await navigator.clipboard.writeText(note.text.trim());
      setCopied(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      /* no clipboard available */
    }
  }

  return (
    <div className="note-edit su-lot-editor">
      <div className="note-bar">
        <button
          type="button"
          className="hist-icon"
          aria-label="All board notes"
          title="Back to all board notes"
          onClick={onBack}
        >
          <Icon name="chevronLeft" />
        </button>
        <input
          className="note-title"
          aria-label="Note title"
          placeholder={empty ? "Untitled note" : titleOf({ title: "", text: note.text })}
          maxLength={120}
          value={note.title}
          onChange={(ev) => onEdit({ title: ev.target.value })}
        />
        <button
          type="button"
          className={cx("hist-icon", view === "list" && "on")}
          aria-pressed={view === "list"}
          aria-label="Checklist"
          title={view === "list" ? "Back to writing" : "Checklist: tick items off, and add to them"}
          onClick={() => toggle("list")}
        >
          <Icon name="checklist" />
        </button>
        <button
          type="button"
          className={cx("hist-icon", preview && "on")}
          aria-pressed={preview}
          aria-label="Preview"
          title={preview ? "Back to writing" : "Preview: show the note formatted"}
          disabled={empty && !preview}
          onClick={() => toggle("read")}
        >
          <Icon name="eye" />
        </button>
        <button
          type="button"
          className="hist-icon"
          aria-label={copied ? "Copied" : "Copy note"}
          title="Copy the note"
          disabled={empty}
          onClick={() => void copy()}
        >
          <Icon name={copied ? "check" : "copy"} />
        </button>
        <button
          type="button"
          className="hist-icon"
          aria-label="Delete note"
          title="Delete this board note"
          onClick={onDelete}
        >
          <Icon name="trash" />
        </button>
      </div>
      {view === "list" ? (
        <BoardNoteChecklist text={note.text} onChange={(text) => onEdit({ text })} />
      ) : preview ? (
        <div className="note-read su-lot-note-read"><Markdown text={note.text} /></div>
      ) : (
        <textarea
          ref={boxRef}
          className="note-text su-lot-note-text"
          aria-label="Board note"
          spellCheck
          placeholder="Write here. Markdown works: # headings, - lists, - [ ] checklist items, `code`."
          value={note.text}
          onChange={(ev) => onEdit({ text: ev.target.value })}
        />
      )}
      <div className="note-foot">
        <span className="note-saved" role="status">
          {blank ? "Empty note — won't be kept" : "Saved to this board"}
        </span>
      </div>
    </div>
  );
}

export function ParkingLot({
  topics,
  onRemove,
  notes,
  onAddNote,
  onEditNote,
  onDeleteNote,
  navButtons,
}: ParkingLotProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null);
  const [words, setWords] = useState("");

  const openNote = openId ? notes.find((n) => n.id === openId) ?? null : null;
  const savedCount = useMemo(() => notes.filter((n) => !isStandupNoteEmpty(n)).length, [notes]);

  const shownNotes = useMemo(() => {
    const terms = words.toLowerCase().split(/\s+/).filter(Boolean);
    const nonEmpty = notes.filter((n) => !isStandupNoteEmpty(n));
    if (!terms.length) return nonEmpty;
    return nonEmpty.filter((n) => terms.every((t) => `${n.title}\n${n.text}`.toLowerCase().includes(t)));
  }, [notes, words]);

  function closeOpenIfBlank(nextId: string | null) {
    if (openNote && openNote.id !== nextId && isStandupNoteEmpty(openNote)) {
      onDeleteNote(openNote.id);
    }
    setOpenId(nextId);
    if (nextId !== justCreatedId) setJustCreatedId(null);
  }

  function handleNewNote() {
    if (openNote && isStandupNoteEmpty(openNote)) onDeleteNote(openNote.id);
    const id = onAddNote();
    setJustCreatedId(id);
    setOpenId(id);
  }

  function handleDeleteNote(id: string) {
    if (openId === id) {
      setOpenId(null);
      setJustCreatedId(null);
    }
    onDeleteNote(id);
  }

  return (
    <section className="su-who" aria-label="Parking lot">
      <header>
        <span className="su-badge su-sq" aria-hidden="true">P</span>
        <div>
          <h3>Parking lot</h3>
          <p>
            {topics.length} {plural(topics.length, "topic")} today · {savedCount} {plural(savedCount, "board note")}
          </p>
        </div>
        <div className="su-right">{navButtons}</div>
      </header>

      <div className="su-lot-sections">
        <section className="su-lot-sec su-lot-notes-sec" aria-label="Board notes">
          <div className="su-lot-sec-head">
            <div className="su-lot-sec-title">
              <Icon name="note" />
              <h4>Board notes</h4>
              <span className="su-lot-kind su-lot-kind-note">Saved to this board</span>
            </div>
            <div className="su-lot-sec-actions">
              {!openNote && savedCount > 0 && (
                <input
                  className="su-lot-search"
                  type="search"
                  aria-label="Narrow board notes"
                  placeholder="Narrow notes…"
                  value={words}
                  onChange={(ev) => setWords(ev.target.value)}
                />
              )}
              <button type="button" className="su-btn su-go su-btn-sm" onClick={handleNewNote}>
                <span aria-hidden="true">＋ </span>New note
              </button>
            </div>
          </div>

          {openNote ? (
            <BoardNoteEditor
              key={openNote.id}
              note={openNote}
              autoFocusBody={justCreatedId === openNote.id}
              onEdit={(change) => onEditNote(openNote.id, change)}
              onBack={() => closeOpenIfBlank(null)}
              onDelete={() => handleDeleteNote(openNote.id)}
            />
          ) : savedCount === 0 ? (
            <p className="su-lot-empty">
              No board notes yet. Add notes for follow-ups, decisions, or links tied to this board.
            </p>
          ) : shownNotes.length === 0 ? (
            <p className="su-lot-empty">
              Nothing matches.{" "}
              <button type="button" className="linkish" onClick={() => setWords("")}>Show them all</button>
            </p>
          ) : (
            <div className="su-lot-notes-grid" role="list" aria-label="Board notes">
              {shownNotes.map((note) => {
                const { done, total } = checklistOf(note.text);
                const ex = noteExcerpt(note);
                const title = titleOf(note);
                return (
                  <div key={note.id} className="su-lot-note-item" role="listitem">
                    <button
                      type="button"
                      className="note-card su-lot-note-card"
                      onClick={() => closeOpenIfBlank(note.id)}
                    >
                      <span className="su-lot-note-head">
                        <b>{title}</b>
                        <span className="su-lot-kind su-lot-kind-note">Note</span>
                      </span>
                      {ex && <span className="note-card-text">{ex}</span>}
                      {total > 0 && (
                        <span className="note-card-tags">
                          <span className={cx("note-tag", done === total && "all-done")}>
                            {done}/{total} done
                          </span>
                        </span>
                      )}
                      <small>{when(note.updated)}</small>
                    </button>
                    <button
                      type="button"
                      className="su-lot-note-del"
                      aria-label={`Delete ${title}`}
                      title="Delete board note"
                      onClick={() => handleDeleteNote(note.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="su-lot-sec su-lot-topics-sec" aria-label="Parked topics">
          <div className="su-lot-sec-head">
            <div className="su-lot-sec-title">
              <h4>Parked topics</h4>
              <span className="su-lot-kind su-lot-kind-topic">Today&apos;s standup</span>
            </div>
          </div>
          {topics.length === 0 ? (
            <p className="su-lot-empty">Nothing parked yet.</p>
          ) : (
            <ul className="su-lot">
              {topics.map((topic) => (
                <li key={topic.id}>
                  <span className="su-lot-kind su-lot-kind-topic">Parked</span>
                  <span className="su-lot-topic-text">{topic.text}</span>
                  <small>raised by {topic.by}</small>
                  <button
                    type="button"
                    aria-label={`Remove ${topic.text}`}
                    title="Remove topic"
                    onClick={() => onRemove(topic.id)}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="su-hint">
            Park a topic at any point from the box at the top; it waits here until everyone has spoken.
          </p>
        </section>
      </div>
    </section>
  );
}
