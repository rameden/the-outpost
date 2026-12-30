// One run in the feed: your message, the answer under it, and what its footer offers once it's done.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampEvent } from "../types/camp.ts";
import { Feed } from "./Feed.tsx";
import { SlackPost } from "./context/SlackPost.tsx";
import { createFeedStore } from "./store.ts";
import { hear } from "../services/bus.service.ts";
import { player, reading } from "../services/readaloud.service.ts";

const posts: { path: string; body: unknown }[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

let seq = 0;
function send(store: ReturnType<typeof createFeedStore>, ...bodies: object[]) {
  act(() => {
    for (const b of bodies) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent);
    vi.advanceTimersByTime(20); // the store tells React once per frame
  });
}
const qm = { who: "Quartermaster", emoji: "🧭", depth: 0 };
const card = (task: string) => screen.getByRole("heading", { name: task }).closest("article")!;

test("feedback: a thumb is saved at once, a note on Save, and it shows where the note was kept", async () => {
  vi.useRealTimers();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    posts.push({ path, body });
    return new Response(JSON.stringify({ ok: true, rating: body.rating, note: body.note ?? "", kept: body.note && body.keep ? "the Quartermaster's memory" : null }), { status: 200 });
  }));
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const apply = (...bodies: object[]) => act(() => { for (const b of bodies) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent); });
  apply({ type: "expedition_start", id: "f1", task: "Plan the release", source: "user", expeditionId: "f1" });
  await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Plan the release" })).toBeTruthy());
  expect(screen.queryByRole("group", { name: "How was this?" })).toBeNull(); // not while it's running
  apply({ type: "expedition_end", id: "f1", status: "done", text: "Planned.", expeditionId: "f1" });
  await vi.waitFor(() => expect(screen.getByRole("group", { name: "How was this?" })).toBeTruthy());

  fireEvent.click(screen.getByRole("button", { name: "Not what I wanted" }));
  await vi.waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/feedback", body: { id: "f1", rating: "down", note: "" } }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Not what I wanted" }).getAttribute("aria-pressed")).toBe("true"));
  const note = screen.getByRole("textbox", { name: "Feedback note" });
  expect(note.getAttribute("placeholder")).toMatch(/do differently next time/);
  fireEvent.change(note, { target: { value: "Too many quests. Batch the small ones." } });
  fireEvent.click(screen.getByRole("button", { name: "Save note" }));
  await vi.waitFor(() => expect(screen.getByText("Kept in the Quartermaster's memory")).toBeTruthy());
  expect(posts.at(-1)!.body).toEqual({ id: "f1", rating: "down", note: "Too many quests. Batch the small ones.", keep: true });
  expect(screen.queryByRole("textbox", { name: "Feedback note" })).toBeNull();
});

test("feedback given earlier comes back with the feed, and jobs aren't rated", async () => {
  vi.useRealTimers();
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  act(() => {
    for (const b of [
      { type: "expedition_start", id: "g1", task: "Summarize the wiki", source: "user", expeditionId: "g1" },
      { type: "expedition_end", id: "g1", status: "done", text: "ok", expeditionId: "g1" },
      { type: "feedback", id: "g1", rating: "up", note: "Right length.", kept: "the Quartermaster's memory", expeditionId: "g1" },
      { type: "expedition_start", id: "j1", task: "Nightly check", source: "job", job: "nightly", expeditionId: "j1" },
      { type: "expedition_end", id: "j1", status: "done", text: "ok", expeditionId: "j1" },
    ]) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent);
  });
  await vi.waitFor(() => expect(screen.getByRole("group", { name: "Your feedback" })).toBeTruthy());
  const rated = card("Summarize the wiki");
  expect(within(rated).getByRole("button", { name: "Good answer" }).getAttribute("aria-pressed")).toBe("true");
  expect(within(rated).getByText("“Right length.”")).toBeTruthy();
  expect(within(card("Nightly check")).queryByRole("button", { name: "Good answer" })).toBeNull();
});

