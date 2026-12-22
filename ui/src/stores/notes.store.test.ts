// The page's notes: what you type shows at once and is saved a moment later; an empty note is never sent.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { appendToNote, editNote, flushNotes, loadNotes, newNote, noteFile, notesNow, keptLine, openNote, removeNote, resetNotes, titleOf, RETRY_FIRST_MS, RETRY_MAX_MS } from "./notes.store.ts";
import { CAMP_HEARD } from "../services/api.service.ts";

type Sent = { action: string; id: string; title?: string; text?: string; from?: unknown };
let sent: Sent[] = [];
let onCamp: object[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  sent = []; onCamp = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") { sent.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ ok: true })); }
    return new Response(JSON.stringify({ notes: onCamp }));
  }));
});
afterEach(() => { resetNotes(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

test("a new note waits for its first words, then is saved a moment after you stop typing", async () => {
  const n = newNote();
  expect(notesNow().open).toBe(n.id);
  await vi.advanceTimersByTimeAsync(2000);
  expect(sent).toEqual([]); // nothing in it: nothing to keep
  editNote(n.id, { text: "ask about the flaky" });
  editNote(n.id, { text: "ask about the flaky test" });
  expect(notesNow().notes[0].text).toBe("ask about the flaky test"); // on the page at once
  expect(notesNow().unsaved).toBe(true);
  await vi.advanceTimersByTimeAsync(800);
  expect(sent).toEqual([{ action: "save", id: n.id, title: "", text: "ask about the flaky test" }]); // one save, of where it ended up
  expect(notesNow().unsaved).toBe(false);
});

test("text picked from a thread starts a note that remembers its conversation, or is added to one", async () => {
  const n = newNote({ text: "Use a worktree per ticket.", from: { conversation: "c7", title: "Branching" } });
  appendToNote(n.id, "Rebase before the PR.");
  await flushNotes();
  expect(sent.at(-1)).toEqual({ action: "save", id: n.id, title: "", text: "Use a worktree per ticket.\n\nRebase before the PR.", from: { conversation: "c7", title: "Branching" } });
});

test("a note left empty goes; one that was saved is deleted on the camp too", async () => {
  const blank = newNote();
  openNote(null);
  expect(notesNow().notes).toEqual([]);
  expect(sent).toEqual([]); // the camp never had it
  const kept = newNote({ text: "keep me" });
  await flushNotes();
  await removeNote(kept.id);
  expect(sent.at(-1)).toEqual({ action: "remove", id: kept.id });
  expect(notesNow().open).toBeNull();
  expect(blank.id).not.toBe(kept.id);
});

test("reading the camp's notes keeps what's being written here, and a save that fails says so and is tried again", async () => {
  onCamp = [{ id: "aaaaaa111111", title: "Old", text: "from the camp", created: "2026-11-01T00:00:00.000Z", updated: "2026-11-01T00:00:00.000Z" }];
  await loadNotes();
  editNote("aaaaaa111111", { text: "typed here since" });
  await loadNotes(); // you came back to the window before it was saved
  expect(notesNow().notes[0].text).toBe("typed here since");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "The disk is full." }), { status: 500 })));
  await flushNotes();
  expect(notesNow().error).toBe("The disk is full.");
  expect(notesNow().unsaved).toBe(true);
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => { sent.push(JSON.parse(String(init!.body))); return new Response("{}"); }));
  await flushNotes();
  expect(sent.at(-1)?.text).toBe("typed here since");
  expect(notesNow().error).toBe("");
});

test("a save that fails is tried again by itself, after a wait that grows, until it goes through", async () => {
  let up = false;
  let tries = 0;
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
    if (init?.method !== "POST") return new Response(JSON.stringify({ notes: onCamp }));
    tries++;
    if (!up) throw new TypeError("Failed to fetch");
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ ok: true }));
  }));
  const n = newNote({ text: "written as the outpost restarted" });
  await vi.advanceTimersByTimeAsync(700); // (the moment after you stop typing)
  expect(tries).toBe(1);
  expect(notesNow()).toMatchObject({ unsaved: true, error: "Failed to fetch", retrying: true });
  // Left alone: 2 s, then 4 s, then 8 s after each failure, and never more than a minute apart.
  await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS - 100);
  expect(tries).toBe(1);
  await vi.advanceTimersByTimeAsync(100);
  expect(tries).toBe(2);
  await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS * 2);
  expect(tries).toBe(3);
  await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS * 4);
  expect(tries).toBe(4);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  const before = tries;
  await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
  expect(tries).toBe(before + 1);
  // A good read of the notes meanwhile doesn't unsay it: what was typed still isn't saved.
  await loadNotes();
  expect(notesNow()).toMatchObject({ unsaved: true, error: "Failed to fetch" });
  expect(notesNow().notes[0].text).toBe("written as the outpost restarted");
  // The outpost is back: the next try saves it, and the error goes.
  up = true;
  await vi.advanceTimersByTimeAsync(RETRY_MAX_MS);
  expect(sent).toEqual([{ action: "save", id: n.id, title: "", text: "written as the outpost restarted" }]);
  expect(notesNow()).toMatchObject({ unsaved: false, error: "", retrying: false });
  const done = tries;
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(tries).toBe(done); // saved: nothing more is sent
});

