// Your notes, as the page holds them: the list, which one is open in the Notes panel, and what
// you've typed that hasn't reached the camp yet.
//
// One store for the whole page, because notes are touched from far-apart places: the Notes panel
// writes them, the thread adds to them (text you picked out of an answer), and the message box's
// + menu attaches them. What you type shows at once and is saved a moment after you stop; a
// note with nothing in it is never sent, and goes when you leave it. A save that fails is tried
// again by itself, after a wait that grows, for as long as the page is open, and at once when the
// camp is heard from again: until then the note says it isn't saved yet.

import { useSyncExternalStore } from "react";
import { api, CAMP_HEARD, errorText, refused, storeGet, storeRemove, storeSet } from "../services/api.service.ts";
import { fromRepeat, sendOnce } from "../services/sendonce.service.ts";
import type { Note } from "../types/camp.ts";

export type NotesState = {
  notes: Note[];        // the one changed last first
  loaded: boolean;
  open: string | null;  // the note in the editor (remembered across reloads)
  unsaved: boolean;     // something typed here hasn't reached the camp yet
  error: string;        // why the last load or save didn't go through
  retrying: boolean;    // a save failed and is being tried again by itself
  nightShift: boolean;  // the night shift is on: it unchecks the checklists set to start each day afresh
};

const SAVE_AFTER_MS = 700;
// A save that failed is tried again after this long, then twice as long each time, up to a minute.
export const RETRY_FIRST_MS = 2000;
export const RETRY_MAX_MS = 60_000;
// The most a save may weigh to be sent as the page goes away (a browser gives such requests 64 KB between them).
const KEEPALIVE_MAX = 60_000;
const OPEN_KEY = "camp-note-open";

let state: NotesState = { notes: [], loaded: false, open: storeGet(OPEN_KEY), unsaved: false, error: "", retrying: false, nightShift: false };
const heard = new Set<() => void>();
const dirty = new Set<string>(); // changed here, not saved yet
const fresh = new Set<string>(); // made here and never saved: the camp doesn't have them
let timer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> = Promise.resolve();
let retryIn = 0;        // the wait before the next try of a save that failed (0: the last save went through)
let saveFailed = false; // the last save didn't go through, and what it carried is still owed
let turnedDown = false; // ...because the camp turned it down: it waits for your next change, and isn't sent again as it is

function set(change: Partial<NotesState>) {
  state = { ...state, ...change, unsaved: dirty.size > 0 };
  for (const fn of heard) fn();
}
const subscribe = (fn: () => void) => { heard.add(fn); return () => { heard.delete(fn); }; };
export const useNotes = () => useSyncExternalStore(subscribe, () => state);
// The notes right now, for a handler that acts on them without being redrawn by every keystroke.
export const notesNow = () => state;