test("a run reads as an exchange: your message, formatted, then the answer; no card header", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, { type: "expedition_start", id: "exp-m", task: "Swap the buttons in `mp-544`: it should be **Open** then Export\n- keep the icons", source: "user" });
  const ask = screen.getByRole("heading", { level: 3 });
  // What you typed is shown the way the message box showed it, not with its markers.
  expect(ask.className).toBe("ask-text");
  expect(ask.closest(".ask-bubble .pc-bubble")).toBeTruthy();
  expect(within(ask).getByText("mp-544").tagName).toBe("CODE");
  expect(within(ask).getByText("Open").tagName).toBe("STRONG");
  expect(within(ask).getByRole("listitem").textContent).toBe("keep the icons");
  const run = ask.closest("article")!;
  expect(run.querySelector(".exp-head")).toBeNull();
  expect(within(run).queryByText("Expedition")).toBeNull();
  expect(within(run).queryByText(/Follow-up/)).toBeNull();
  expect(run.querySelector(".exp-ask time")).toBeTruthy();
  // Your message first, the answer after it, and while it runs, Stop under the answer. Until something comes back, the answer says it's on its way.
  expect([...run.children].map((c) => c.className)).toEqual(["exp-ask", "exp-reply", "run-stop"]);
  expect(within(run).getByRole("status").textContent).toBe("Reading your message…");
  // Stop floats under the answer: an icon, not a row inside it.
  const stop = within(run).getByRole("button", { name: "Stop" });
  expect(stop.closest(".run-stop")).toBeTruthy();
  expect(stop.closest(".exp-reply")).toBeNull();
  expect(stop.textContent).toBe("");
  send(store, { type: "text", ...qm, text: "On it.", expeditionId: "exp-m" });
  expect(within(run).queryByRole("status")).toBeNull();
  expect(within(run.querySelector(".exp-reply") as HTMLElement).getByText("On it.")).toBeTruthy();
});

test("under the message: a reply says it follows on, and a scheduled job says it wasn't typed just now", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store,
    { type: "expedition_start", id: "exp-1", task: "First question", source: "user" },
    { type: "expedition_end", id: "exp-1", status: "done", text: "Answered." },
    { type: "expedition_start", id: "exp-2", task: "And another thing", source: "user", replyTo: "exp-1" },
    { type: "expedition_start", id: "exp-3", task: "Summarise the wiki", source: "job", job: "wiki-digest" },
  );
  expect(card("First question").querySelector(".ask-bubble .pc-bubble__meta")!.textContent).not.toMatch(/Follow-up|job/);
  expect(within(card("And another thing")).getByText(/Follow-up/).title).toBe("Carries the earlier conversation");
  const job = card("Summarise the wiki");
  expect(within(job).getByText(/Scheduled job · wiki-digest/)).toBeTruthy();
  // A job has nobody to talk to: it can be stopped, and that's all.
  expect(within(job).getByText("A scheduled job is running.")).toBeTruthy();
  expect(within(job).getByRole("button", { name: "Stop" })).toBeTruthy();
  expect(within(job).getByRole("status").textContent).toBe("Starting…");
});

test("a very long message is folded until you ask for all of it", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const brief = "Pick up APP-12\n" + Array.from({ length: 20 }, (_, i) => `- criterion ${i + 1}`).join("\n");
  send(store, { type: "expedition_start", id: "exp-long", task: brief, source: "user" }, { type: "expedition_start", id: "exp-short", task: "Short one", source: "user" });
  const ask = card("Short one").parentElement!.querySelector<HTMLElement>('[data-id="exp-long"] .ask-text')!;
  expect(ask.className).toBe("ask-text folded");
  const more = within(ask.closest("article")!).getByRole("button", { name: "Show all of it" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(more);
  expect(ask.className).toBe("ask-text");
  expect(within(ask.closest("article")!).getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
  expect(within(card("Short one")).queryByRole("button", { name: /Show/ })).toBeNull();
});

test("Post to Slack sits under a finished answer only where the conversation has a linked Slack thread, and hands over the answer", () => {
  const store = createFeedStore();
  const post = vi.fn();
  const view = render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store,
    { type: "expedition_start", id: "s1", task: "What did they decide?", source: "user" },
    { type: "text", ...qm, text: "They **print one** for the board.", expeditionId: "s1" },
    { type: "expedition_end", id: "s1", status: "done", text: "done" },
  );
  expect(within(card("What did they decide?")).queryByRole("button", { name: "Post to Slack" })).toBeNull(); // no linked thread: nothing offered
  view.rerender(<SlackPost.Provider value={post}><Feed store={store} onReply={() => {}} onExample={() => {}} /></SlackPost.Provider>);
  fireEvent.click(within(card("What did they decide?")).getByRole("button", { name: "Post to Slack" }));
  expect(post.mock.calls).toEqual([["They **print one** for the board."]]);
});

test("Note under a finished answer asks for the answer itself to be kept in a note", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store,
    { type: "expedition_start", id: "n1", task: "How do I rebase?", source: "user" },
    { type: "tool", ...qm, tool: "read_file", input: "docs/git.md", expeditionId: "n1" },
    { type: "text", ...qm, text: "Looking it up.", expeditionId: "n1" },
    { type: "text", ...qm, text: "Run `git rebase main`, then force-push.", expeditionId: "n1" },
  );
  expect(within(card("How do I rebase?")).queryByRole("button", { name: "Note" })).toBeNull(); // not while it's still being written
  send(store, { type: "expedition_end", id: "n1", status: "done", text: "done" });
  const heard: unknown[] = [];
  const on = (ev: Event) => heard.push((ev as CustomEvent).detail);
  window.addEventListener("camp:ask", on);
  fireEvent.click(within(card("How do I rebase?")).getByRole("button", { name: "Note" }));
  window.removeEventListener("camp:ask", on);
  expect(heard).toEqual([{ do: "note", text: "Run `git rebase main`, then force-push." }]);
});