test("when the camp is heard from again, what's owed is saved at once, not when its wait is up", async () => {
  let up = false;
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
    if (!up) throw new TypeError("Failed to fetch");
    sent.push(JSON.parse(String(init!.body)));
    return new Response(JSON.stringify({ ok: true }));
  }));
  const n = newNote({ text: "kept through a restart" });
  await vi.advanceTimersByTimeAsync(800 + 10 * 60_000); // the wait is at a minute by now
  expect(sent).toEqual([]);
  up = true;
  window.dispatchEvent(new Event(CAMP_HEARD));
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual([{ action: "save", id: n.id, title: "", text: "kept through a restart" }]);
  expect(notesNow().unsaved).toBe(false);
});

test("a save the camp turns down isn't sent over and over: it waits for your next change", async () => {
  let tries = 0;
  vi.stubGlobal("fetch", vi.fn(async () => { tries++; return new Response(JSON.stringify({ error: "That note is too long." }), { status: 413 }); }));
  const n = newNote({ text: "far too long" });
  await vi.advanceTimersByTimeAsync(800);
  expect(notesNow()).toMatchObject({ unsaved: true, error: "That note is too long.", retrying: false });
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(tries).toBe(1);
  // Nor when the camp is heard from again or the network comes back: it would only be turned down again.
  window.dispatchEvent(new Event(CAMP_HEARD));
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(0);
  expect(tries).toBe(1);
  editNote(n.id, { text: "shorter" });
  await vi.advanceTimersByTimeAsync(800);
  expect(tries).toBe(2);
});

test("leaving the page sends what's unsaved so that it still arrives once the page is gone", async () => {
  const seen: (boolean | undefined)[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => { seen.push(init?.keepalive); return new Response(JSON.stringify({ ok: true })); }));
  const n = newNote({ text: "typed just before closing the tab" });
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(seen).toEqual([true]);
  // Too large for the browser to carry past the page: sent the ordinary way.
  editNote(n.id, { text: "x".repeat(70_000) });
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(seen).toEqual([true, undefined]);
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

test("a note is called by its title, or its first line; as a file it's Markdown under that name", async () => {
  expect(titleOf({ title: "", text: "\n## Things to ask\n- one" })).toBe("Things to ask");
  expect(titleOf({ title: " Plan ", text: "x" })).toBe("Plan");
  expect(titleOf({ title: "", text: "" })).toBe("Untitled note");
  expect(titleOf({ title: "", text: "- [x] water plants\n- [ ] standup" })).toBe("water plants");
  const f = noteFile({ title: "Plan: v2/beta?", text: "ship it" });
  expect(f.name).toBe("Plan v2 beta.md");
  expect(noteFile({ title: "", text: "Rebase before the PR." }).name).toBe("Rebase before the PR.md");
  expect(await f.text()).toBe("# Plan: v2/beta?\n\nship it\n");
  expect(await noteFile({ title: "", text: "# Own heading\n\nbody" }).text()).toBe("# Own heading\n\nbody\n");
});

test("the line for something kept ends in one full stop, with or without the sentence on Notes' zone", () => {
  expect(keptLine(undefined, true)).toBe("Kept in a new note.");
  expect(keptLine({ title: "Plumber", text: "" }, true)).toBe("Added to the note “Plumber”.");
  expect(keptLine(undefined, false)).toBe("Kept in a new note. Notes has no zone in your layout: give it one with /layout to see it.");
  expect(keptLine({ title: "", text: "call the plumber" }, false)).toBe("Added to the note “call the plumber”. Notes has no zone in your layout: give it one with /layout to see it.");
  for (const line of [keptLine(undefined, false), keptLine(undefined, true)]) expect(line).not.toMatch(/\.\./);
});
