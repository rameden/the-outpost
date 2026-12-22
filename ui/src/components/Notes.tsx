// The Notes panel: a place of your own to write things down beside a conversation.
//
// Closed, it's a slim tab; open, it's the list of your notes (narrow it by words) or the one
// you're writing. A note is plain text (Markdown works, and Preview shows it formatted) and is
// saved by itself a moment after you stop typing. From a note you can put its text in your
// message, or attach it to the message as a file. Going the other way, text you select in the
// thread gets a small "add to note" button (PickToNote.tsx), and every finished answer has a
// Note button of its own.
//
// A note can be a checklist: its "- [ ]" lines are boxes to tick (NoteChecklist.tsx), and its card
// says how far through you are. One set to "Uncheck every night" is reset by the night shift.
//
// Notes are yours: the crew doesn't read them unless one is in a message you send (notes.store.ts on
// the camp's side). Its size is its zone's: drag the line beside it.
//
// Two things the camp does with them, both only when you ask. "Write up as a ticket" has the
// Scout read the project's code and turn a note into a ticket the crew can work from (a title,
// acceptance criteria, a description in fixed sections); it's kept beside the note, and "Start
// work" puts it in your message. "Suggest ideas" asks what the project's record points at next:
// what comes back sits in the list marked as suggested, until you keep it or delete it.
//
// And two that make Outpost tickets of it (tickets.store.ts): "Turn into tickets" splits the note into
// pieces of work for you to choose from, and a ticket written up here can be added to them as it is.
// A note that's been filed says so, and opens its tickets.

import { memo, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cx, plural, when } from "../utils/format.ts";
import { flushNotes, isWriting, loadNotes, newNote, openNote, suggestIdeas, titleOf, useNotes } from "../stores/notes.store.ts";
import type { Note } from "../types/camp.ts";
import { Drawer } from "./bits.tsx";
import { Banner, Button, EmptyState, IconButton, Input, LinkButton, Pill, Plate, PlateBody, Rail } from "../parts/parts.tsx";
import type { RailSide } from "./Zones.tsx";
import { ErrorBoundary, ZoneBroken } from "./ErrorBoundary.tsx";
import { useKeysHeld } from "../hooks/useKeysHeld.ts";
import { Lines, Skeleton } from "./Skeleton.tsx";
import { lazyView } from "../services/build.service.ts";
import { checklistOf } from "../../../src/shared/checklist.ts";

import { w } from "../utils/words.ts";