test("ADHD version, left of Note: written once, shown in the answer's place, and the original again on a second press", async () => {
  vi.useRealTimers();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ ok: true, text: "1. Run `git rebase main`.\n2. Force-push." }), { status: 200 });
  }));
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  act(() => {
    for (const b of [
      { type: "expedition_start", id: "a1", task: "How do I rebase?", source: "user" },
      { type: "text", ...qm, text: "Sure! So you'll want to run `git rebase main` and then force-push.", expeditionId: "a1" },
      { type: "expedition_end", id: "a1", status: "done", text: "done" },
    ]) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent);
  });
  await screen.findByRole("heading", { name: "How do I rebase?" }); // the store tells React on the next frame
  const run = () => card("How do I rebase?");
  const adhd = await within(run()).findByRole("button", { name: "ADHD version" });
  expect(adhd.nextElementSibling?.getAttribute("aria-label")).toBe("Note"); // it sits just left of Note
  fireEvent.click(adhd);
  expect(await within(run()).findByText("ADHD'ed", { selector: ".adhd-mark" })).toBeTruthy();
  expect(within(run()).getByText("Force-push.")).toBeTruthy();
  expect(within(run()).queryByText(/Sure! So you'll want/)).toBeNull();
  expect(posts).toEqual([{ path: "/api/adhd-version", body: { text: "Sure! So you'll want to run `git rebase main` and then force-push." } }]);
  // Note takes the version on screen.
  const heard: unknown[] = [];
  const on = (ev: Event) => heard.push((ev as CustomEvent).detail);
  window.addEventListener("camp:ask", on);
  fireEvent.click(within(run()).getByRole("button", { name: "Note" }));
  window.removeEventListener("camp:ask", on);
  expect(heard).toEqual([{ do: "note", text: "1. Run `git rebase main`.\n2. Force-push." }]);
  // Pressed again: the original, without asking the server; and back again, still without asking.
  fireEvent.click(within(run()).getByRole("button", { name: "Show the original" }));
  expect(within(run()).getByText(/Sure! So you'll want/)).toBeTruthy();
  expect(within(run()).queryByText("ADHD'ed")).toBeNull(); // the original isn't
  fireEvent.click(within(run()).getByRole("button", { name: "ADHD version" }));
  expect(within(run()).getByText("Force-push.")).toBeTruthy();
  expect(posts).toHaveLength(1);
});

test("an answer written with ADHD-style replies on is badged ADHD'ed, and offers its regular version instead", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store,
    { type: "expedition_start", id: "w1", task: "Ship it", source: "user", adhd: true },
    { type: "text", ...qm, text: "1. Push the branch.", expeditionId: "w1" },
    { type: "expedition_end", id: "w1", status: "done", text: "done" },
    { type: "expedition_start", id: "w2", task: "Ship that", source: "user" },
    { type: "text", ...qm, text: "Push the branch.", expeditionId: "w2" },
    { type: "expedition_end", id: "w2", status: "done", text: "done" },
  );
  expect(within(card("Ship it")).getByText("ADHD'ed").getAttribute("title")).toBe("Written with ADHD-style replies on");
  expect(within(card("Ship it")).queryByRole("button", { name: "ADHD version" })).toBeNull();
  expect(within(card("Ship it")).getByRole("button", { name: "Regular version" })).toBeTruthy();
  expect(within(card("Ship that")).queryByText("ADHD'ed")).toBeNull();
  expect(within(card("Ship that")).getByRole("button", { name: "ADHD version" })).toBeTruthy();
  expect(within(card("Ship that")).queryByRole("button", { name: "Regular version" })).toBeNull();
});

