// The keyboard while the note editor is still being fetched: a new note opened before then (/note) must
// not leave you typing into the message box. The editor's file is held back here; Notes.test.tsx has it.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

let go: () => void;
beforeEach(() => {
  vi.resetModules();
  const gate = new Promise<void>((done) => { go = done; });
  vi.doMock("./NoteEditor.tsx", async (orig) => { await gate; return await orig<object>(); });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ notes: [] }))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.doUnmock("./NoteEditor.tsx"); });

// The panel beside a message box you're typing in, and a new note just asked for.
async function noteAskedFor() {
  const { NotesPanel } = await import("./Notes.tsx");
  const { newNote } = await import("../stores/notes.store.ts");
  render(<><textarea aria-label="message box" /><NotesPanel onHide={() => {}} /></>);
  await screen.findByText("Nothing noted yet.");
  const message = screen.getByLabelText("message box");
  message.focus();
  await act(async () => { newNote(); });
  return message;
}

test("a new note has the keyboard from the moment it's asked for: its wait first, then the note", async () => {
  const { typingIn } = await import("../config/shortcuts.ts");
  const message = await noteAskedFor();
  const wait = document.activeElement!;
  expect(wait).not.toBe(message);
  expect(wait.contains(screen.getByLabelText("Opening the note"))).toBe(true);
  expect(typingIn(wait)).toBe(true); // what's typed now is meant for the note, so it's no shortcut either
  expect(fireEvent(wait, new InputEvent("beforeinput", { bubbles: true, cancelable: true, data: "said" }))).toBe(false); // dictated: it would go in at the caret, in the message box
  await act(async () => { go(); });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("The note")));
});

test("gone back to the message box meanwhile, you're left there when the editor comes", async () => {
  const message = await noteAskedFor();
  message.focus();
  fireEvent.change(message, { target: { value: "half a sen" } });
  await act(async () => { go(); });
  await screen.findByLabelText("The note");
  expect(document.activeElement).toBe(message);
});
