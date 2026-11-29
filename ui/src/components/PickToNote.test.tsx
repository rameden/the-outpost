// Text selected in the thread: kept in a note, or read aloud.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetNotes } from "../stores/notes.store.ts";
import { NotesPanel } from "./Notes.tsx";
import { PickToNote } from "./PickToNote.tsx";
import { VoiceOn } from "../context/VoiceOn.tsx";
import { player, reading } from "../services/readaloud.service.ts";

const NOTES = [
  { id: "aaaaaa111111", title: "Release steps", text: "1. Tag\n2. Deploy", created: "2026-11-10T09:00:00.000Z", updated: "2026-11-12T09:00:00.000Z" },
  { id: "bbbbbb222222", title: "", text: "Ask about the flaky test\nIt fails on Windows only.", created: "2026-11-09T09:00:00.000Z", updated: "2026-11-11T09:00:00.000Z", from: { conversation: "c7", title: "CI trouble" } },
];
let sent: any[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") { sent.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ ok: true })); }
    return new Response(JSON.stringify({ notes: NOTES }));
  }));
});
afterEach(() => { cleanup(); resetNotes(); vi.unstubAllGlobals(); localStorage.clear(); });

// Select the text of an element, the way a drag across it would.
function select(el: Element) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = document.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
}

test("text selected in the thread can be kept in a note: the open one, or a new one", async () => {
  vi.useFakeTimers();
  const onAdd = vi.fn();
  const { rerender } = render(<><div id="feed"><p>Rebase before the PR.</p></div><p data-testid="outside">Not the thread.</p><PickToNote active={false} onAdd={onAdd} /></>);
  const up = () => { fireEvent.pointerUp(document); act(() => { vi.advanceTimersByTime(1); }); };
  select(screen.getByTestId("outside"));
  up();
  expect(screen.queryByRole("toolbar")).toBeNull(); // only the thread's text
  select(document.querySelector("#feed p")!);
  up();
  fireEvent.click(screen.getByRole("button", { name: "Add to a note" }));
  expect(onAdd).toHaveBeenLastCalledWith("Rebase before the PR.", true);
  expect(screen.queryByRole("toolbar")).toBeNull();
  vi.useRealTimers();

  // With a note open in the panel, it's offered first.
  render(<NotesPanel onHide={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /Release steps/ }));
  vi.useFakeTimers();
  rerender(<><div id="feed"><p>Rebase before the PR.</p></div><p data-testid="outside">Not the thread.</p><PickToNote active onAdd={onAdd} /></>);
  select(document.querySelector("#feed p")!);
  up();
  fireEvent.click(screen.getByRole("button", { name: "Add to “Release steps”" }));
  expect(onAdd).toHaveBeenLastCalledWith("Rebase before the PR.", false);
  vi.useRealTimers();
});

test("text selected in the thread can be read aloud, when a voice is connected", async () => {
  vi.useFakeTimers();
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  vi.stubGlobal("Audio", class { src = ""; playbackRate = 1; onended = null; onerror = null; play() { return Promise.resolve(); } pause() {} removeAttribute() {} });
  URL.createObjectURL = vi.fn(() => "blob:speech");
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path !== "/api/voice/speak") return realFetch(path, init);
    asked.push(JSON.parse(String(init?.body)).text);
    return new Response(new Blob(["mp3"]));
  }));
  const up = () => { fireEvent.pointerUp(document); act(() => { vi.advanceTimersByTime(1); }); };
  const { rerender } = render(<VoiceOn.Provider value={false}><div id="feed"><p>Rebase before the PR</p></div><PickToNote active={false} onAdd={() => {}} /></VoiceOn.Provider>);
  select(document.querySelector("#feed p")!);
  up();
  expect(screen.getByRole("toolbar")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Read aloud" })).toBeNull(); // no voice, no offer

  rerender(<VoiceOn.Provider value><div id="feed"><p>Rebase before the PR</p></div><PickToNote active={false} onAdd={() => {}} /></VoiceOn.Provider>);
  fireEvent.click(screen.getByRole("button", { name: "Read aloud" }));
  expect(asked).toEqual(["Rebase before the PR."]);
  expect(reading().what).toBe("Selected text");
  expect(screen.queryByRole("toolbar")).toBeNull();
  player.stop();
  vi.useRealTimers();
});