test("the regular version of an ADHD-style answer: asked for once, shown without the badge, and the ADHD one again on a second press", async () => {
  vi.useRealTimers();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ ok: true, text: "The branch is ready, so the next thing to do is push it." }), { status: 200 });
  }));
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  act(() => {
    for (const b of [
      { type: "expedition_start", id: "r1", task: "Ship this", source: "user", adhd: true },
      { type: "text", ...qm, text: "1. Push the branch.", expeditionId: "r1" },
      { type: "expedition_end", id: "r1", status: "done", text: "done" },
    ]) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent);
  });
  await screen.findByRole("heading", { name: "Ship this" });
  const run = () => card("Ship this");
  fireEvent.click(await within(run()).findByRole("button", { name: "Regular version" }));
  expect(await within(run()).findByText(/the next thing to do is push it/)).toBeTruthy();
  expect(within(run()).queryByText("ADHD'ed")).toBeNull(); // the regular version isn't
  expect(posts).toEqual([{ path: "/api/adhd-version", body: { text: "1. Push the branch.", regular: true } }]);
  fireEvent.click(within(run()).getByRole("button", { name: "Show the ADHD version" }));
  expect(within(run()).getByText("ADHD'ed").getAttribute("title")).toBe("Written with ADHD-style replies on");
  expect(within(run()).getByText("Push the branch.")).toBeTruthy();
  expect(posts).toHaveLength(1);
});

test("Read aloud under a finished answer reads the answer, said without its Markdown", async () => {
  const asked: string[] = [];
  vi.stubGlobal("Audio", class { src = ""; playbackRate = 1; onended = null; onerror = null; play() { return Promise.resolve(); } pause() {} removeAttribute() {} });
  URL.createObjectURL = vi.fn(() => "blob:speech");
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (_path: string, init?: RequestInit) => { asked.push(JSON.parse(String(init?.body)).text); return new Response(new Blob(["mp3"])); }));
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store,
    { type: "expedition_start", id: "r1", task: "How do I rebase?", source: "user" },
    { type: "text", ...qm, text: "Run `git rebase main`, then **force-push**.", expeditionId: "r1" },
  );
  expect(within(card("How do I rebase?")).queryByRole("button", { name: "Read aloud" })).toBeNull(); // not while it's still being written
  send(store, { type: "expedition_end", id: "r1", status: "done", text: "done" });
  fireEvent.click(within(card("How do I rebase?")).getByRole("button", { name: "Read aloud" }));
  expect(asked).toEqual(["Run git rebase main, then force-push."]);
  expect(reading().what).toBe("Quartermaster's answer");
  expect(within(card("How do I rebase?")).getByRole("button", { name: "Stop reading" })).toBeTruthy();
  player.stop();
  vi.unstubAllGlobals();
});

test("Copy under a finished answer copies the answer's Markdown source", async () => {
  const written: string[] = [];
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (t: string) => { written.push(t); } } });
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const text = "Run `git rebase main`, then **force-push**:\n\n```bash\ngit push -f\n```";
  send(store,
    { type: "expedition_start", id: "c1", task: "How do I rebase?", source: "user" },
    { type: "text", ...qm, text, expeditionId: "c1" },
  );
  expect(within(card("How do I rebase?")).queryByRole("button", { name: "Copy" })).toBeNull(); // not while it's still being written
  send(store, { type: "expedition_end", id: "c1", status: "done", text: "done" });
  await act(async () => { fireEvent.click(within(card("How do I rebase?")).getByRole("button", { name: "Copy" })); });
  expect(written).toEqual([text]);
  expect(within(card("How do I rebase?")).getByRole("button", { name: "Copied" })).toBeTruthy();
  act(() => { vi.advanceTimersByTime(1600); });
  expect(within(card("How do I rebase?")).getByRole("button", { name: "Copy" })).toBeTruthy();
});