// The note you're writing is fetched apart from the page's first script, a moment after it's drawn (App.tsx's warmLater).
export const NoteEditor = lazyView(() => import("./NoteEditor.tsx").then((m) => ({ default: m.NoteEditor })));
// Where it goes while it comes, or if it can't: the way back to the list, over the space the note will take.
function NoteFrame({ hold = false, children }: { hold?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useKeysHeld(box, hold);
  return (
    <div className="note-edit">
      <div className="note-bar"><IconButton icon="chevronLeft" label="All notes" title="Back to all your notes" onClick={() => openNote(null)} /></div>
      <div ref={box} className="note-read" tabIndex={hold ? -1 : undefined} data-keys-held={hold ? "" : undefined}>{children}</div>
    </div>
  );
}

// The slim tab down the edge that brings the panel back.
export function NotesRail({ onShow, side = "end" }: { onShow: () => void; side?: RailSide }) {
  return <Rail side={side} icon="note" label="Notes" aria-label="Show notes" title="Show your notes" onClick={onShow} />;
}

// onInsert: put this text in the message box. onAttach: attach the note to the message as a file.
// (Neither is passed on a page with no message box.) onOpenConversation: go to where a note came from.
// project: the project you're in (none, outside one): whose code a ticket is written from, and what ideas are suggested for.
export const NotesPanel = memo(function NotesPanel({ onHide, onInsert, onAttach, onOpenConversation, project }: {
  onHide: () => void; onInsert?: (text: string) => void; onAttach?: (note: Note) => void; onOpenConversation?: (id: string) => void; project?: { id: string; name: string };
}) {
  const { notes, loaded, open, unsaved, error, retrying, nightShift } = useNotes();
  const owed = unsaved && !!error; // a save failed, and what it carried is still only here
  const [words, setWords] = useState("");
  // Asking for ideas: while the camp thinks, and what came of it.
  const [thinking, setThinking] = useState(false);
  const [came, setCame] = useState("");
  const unkept = project ? notes.filter((n) => n.idea?.project === project.id && !n.idea.kept).length : 0;
  async function ideas(replace: boolean) {
    if (!project || thinking) return;
    setThinking(true); setCame("");
    const r = await suggestIdeas(project.id, replace);
    setThinking(false);
    if (r) setCame(r.added ? `${r.added} ${plural(r.added, "idea")} added.` : "Nothing new came to mind: the record doesn't point at anything yet.");
  }
  // Read them on opening, and again when you come back to the window (you may have written in another tab).
  useEffect(() => {
    void loadNotes();
    const again = () => void loadNotes();
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, []);
  const note = notes.find((n) => n.id === open);
  const shown = useMemo(() => {
    const w = words.toLowerCase().split(/\s+/).filter(Boolean);
    return notes.filter((n) => w.every((x) => `${n.title}\n${n.text}`.toLowerCase().includes(x)));
  }, [notes, words]);

  return (
    <Drawer icon="note" label="Notes" onHide={onHide} hideLabel="Hide the notes" hideTitle="Hide your notes"
      // (While a note is open its list, and the list's own New note button, are out of sight: the rail carries one.)
      tools={note && <IconButton icon="plus" label="New note" title="Start another note" onClick={() => newNote()} />}>
      <aside className="notes" aria-label="Notes">
        {error && (
          <div className="notes-error">
            <Banner tone="bad" title={error} actions={owed ? <Button small onClick={() => void flushNotes()}>Try now</Button> : undefined}>
              {owed && (retrying ? "What you wrote isn't saved yet. It's tried again by itself while this page stays open." : "What you wrote isn't saved yet.")}
            </Banner>
          </div>
        )}
        {note ? (
          <ErrorBoundary resetKey={note.id} fallback={(error, retry) => <NoteFrame><ZoneBroken name="This note" error={error} retry={retry} /></NoteFrame>}>
            {/* A new note takes the keyboard when it opens (NoteEditor), so this has it until then. */}
            <Suspense fallback={<NoteFrame hold={!note.title && !note.text}><Skeleton label="Opening the note"><Lines /></Skeleton></NoteFrame>}>
              <NoteEditor key={note.id} note={note} unsaved={unsaved} failed={owed} retrying={retrying} nightShift={nightShift} onInsert={onInsert} onAttach={onAttach} onOpenConversation={onOpenConversation} project={project} />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <>
            <div className="notes-top">
              <Input aria-label="Narrow your notes" placeholder="Narrow by words…" value={words} onChange={(ev) => setWords(ev.target.value)} />
              <Button small variant="primary" icon="plus" onClick={() => newNote()}>New note</Button>
            </div>
            <div className="notes-ideas">
              <Button small disabled={!project || thinking}
                title={project ? `Ask the ${w("camp")} what ${project.name}'s record points at next. What it suggests lands here, marked as suggested.` : "Open a project, or a conversation in one, first: ideas are suggested for a project."}
                onClick={() => ideas(false)}>{thinking ? "Thinking…" : "Suggest ideas"}</Button>
              {unkept > 0 && !thinking && <LinkButton icon={false} title="Clear out the suggestions you haven't kept (they won't be suggested again) and ask for others" onClick={() => ideas(true)}>Replace the {unkept} you haven't kept</LinkButton>}
              {came && <span className="pc-meta" role="status">{came}</span>}
            </div>
            {!loaded ? <div className="notes-empty"><EmptyState quiet title="Opening…" /></div>
              : !notes.length ? (
                <div className="notes-empty">
                  <EmptyState no="NOTES 00" title="Nothing noted yet.">
                    Write things down here as you work: what to ask next, a decision, a command worth keeping. Select text in the thread to add it to a note, or press Note under an answer.
                    <br /><span>Notes are yours. The {w("crew")} sees one only when you put it in a message.</span>
                  </EmptyState>
                </div>
              ) : !shown.length ? <div className="notes-empty"><EmptyState quiet title="Nothing matches."><LinkButton icon={false} inherit onClick={() => setWords("")}>Show them all</LinkButton></EmptyState></div>
              : (
                <div className="notes-list" role="list" aria-label={`${notes.length} ${plural(notes.length, "note")}`}>
                  {shown.map((n) => (
                    <div key={n.id} role="listitem">
                      <Plate className={cx("plate-opens note-plate", n.idea && !n.idea.kept && "suggested")}
                        title={<LinkButton icon={false} inherit className="opens-title" onClick={() => openNote(n.id)}>{titleOf(n)}</LinkButton>}
                        foot={<>
                          <ChecklistTag note={n} />
                          {n.idea && !n.idea.kept && <Pill tone="live">Suggested</Pill>}
                          {isWriting(n) ? <Pill>Ticket being written</Pill> : n.ticket && <Pill>Has a ticket</Pill>}
                          <span className="pc-meta">{when(n.updated)}{n.from ? ` · from ${n.from.title || "a conversation"}` : ""}</span>
                        </>}>
                        {excerpt(n) && <PlateBody><span className="note-card-text">{excerpt(n)}</span></PlateBody>}
                      </Plate>
                    </div>
                  ))}
                </div>
              )}
          </>
        )}
      </aside>
    </Drawer>
  );
});

// What a card shows of the note: its text, less the line already shown as its title, line breaks kept.
function excerpt(n: Note) {
  const lines = n.text.split("\n").map((l) => l.trim()).filter(Boolean);
  return (n.title.trim() ? lines : lines.slice(1)).join("\n").slice(0, 400);
}

// How far through its checklist a note is, on its card (and that it starts each day afresh).
function ChecklistTag({ note }: { note: Note }) {
  const { done, total } = checklistOf(note.text);
  if (!total) return null;
  return <span title={note.nightly ? "Unchecked every night" : undefined}><Pill tone={done === total ? "done" : "plain"}>{`${done}/${total} done${note.nightly ? " · daily" : ""}`}</Pill></span>;
}