const isEmpty = (n: Note) => !n.title.trim() && !n.text.trim();
const newestFirst = (a: Note, b: Note) => b.updated.localeCompare(a.updated);
function newId() {
  const bytes = new Uint8Array(6);
  try { crypto.getRandomValues(bytes); } catch { for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// What the camp adds to a note and the page never writes: its ticket, that one is being written,
// that it's a suggestion. They're taken from the camp's copy even while you're typing in the note.
const camps = (n: Note | undefined) => ({ ticket: n?.ticket, writing: n?.writing, idea: n?.idea });
// The camp's notes, with what's being written here kept as it is here: it's the newer.
function take(fromCamp: Note[]) {
  const mine = state.notes.filter((n) => dirty.has(n.id) || fresh.has(n.id)).map((n) => ({ ...n, ...camps(fromCamp.find((c) => c.id === n.id) ?? (fresh.has(n.id) ? n : undefined)) }));
  const notes = [...mine, ...fromCamp.filter((n) => !mine.some((m) => m.id === n.id))].sort(newestFirst);
  const open = state.open && notes.some((n) => n.id === state.open) ? state.open : null; // deleted since, in another tab
  if (!open) storeRemove(OPEN_KEY);
  // (A good read says nothing about a save that failed: that stays said until the save goes through.)
  set({ notes, loaded: true, open, error: saveFailed && dirty.size ? state.error : "" });
}

// What a note is called: its title, or (without one) its first line.
export function titleOf(n: Pick<Note, "title" | "text">) {
  const first = n.text.split("\n").map((l) => l.replace(/^[#>\-*\s]+(\[[ xX]\]\s*)?/, "").trim()).find(Boolean) ?? "";
  return n.title.trim() || (first.length > 60 ? `${first.slice(0, 60).trimEnd()}…` : first) || "Untitled note";
}

// What the page says when something is kept in a note: one sentence, with a full stop, and the
// second when Notes has no zone to show it in.
export function keptLine(target: Pick<Note, "title" | "text"> | undefined, hasNotes: boolean) {
  const kept = target ? `Added to the note “${titleOf(target)}”.` : "Kept in a new note.";
  return hasNotes ? kept : `${kept} Notes has no zone in your layout: give it one with /layout to see it.`;
}

// A note as a file, to attach to a message: Markdown, under its own name.
export function noteFile(n: Pick<Note, "title" | "text">): File {
  const name = titleOf(n).replace(/[^\w.\- ()]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 60).replace(/[.\s]+$/, "") || "note";
  const body = n.text.trim();
  return new File([/^#\s+\S/.test(body) || !n.title.trim() ? `${body}\n` : `# ${n.title.trim()}\n\n${body}\n`], `${name}.md`, { type: "text/markdown" });
}

// Read them from the camp. What's being written here stays as it is here: it's the newer.
export async function loadNotes() {
  try {
    const r = await api<{ notes: Note[]; nightShift?: boolean }>("/api/notes");
    state = { ...state, nightShift: r.nightShift === true };
    take(r.notes);
  } catch (e) { set({ loaded: true, ...(saveFailed && dirty.size ? {} : { error: errorText(e) }) }); } // (a save that failed keeps its own say)
}

function later(ms = SAVE_AFTER_MS) {
  clearTimeout(timer);
  timer = setTimeout(() => void flushNotes(), ms);
}

// Send everything that's waiting, now (one save at a time, in the order they were asked for).
// leaving: the page is going away, so each save is sent in a way the browser finishes without it.
export function flushNotes(leaving = false): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  saving = saving.then(async () => {
    for (const id of [...dirty]) {
      const n = state.notes.find((x) => x.id === id);
      dirty.delete(id);
      if (!n || isEmpty(n)) continue;
      try {
        const body = { action: "save", id, title: n.title, text: n.text, from: n.from, ...(n.nightly ? { nightly: true } : {}) };
        const r = await api<{ note?: Note }>("/api/notes", body, { keepalive: leaving && JSON.stringify(body).length < KEEPALIVE_MAX });
        fresh.delete(id);
        // (The camp says what became of its own additions: a ticket older than the note now, a suggestion that's yours.)
        set({ ...(r.note ? { notes: state.notes.map((x) => (x.id === id ? { ...x, ...camps(r.note) } : x)) } : {}) });
      } catch (e) {
        // Still owed. What the camp turned down (too long, say) won't go through as it is: it waits
        // for your next change. Anything else is tried again by itself, a little later each time.
        dirty.add(id);
        saveFailed = true;
        const again = !refused(e);
        turnedDown = !again;
        if (again) {
          retryIn = Math.min(retryIn ? retryIn * 2 : RETRY_FIRST_MS, RETRY_MAX_MS);
          if (timer === undefined) later(retryIn); // (unless you've typed since: that save is already on its way)
        }
        set({ error: errorText(e), retrying: again });
        return;
      }
    }
    retryIn = 0;
    saveFailed = false;
    turnedDown = false;
    set({ error: "", retrying: false });
  });
  return saving;
}
// The camp is heard from again (or the network is back): what's owed is tried now, not when its wait is up.
function tryOwedNow() { if (saveFailed && !turnedDown && dirty.size) { retryIn = 0; void flushNotes(); } }

// Which note the editor shows (null: the list). A note left with nothing in it goes.
export function openNote(id: string | null) {
  const leaving = state.notes.find((n) => n.id === state.open);
  if (id) storeSet(OPEN_KEY, id); else storeRemove(OPEN_KEY);
  set({ open: id });
  if (leaving && leaving.id !== id && isEmpty(leaving)) void removeNote(leaving.id);
}

// A new note. With something in it, it's saved; an empty one waits for its first words.
// from: the conversation its text was picked out of.
export function newNote(init: { title?: string; text?: string; from?: Note["from"] } = {}): Note {
  const now = new Date().toISOString();
  const note: Note = { id: newId(), title: init.title ?? "", text: init.text ?? "", created: now, updated: now, ...(init.from ? { from: init.from } : {}) };
  fresh.add(note.id);
  if (!isEmpty(note)) dirty.add(note.id);
  const leaving = state.notes.find((n) => n.id === state.open);
  storeSet(OPEN_KEY, note.id);
  set({ notes: [note, ...state.notes], open: note.id });
  if (leaving && isEmpty(leaving)) void removeNote(leaving.id);
  if (dirty.has(note.id)) later();
  return note;
}

// nightly: uncheck its checklist every night (the night shift does it).
export function editNote(id: string, change: { title?: string; text?: string; nightly?: boolean }) {
  if (!state.notes.some((n) => n.id === id)) return;
  dirty.add(id);
  set({ notes: state.notes.map((n) => (n.id === id ? { ...n, ...change, updated: new Date().toISOString() } : n)) });
  later();
}

// Add to the end of a note, a blank line after what's there.
export function appendToNote(id: string, text: string) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) return;
  editNote(id, { text: n.text.trim() ? `${n.text.trimEnd()}\n\n${text}` : text });
}

export async function removeNote(id: string) {
  const onCamp = !fresh.has(id);
  dirty.delete(id);
  fresh.delete(id);
  if (state.open === id) storeRemove(OPEN_KEY);
  set({ notes: state.notes.filter((n) => n.id !== id), open: state.open === id ? null : state.open });
  if (!onCamp) return;
  try { await saving; await api("/api/notes", { action: "remove", id }); }
  catch (e) { set({ error: errorText(e) }); void loadNotes(); } // still there: show it again
}

// ---------- What the camp does with a note ----------
// A ticket as one Markdown document: what's attached to a message, or copied out.
export function ticketText(t: NonNullable<Note["ticket"]>) {
  return `# ${t.title}\n\n` + (t.criteria.length ? `## Acceptance criteria\n${t.criteria.map((c) => `- [ ] ${c}`).join("\n")}\n\n` : "") + `${t.description.trim()}\n`;
}
// What goes in the message box to start work from a ticket (the ticket itself is attached beside it).
export function ticketBrief(t: NonNullable<Note["ticket"]>) {
  const list = t.criteria.length
    ? `Acceptance criteria (from the ticket):\n${t.criteria.map((c) => `- [ ] ${c}`).join("\n")}\n\n`
    : "The ticket lists no acceptance criteria: before changing anything, tell me what you take \"done\" to mean here.\n\n";
  return `Work on this: ${t.title}\n\nThe ticket is attached: read it first.\n\n${list}` +
    "When you're done, go through the criteria one by one and say which are met (with the file or test that shows it) and which aren't.";
}
// A ticket is being written for this note right now. (One started long ago and never finished was cut off: it can be asked for again.)
const WRITING_MS = 20 * 60_000;
export const isWriting = (n: Note, now = Date.now()) => !!n.writing && now - new Date(n.writing.started).getTime() < WRITING_MS;

// Have the camp write a note up as a ticket (project: whose code to read first). What you've typed is saved first: that's what gets written up.
export async function writeTicket(id: string, project?: string): Promise<string | null> {
  try {
    await flushNotes();
    const r = await sendOnce<{ thread: string; notes: Note[] }>("/api/notes/ticket", { id, ...(project ? { project } : {}) });
    if (fromRepeat(r)) await loadNotes(); else take(r.notes); // (a repeat's answer may carry the list as it was the first time)
    return r.thread;
  } catch (e) { set({ error: errorText(e) }); return null; }
}
// A suggestion of the camp's becomes yours: it stays when the others are replaced.
export async function keepIdea(id: string) {
  try {
    const r = await api<{ note: Note }>("/api/notes", { action: "keep", id });
    set({ error: "", notes: state.notes.map((n) => (n.id === id ? { ...n, ...camps(r.note) } : n)) });
  } catch (e) { set({ error: errorText(e) }); }
}
// Ask the camp what to work on next in a project. replace: the suggestions you never kept go first.
export async function suggestIdeas(project: string, replace = false): Promise<{ added: number; cleared: number } | null> {
  try {
    await flushNotes();
    const r = await sendOnce<{ added: number; cleared: number; notes: Note[] }>("/api/ideas", { project, ...(replace ? { replace: true } : {}) });
    if (fromRepeat(r)) await loadNotes(); else take(r.notes);
    return { added: r.added, cleared: r.cleared };
  } catch (e) { set({ error: errorText(e) }); return null; }
}

// Leaving the page (or putting it in the background): what's typed goes to the camp first, sent so
// that it still arrives if the page is gone before the answer.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && dirty.size) void flushNotes(true); });
  window.addEventListener(CAMP_HEARD, tryOwedNow);
  window.addEventListener("online", tryOwedNow);
}

// For tests: start from nothing.
export function resetNotes() {
  clearTimeout(timer);
  timer = undefined;
  dirty.clear();
  fresh.clear();
  saving = Promise.resolve();
  retryIn = 0;
  saveFailed = false;
  state = { notes: [], loaded: false, open: null, unsaved: false, error: "", retrying: false, nightShift: false };
  for (const fn of heard) fn();
}