test("a crew member on a page: a row under the stretch of calls while their latest call is the browser's", () => {
  URL.createObjectURL = () => "blob:shot";
  URL.revokeObjectURL = () => {};
  const store = createFeedStore();
  const pilot = { who: "Test Pilot", emoji: "🧪", depth: 0 };
  const view = render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, { type: "expedition_start", id: "b1", task: "Check the page", source: "user", expeditionId: "b1" },
    { type: "tool", ...pilot, tool: "read_file", input: "a.md", expeditionId: "b1" });
  expect(screen.queryByRole("button", { name: "Open the browser" })).toBeNull();
  // The call that opens their first tab can't say which tab: the row comes with the next one.
  send(store, { type: "tool", ...pilot, tool: "browser_open", input: "http://localhost:5173", expeditionId: "b1" });
  expect(screen.queryByRole("button", { name: "Open the browser" })).toBeNull();
  send(store, { type: "tool", ...pilot, tool: "browser_read", input: "{}", tab: "T1", expeditionId: "b1" });
  expect(screen.getByText(/Test Pilot is on a page in the browser/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Take over" })).toBeTruthy();
  expect(card("Check the page").querySelector(".pc-qrow .browsing")).toBeTruthy();
  // They've moved on to something else: no row.
  send(store, { type: "tool", ...pilot, tool: "read_file", input: "b.md", expeditionId: "b1" });
  expect(screen.queryByRole("button", { name: "Open the browser" })).toBeNull();
  view.unmount();

  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, { type: "tool", ...pilot, tool: "browser_click", input: "ref_2", tab: "T1", expeditionId: "b1" });
  fireEvent.click(card("Check the page").querySelector<HTMLElement>("button.pc-qrow__row")!);
  expect(card("Check the page").querySelectorAll(".lg-act")).toHaveLength(5);
  expect(card("Check the page").querySelector(".pc-qrow .browsing")).toBeTruthy(); // under the stretch's lines
  expect(screen.getByRole("button", { name: "Take over" })).toBeTruthy();
});

test("a next step the reply offered: its button shows once the run is done, sends it once, and goes", async () => {
  vi.useRealTimers();
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const apply = (...bodies: object[]) => act(() => { for (const b of bodies) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent); });
  apply({ type: "expedition_start", id: "n1", task: "Review PR 6002", source: "user", expeditionId: "n1" },
    { type: "text", ...qm, text: "Comment 2 goes on line 11. Post it?", expeditionId: "n1" });
  await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Review PR 6002" })).toBeTruthy());
  expect(within(card("Review PR 6002")).queryByRole("button", { name: "Post" })).toBeNull();
  apply({ type: "expedition_end", id: "n1", status: "done", text: "Comment 2 goes on line 11. Post it?", next: { id: "s1", label: "Post", who: "warden" } });
  await vi.waitFor(() => expect(within(card("Review PR 6002")).getByRole("button", { name: "Post" })).toBeTruthy());
  fireEvent.click(within(card("Review PR 6002")).getByRole("button", { name: "Post" }));
  await vi.waitFor(() => expect(posts).toContainEqual({ path: "/api/send", body: { next: "s1" } }));
  await vi.waitFor(() => expect(within(card("Review PR 6002")).queryByRole("button", { name: "Post" })).toBeNull());
});

test("beside a Push the camp offered, Walk through asks for the branch's walkthrough; Push is still one press, and other steps have none", async () => {
  vi.useRealTimers();
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const apply = (...bodies: object[]) => act(() => { for (const b of bodies) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent); });
  const walk = { link: "web", path: "/r/web-tally", branch: "by-step" };
  apply({ type: "expedition_start", id: "w1", thread: "w1", task: "Count by a step", source: "user", expeditionId: "w1" },
    { type: "text", ...qm, text: "Committed on by-step.", expeditionId: "w1" },
    { type: "expedition_end", id: "w1", status: "done", text: "Committed on by-step.", next: { id: "p1", label: "Push", who: "artificer", walk } },
    { type: "expedition_start", id: "w2", thread: "w2", task: "Review PR 7", source: "user", expeditionId: "w2" },
    { type: "expedition_end", id: "w2", status: "done", text: "Post it?", next: { id: "p2", label: "Post", who: "warden" } });
  await vi.waitFor(() => expect(within(card("Count by a step")).getByRole("button", { name: "Push" })).toBeTruthy());
  const foot = within(card("Count by a step").querySelector<HTMLElement>(".exp-foot")!);
  expect(foot.getAllByRole("button").map((b) => b.textContent).filter((t) => t === "Push" || t === "Walk through")).toEqual(["Push", "Walk through"]); // beside it, after it
  expect(foot.getByRole("button", { name: "Push" }).className).toContain("pc-btn--primary"); // Push is the filled one
  expect(foot.getByRole("button", { name: "Walk through" }).className).not.toContain("pc-btn--primary");
  expect(within(card("Review PR 7")).queryByRole("button", { name: "Walk through" })).toBeNull();
  expect(posts.filter((p) => p.path.startsWith("/api/walkthrough"))).toEqual([]); // nothing is built, or asked about, until it's pressed

  fireEvent.click(foot.getByRole("button", { name: "Walk through" }));
  await vi.waitFor(() => expect(posts).toContainEqual({ path: "/api/walkthrough", body: { thread: "w1", after: "w1", link: "web", path: "/r/web-tally" } }));
  // Push never waits on it: one press sends the step, as it did.
  fireEvent.click(foot.getByRole("button", { name: "Push" }));
  await vi.waitFor(() => expect(posts).toContainEqual({ path: "/api/send", body: { next: "p1" } }));
  expect(posts.filter((p) => p.path === "/api/send")).toHaveLength(1);
  // The conversation moves on: the offer goes, and Walk through with it.
  apply({ type: "expedition_start", id: "w3", thread: "w1", task: "Push it", source: "user", expeditionId: "w3" });
  await vi.waitFor(() => expect(within(card("Count by a step")).queryByRole("button", { name: "Walk through" })).toBeNull());
});

test("a step the crew offered, or none at all, leaves each repo's branch to walk through, until the conversation moves on", async () => {
  vi.useRealTimers();
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const apply = (...bodies: object[]) => act(() => { for (const b of bodies) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent); });
  const toWalk = [{ link: "web", path: "/r/web-limits", branch: "limits" }, { link: "api", path: "/r/api-limits", branch: "limits" }];
  const walks = (task: string) => within(card(task)).queryAllByRole("button", { name: /^Walk through/ }).map((b) => b.textContent);
  apply({ type: "expedition_start", id: "m1", thread: "m1", task: "Limit the share route", source: "user", expeditionId: "m1" },
    { type: "expedition_end", id: "m1", status: "done", text: "Committed in both.", next: { id: "q1", label: "Open the PRs", who: "artificer" }, toWalk },
    { type: "expedition_start", id: "m2", thread: "m2", task: "Limit the other route", source: "user", expeditionId: "m2" },
    { type: "expedition_end", id: "m2", status: "done", text: "Is the name right?", toWalk: toWalk.slice(0, 1) });
  await vi.waitFor(() => expect(walks("Limit the share route")).toEqual(["Walk through web", "Walk through api"]));
  expect(within(card("Limit the share route")).getByRole("button", { name: "Open the PRs" })).toBeTruthy();
  expect(walks("Limit the other route")).toEqual(["Walk through"]);
  apply({ type: "expedition_start", id: "m3", thread: "m2", task: "Yes", source: "user", expeditionId: "m3" });
  await vi.waitFor(() => expect(walks("Limit the other route")).toEqual([]));
  expect(walks("Limit the share route")).toHaveLength(2);
});

test("a crew member you wrote to who says it's a teammate's job: the button under the reply sends the request on", async () => {
  vi.useRealTimers();
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const apply = (...bodies: object[]) => act(() => { for (const b of bodies) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent); });
  apply({ type: "expedition_start", id: "r1", task: "@wizard Explain impulse control to a 7 year old", source: "direct", expeditionId: "r1" },
    { type: "expedition_end", id: "r1", status: "done", text: "That's the Scribe's job.", next: { id: "s9", label: "Ask the Scribe", who: "scribe" } });
  const button = await screen.findByRole("button", { name: "Ask the Scribe" });
  expect(button.getAttribute("title")).toMatch(/Send the same request to .+, who steps into this conversation/);
  fireEvent.click(button);
  await vi.waitFor(() => expect(posts).toContainEqual({ path: "/api/send", body: { next: "s9" } }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Ask the Scribe" })).toBeNull());
});

test("a next step whose send got no answer stays, and pressed again is the same attempt; the camp's refusal takes it away", async () => {
  vi.useRealTimers();
  const keys: (string | undefined)[] = [];
  let reply: () => Promise<Response> = async () => { throw new TypeError("Failed to fetch"); };
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    keys.push((init?.headers as Record<string, string>)["x-idempotency-key"]);
    return reply();
  }));
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  act(() => {
    for (const b of [
      { type: "expedition_start", id: "n2", task: "Review PR 6003", source: "user", expeditionId: "n2" },
      { type: "expedition_end", id: "n2", status: "done", text: "Post it?", next: { id: "s2", label: "Post", who: "warden" } },
    ]) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent);
  });
  const post = () => within(card("Review PR 6003")).queryByRole<HTMLButtonElement>("button", { name: "Post" });
  await vi.waitFor(() => expect(post()).toBeTruthy());
  const told: unknown[] = [];
  const off = hear((ask) => told.push(ask));
  fireEvent.click(post()!);
  await vi.waitFor(() => expect(told).toEqual([{ do: "tell", text: "Failed to fetch", error: true }]));
  await vi.waitFor(() => expect(post()?.disabled).toBe(false)); // still there: it may not have been taken
  reply = async () => new Response(JSON.stringify({ error: "That step was already sent." }), { status: 409 });
  fireEvent.click(post()!);
  await vi.waitFor(() => expect(post()).toBeNull()); // the camp says it's gone
  expect(posts).toEqual([{ path: "/api/send", body: { next: "s2" } }, { path: "/api/send", body: { next: "s2" } }]);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  off();
});

test("Resume goes from a card once a later run has taken it up, live and in a feed that's replayed", () => {
  const run = (id: string, task: string) => [
    { type: "expedition_start", id, task, source: "user", thread: "r1", expeditionId: id },
    { type: "expedition_end", id, status: "interrupted", text: "Cut off.", expeditionId: id },
  ];
  const resume = (task: string) => within(card(task)).queryByRole("button", { name: "Resume" });
  const store = createFeedStore();
  const view = render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, ...run("r1", "Tidy the wiki"), ...run("r2", "Sort the notes"));
  expect(resume("Tidy the wiki")).toBeTruthy();

  send(store, { type: "expedition_start", id: "r3", task: "Pick up where you left off", source: "user", thread: "r1", replyTo: "r1", expeditionId: "r3" },
    { type: "carried_on", id: "r1", by: "r3", expeditionId: "r1" });
  expect(resume("Tidy the wiki")).toBeNull();
  expect(card("Tidy the wiki").textContent).toContain("interrupted"); // what became of it still shows
  expect(resume("Sort the notes")).toBeTruthy();
  view.unmount();

  const again = createFeedStore();
  render(<Feed store={again} onReply={() => {}} onExample={() => {}} />);
  send(again, ...run("r1", "Tidy the wiki"), { type: "carried_on", id: "r1", by: "r3", expeditionId: "r1" });
  expect(resume("Tidy the wiki")).toBeNull();
});

test("a Resume the outpost refuses says why, and the button can be pressed again", async () => {
  vi.useRealTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "That run has already been picked up." }), { status: 409 })));
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  act(() => {
    for (const b of [
      { type: "expedition_start", id: "u1", task: "Tidy the wiki", source: "user", expeditionId: "u1" },
      { type: "expedition_end", id: "u1", status: "error", text: "It broke.", expeditionId: "u1" },
    ]) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent);
  });
  const button = await screen.findByRole("button", { name: "Resume" });
  const told: unknown[] = [];
  const off = hear((ask) => told.push(ask)); // the line by the message box
  fireEvent.click(button);
  await vi.waitFor(() => expect(told).toEqual([{ do: "tell", text: "That run has already been picked up.", error: true }]));
  await vi.waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Resume" }).disabled).toBe(false));
  off();
});
