// The feed on screen: two expeditions side by side, each with its own Stop, and an approval.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { forgetScribeDrafts } from "../stores/scribedrafts.store.ts";
import type { CampEvent } from "../types/camp.ts";
import { Feed } from "./Feed.tsx";
import { createFeedStore } from "./store.ts";

const posts: { path: string; body: unknown }[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(path === "/api/repo/commit/draft" ? { message: "Research memory" } : { ok: true }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); forgetScribeDrafts(); });

let seq = 0;
function send(store: ReturnType<typeof createFeedStore>, ...bodies: object[]) {
  act(() => {
    for (const b of bodies) store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as CampEvent);
    vi.advanceTimersByTime(20); // the store tells React once per frame
  });
}
const qm = { who: "Quartermaster", emoji: "🧭", depth: 0 };
const card = (task: string) => screen.getByRole("heading", { name: task }).closest("article")!;

function twoExpeditions(stopInBox?: string) {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} stopInBox={stopInBox} />);
  send(store,
    { type: "expedition_start", id: "exp-a", task: "Research memory", source: "user" },
    { type: "expedition_start", id: "exp-b", task: "Write the changelog", source: "user" },
    { type: "text_delta", ...qm, delta: "Working on A", expeditionId: "exp-a" },
    { type: "text", ...qm, text: "Plan for **B**", expeditionId: "exp-b" },
  );
  return store;
}

test("two running expeditions show as two cards, each with its own words", () => {
  twoExpeditions();
  expect(within(card("Research memory")).getByText("Working on A")).toBeTruthy();
  expect(within(card("Write the changelog")).getByText("B").tagName).toBe("STRONG"); // the finished reply is formatted
  expect(within(card("Research memory")).queryByText(/Plan for/)).toBeNull();
});

test("a Stop that fails puts Stop back and says what's known; only the camp saying nothing is running takes it away", async () => {
  const { hear } = await import("../services/bus.service.ts");
  const told: string[] = [];
  const off = hear((ask) => { if (ask.do === "tell") told.push(ask.text); });
  twoExpeditions();
  // No answer at all: it may or may not have stopped, so its Stop is still there to press, and that's what's said.
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  await act(async () => { fireEvent.click(within(card("Write the changelog")).getByRole("button", { name: "Stop" })); });
  expect(within(card("Write the changelog")).getByRole("button", { name: "Stop" })).toHaveProperty("disabled", false);
  expect(told).toEqual(["No answer came back to Stop (Failed to fetch), so it may or may not have stopped. If it's still working in a moment, stop it again."]);
  // A fault at the camp: it answered, and it didn't stop it.
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "It broke." }), { status: 500 })));
  await act(async () => { fireEvent.click(within(card("Write the changelog")).getByRole("button", { name: "Stop" })); });
  expect(within(card("Write the changelog")).getByRole("button", { name: "Stop" })).toHaveProperty("disabled", false);
  expect(told.at(-1)).toBe("That didn't stop it: It broke.");
  // 409: it had finished already, so there's nothing to stop and nothing to say.
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Nothing is running" }), { status: 409 })));
  await act(async () => { fireEvent.click(within(card("Write the changelog")).getByRole("button", { name: "Stop" })); });
  expect(within(card("Write the changelog")).queryByRole("button", { name: /Stop/ })).toBeNull();
  expect(told).toHaveLength(2);
  expect(within(card("Research memory")).getByRole("button", { name: "Stop" })).toBeTruthy();
  off();
});

test("Stop posts that expedition's id, and only that card stops", async () => {
  const store = twoExpeditions();
  await act(async () => { fireEvent.click(within(card("Write the changelog")).getByRole("button", { name: "Stop" })); });
  expect(posts).toEqual([{ path: "/api/stop", body: { id: "exp-b" } }]);
  expect(within(card("Write the changelog")).getByRole("button", { name: "Stopping…" })).toHaveProperty("disabled", true);
  expect(within(card("Research memory")).getByRole("button", { name: "Stop" })).toHaveProperty("disabled", false);

  send(store, { type: "expedition_end", id: "exp-b", status: "stopped", text: "Stopped by you." });
  expect(within(card("Write the changelog")).queryByRole("button", { name: /Stop/ })).toBeNull();
  expect(within(card("Write the changelog")).getByText("stopped")).toBeTruthy();
  expect(within(card("Research memory")).getByRole("button", { name: "Stop" })).toBeTruthy(); // A is still running
});

test("the run whose Stop is the message box's button doesn't show its own; the one beside it still does", () => {
  twoExpeditions("exp-b");
  expect(within(card("Write the changelog")).queryByRole("button", { name: "Stop" })).toBeNull();
  expect(within(card("Research memory")).getByRole("button", { name: "Stop" })).toBeTruthy();
});

test("a plan card offers Approve (now or later) and changes, but no Stop of its own", () => {
  const store = twoExpeditions("exp-a");
  send(store, { type: "ask", id: "ask-p", kind: "plan", title: "📜 Plan", body: "1. Scout reads the code", expeditionId: "exp-a" });
  const a = within(card("Research memory"));
  expect(a.getByRole("button", { name: "Approve and start" })).toBeTruthy();
  expect(a.getByRole("button", { name: "Approve, start later" })).toBeTruthy();
  expect(a.getByRole("button", { name: "Request changes" })).toBeTruthy();
  expect(a.queryByRole("button", { name: "Stop" })).toBeNull();
});

test("a plan approved to start later waits on its card until you start it, once", async () => {
  const store = twoExpeditions("exp-a");
  send(store, { type: "ask", id: "ask-p", kind: "plan", title: "📜 Plan", body: "1. Scout reads the code\n2. Scribe writes it up", expeditionId: "exp-a" });
  const a = within(card("Research memory"));
  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Approve, start later" })); });
  expect(posts).toEqual([{ path: "/api/answer", body: { id: "ask-p", answer: "later" } }]);

  send(store, { type: "answered", id: "ask-p", answer: "later" });
  expect(a.getByText("⏸ Plan approved, to start later")).toBeTruthy();
  expect(a.getByText(/Scribe writes it up/)).toBeTruthy(); // the plan stays readable while it waits
  expect(a.queryByRole("button", { name: "Approve and start" })).toBeNull();
  send(store, { type: "expedition_end", id: "exp-a", status: "done", text: "The plan is ready." });

  posts.length = 0;
  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Start plan" })); });
  expect(posts).toEqual([{ path: "/api/send", body: { start: "ask-p" } }]);
  send(store, { type: "plan_started", ask: "ask-p", run: "exp-c" });
  expect(a.getByText("▶ Plan approved, and started")).toBeTruthy();
  expect(a.queryByRole("button", { name: /Start plan|Starting/ })).toBeNull();
});

test("a plan in a conversation that already has one waiting asks whether it updates that one or is new", async () => {
  const store = twoExpeditions("exp-a");
  send(store, { type: "ask", id: "ask-new", kind: "plan", title: "📜 Plan", body: "1. Scout reads the code", expeditionId: "exp-a", waiting: [{ ask: "ask-old", held: "2026-11-16T19:56:00Z" }] });
  const a = within(card("Research memory"));
  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Approve, start later" })); });
  expect(posts).toEqual([]); // it asks first
  expect(a.getByText(/already has a plan waiting to start/)).toBeTruthy();
  fireEvent.click(a.getByRole("button", { name: "Back" }));
  expect(a.getByRole("button", { name: "Approve, start later" })).toBeTruthy();

  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Approve, start later" })); });
  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Update the waiting plan" })); });
  expect(posts).toEqual([{ path: "/api/answer", body: { id: "ask-new", answer: "later+replace" } }]);
  send(store, { type: "answered", id: "ask-new", answer: "later+replace" });
  expect(a.getByText("⏸ Plan approved, to start later, in place of the one that was waiting")).toBeTruthy();
  expect(a.getByRole("button", { name: "Start plan" })).toBeTruthy(); // the new one waits on its card

  posts.length = 0;
  send(store, { type: "ask", id: "ask-3", kind: "plan", title: "📜 Plan", body: "1. Scribe writes", expeditionId: "exp-b", waiting: [{ ask: "ask-new", held: "2026-11-16T19:56:00Z" }] });
  const b = within(card("Write the changelog"));
  await act(async () => { fireEvent.click(b.getByRole("button", { name: "Approve and start" })); });
  await act(async () => { fireEvent.click(b.getByRole("button", { name: "Keep both" })); });
  expect(posts).toEqual([{ path: "/api/answer", body: { id: "ask-3", answer: "" } }]);
});

test("a held plan that's set aside stops offering Start plan", () => {
  const store = twoExpeditions("exp-a");
  send(store, { type: "ask", id: "ask-p", kind: "plan", title: "📜 Plan", body: "1. Scout reads the code", expeditionId: "exp-a" },
    { type: "answered", id: "ask-p", answer: "later" }, { type: "expedition_end", id: "exp-a", status: "done", text: "Ready." });
  const a = within(card("Research memory"));
  expect(a.getByRole("button", { name: "Start plan" })).toBeTruthy();
  send(store, { type: "plan_aside", ask: "ask-p", by: "ask-new" });
  expect(a.getByText("↺ Set aside: a newer plan took its place")).toBeTruthy();
  expect(a.queryByRole("button", { name: "Start plan" })).toBeNull();
});

test("an approval card answers with its id and closes when the camp confirms", async () => {
  const store = twoExpeditions();
  send(store, { type: "ask", id: "ask-1", kind: "shell", title: "🖥️ Run a shell command", body: "npm test", expeditionId: "exp-a" });
  const a = within(card("Research memory"));
  expect(a.getByText("npm test")).toBeTruthy();
  expect(a.getByRole("button", { name: "Always allow this exact command" })).toBeTruthy();
  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Run command" })); });
  expect(posts).toEqual([{ path: "/api/answer", body: { id: "ask-1", answer: "y" } }]);

  send(store, { type: "answered", id: "ask-1", answer: "y" });
  expect(a.queryByRole("button", { name: "Run command" })).toBeNull();
  // Answered, it's behind-the-scenes work: a row of the log that says how many were approved,
  // closed until you open it.
  expect(a.getByText("1 approved")).toBeTruthy();
  const row = a.getByRole("button", { name: /1 approved/ });
  expect(row.getAttribute("aria-expanded")).toBe("false");
  expect(a.queryByText("✓ Command allowed")).toBeNull();
  fireEvent.click(row);
  expect(a.getByText("✓ Command allowed")).toBeTruthy();
});

test("a command's card offers a pattern you can change before it's kept, or the exact command", async () => {
  const store = twoExpeditions();
  send(store, { type: "ask", id: "ask-2", kind: "shell", title: "🖥️ Run a shell command", body: "cd /repo && TZ=UTC pnpm exec jest a.test.ts 2>&1 | tail -30", like: "pnpm exec jest *", expeditionId: "exp-a" });
  const a = within(card("Research memory"));
  expect(a.getByRole("button", { name: "Always allow this exact command" })).toBeTruthy();
  // The pattern is shown first: opening it sends nothing.
  fireEvent.click(a.getByRole("button", { name: "Always allow commands like this" }));
  const box = a.getByLabelText("Pattern to always allow") as HTMLInputElement;
  expect(box.value).toBe("pnpm exec jest *");
  expect(posts).toEqual([]);
  // Back out, and nothing was kept; the exact command is still on offer.
  fireEvent.click(a.getByRole("button", { name: "Back" }));
  expect(a.getByRole("button", { name: "Always allow this exact command" })).toBeTruthy();
  expect(posts).toEqual([]);
  // Narrowed by hand, it's the pattern as you left it that's sent.
  fireEvent.click(a.getByRole("button", { name: "Always allow commands like this" }));
  fireEvent.change(a.getByLabelText("Pattern to always allow"), { target: { value: "  pnpm exec jest   src/* " } });
  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Run, and always allow these" })); });
  expect(posts).toEqual([{ path: "/api/answer", body: { id: "ask-2", answer: "like:pnpm exec jest src/*" } }]);

  send(store, { type: "answered", id: "ask-2", answer: "like:pnpm exec jest src/*" });
  fireEvent.click(a.getByRole("button", { name: /1 approved/ }));
  expect(a.getByText("✓ Allowed, and won't ask again for commands like pnpm exec jest src/*")).toBeTruthy();
});

test("a command with no safe pattern to offer (or an emptied one) only offers the exact command", async () => {
  const store = twoExpeditions();
  send(store, { type: "ask", id: "ask-3", kind: "shell", title: "🖥️ Run a shell command", body: "git push origin main", expeditionId: "exp-a" });
  const a = within(card("Research memory"));
  expect(a.queryByRole("button", { name: "Always allow commands like this" })).toBeNull();
  expect(a.getByRole("button", { name: "Always allow this exact command" })).toBeTruthy();
});

test("condensed (the default) folds a stretch of tool calls into one row that opens to every call", () => {
  const calls = (store: ReturnType<typeof createFeedStore>) => send(store,
    { type: "expedition_start", id: "exp-c", task: "Dig in", source: "user" },
    { type: "tool", ...qm, tool: "read_file", input: '{"path":"a.ts"}', expeditionId: "exp-c" },
    { type: "tool", ...qm, tool: "read_file", input: '{"path":"b.ts"}', expeditionId: "exp-c" },
    { type: "tool", ...qm, tool: "grep", input: '{"pattern":"x"}', expeditionId: "exp-c" },
    { type: "tool", ...qm, tool: "bash", input: '{"command":"ls"}', expeditionId: "exp-c" },
  );
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  calls(store);
  // The newest thing in a run that's going is closed all the same, and so it stays once the run moves on to its reply.
  const head = screen.getByRole("button", { name: /Read 2 files, 1 search, ran 1 command/ });
  expect(head.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText('{"path":"a.ts"}')).toBeNull();
  expect(screen.getByText(/\{"command":"ls"\}/).closest(".lg-doing")).toBeTruthy(); // closed, it still says the call it's on now
  send(store, { type: "text", ...qm, text: "Found it", expeditionId: "exp-c" });
  expect(head.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByText(/\{"command":"ls"\}/).closest(".lg-fold.shut")).toBeTruthy(); // folding away (log/Fold.tsx)
  act(() => { vi.advanceTimersByTime(300); });
  expect(screen.queryByText(/\{"command":"ls"\}/)).toBeNull();
  expect(screen.queryByText('{"path":"a.ts"}')).toBeNull();
  fireEvent.click(head);
  expect(screen.getByText('{"path":"a.ts"}')).toBeTruthy();
});

test("what you said to a run shows in it, and Resume and a worktree's Commit each post to the right place", async () => {
  const store = twoExpeditions();
  const a = within(card("Research memory"));
  // You talk to a working run from the message box, not from a box of its own.
  expect(a.queryByRole("textbox")).toBeNull();
  send(store, { type: "steer", id: "exp-a", text: "Focus on 2026 papers", expeditionId: "exp-a" });
  expect(a.getByText("Focus on 2026 papers")).toBeTruthy();

  const ws = { link: "site", path: "/repos/site-wt", branch: "camp/memory", created: true, changed: 2, commits: 0 };
  send(store, { type: "expedition_end", id: "exp-a", status: "out_of_turns", text: "partial", workspaces: [ws] });
  expect(a.getByText("camp/memory")).toBeTruthy();
  expect(a.getByText("2 uncommitted files")).toBeTruthy();

  posts.length = 0;
  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Resume" })); });
  expect(posts).toEqual([{ path: "/api/send", body: { resume: "exp-a" } }]);

  posts.length = 0;
  // Commit asks for the message in the page's own dialog, starting from the conversation (the server's
  // draftCommit), with the Scribe sent in to write it (ScribeDraft.test.tsx).
  await act(async () => { fireEvent.click(a.getByRole("button", { name: "Commit…" })); });
  const dialog = within(screen.getByRole("dialog", { name: "Commit to camp/memory" }));
  expect((dialog.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Research memory");
  expect(posts[0]).toEqual({ path: "/api/repo/commit/draft", body: { link: "site", path: "/repos/site-wt", expedition: "exp-a" } });
  expect(posts[1]).toMatchObject({ path: "/api/send", body: { replyTo: "exp-a", aside: true } });
  posts.length = 0;
  fireEvent.change(dialog.getByLabelText("Message"), { target: { value: "Summarize memory papers" } });
  await act(async () => { fireEvent.click(dialog.getByRole("button", { name: /^Commit\b/ })); });
  expect(a.queryByRole("button", { name: "PR feedback…" })).toBeNull(); // feedback is brought in from the strip at the top, in one place
  expect(posts[0]).toEqual({ path: "/api/repo/commit", body: { link: "site", path: "/repos/site-wt", message: "Summarize memory papers" } });
  expect(within(card("Write the changelog")).queryByRole("button", { name: "Resume" })).toBeNull(); // still running
});

test("each quest's own row says what it's for, so two by the same crew member can be told apart", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const smith = { who: "Artificer", emoji: "🔨", depth: 1 };
  send(store, { type: "expedition_start", id: "exp-p", task: "Share a whole thread", source: "user" },
    { type: "dispatch", ...smith, questId: "q1", expeditionId: "exp-p", brief: "Backend: thread links" },
    { type: "dispatch", ...smith, questId: "q2", expeditionId: "exp-p", brief: "Studio UI: Share in the menu" });
  const blocks = [...document.querySelectorAll(".pc-qrow")];
  expect(blocks.map((b) => b.querySelector(".pc-qrow__what")?.textContent)).toEqual(["Backend: thread links", "Studio UI: Share in the menu"]);
  expect(blocks.every((b) => /^quest-q\d+$/.test(b.id))).toBe(true); // the crew bar's rows lead here
  expect(document.querySelector(".whos-out")).toBeNull();            // nothing floats over the answer
});

test("a file the crew wrote is a row of the run's Result box in place of its tool line, and opens in the viewer", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const scribe = { who: "Scribe", emoji: "✒️", depth: 0 };
  const path = "camp/agents/scribe/outputs/release-notes.md";
  send(store,
    { type: "expedition_start", id: "exp-f", task: "@scribe write the release notes", source: "direct" },
    { type: "tool", ...scribe, tool: "write_file", input: JSON.stringify({ path, content: "# Notes" }), expeditionId: "exp-f" },
    { type: "file", ...scribe, path, change: "created", bytes: 2300, expeditionId: "exp-f" },
  );
  const result = within(screen.getByRole("group", { name: "Result" }));
  fireEvent.click(result.getByRole("button", { name: /Result/ })); // it starts closed
  const art = result.getByRole("button", { name: "Open release-notes.md, created by Scribe" });
  expect(art.textContent).toBe("Read"); // a note opens to be read
  expect(result.getByTitle(path).textContent).toBe(path);
  expect(art.parentElement?.querySelector(".lg-meta")?.textContent).toBe("Created · Markdown · 2 KB");
  expect(screen.queryByText("write_file")).toBeNull(); // the row stands in for the call

  const heard: unknown[] = [];
  const on = (ev: Event) => heard.push((ev as CustomEvent).detail);
  window.addEventListener("camp:ask", on);
  fireEvent.click(art);
  window.removeEventListener("camp:ask", on);
  expect(heard).toEqual([{ do: "open-file", path }]);
});

test("a blank page outside a project offers a plain chat, and says how to bring the crew in", () => {
  const onExample = vi.fn();
  const { rerender } = render(<Feed store={createFeedStore()} onReply={() => {}} onExample={onExample} view={{ kind: "new" }} plain
    waiting="Outside a project this is a plain chat: what you ask goes straight to the model named beside the message box." />);
  expect(screen.getByRole("heading", { name: "Ask anything" })).toBeTruthy();
  expect(screen.getByText(/Outside a project this is a plain chat/)).toBeTruthy();
  const examples = screen.getAllByRole("button").map((b) => b.textContent!);
  expect(examples[0]).toMatch(/^Explain the difference between a rebase and a merge/);
  expect(examples.filter((e) => e.startsWith("@")).length).toBe(2); // the crew is an @ away
  fireEvent.click(screen.getAllByRole("button")[0]);
  expect(onExample).toHaveBeenCalledWith(examples[0]);
  // In a project the page is the Quartermaster's, as before.
  rerender(<Feed store={createFeedStore()} onReply={() => {}} onExample={onExample} view={{ kind: "new" }} />);
  expect(screen.getByRole("heading", { name: "A new conversation" })).toBeTruthy();
  expect(screen.getAllByRole("button")[0].textContent).toMatch(/^Have the Scout look into how other agent harnesses/);
});

// A conversation written on the starship, opened after a switch to the Guild: what the camp wrote
// (a notice, an approval's title) reads in the Guild's words. The page draws the feed again on a
// switch (App keys it by pack), which a fresh render stands in for here.
test("a notice and an approval written under one pack read in the pack that's on now", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  const { setCrewColors } = await import("../utils/format.ts");
  const { setWords } = await import("../utils/words.ts");
  const { wearPack } = await import("../stores/themes.store.ts");
  const crewOf = (id: string) => Object.entries(PACKS.find((p) => p.id === id)!.crew).map(([cid, c]) => ({ id: cid, name: c.name, emoji: c.emoji, role: "" }));
  const store = createFeedStore();
  const draw = (pack: string) => {
    setCrewColors(crewOf(pack), PACKS);
    setWords(pack, PACKS);
    wearPack(pack, PACKS);
    cleanup();
    render(<Feed key={pack} store={store} onReply={() => {}} onExample={() => {}} />);
  };
  try {
    draw("starship");
    send(store,
      { type: "expedition_start", id: "exp-s", task: "Check the release", source: "user" },
      { type: "notice", text: "The {camp} was restarted while this {quest} was running.", expeditionId: "exp-s" },
      { type: "text", who: "Commander", emoji: "🚀", depth: 0, text: "Reading the notes.", expeditionId: "exp-s" },
      { type: "ask", id: "ask-q", kind: "question", title: "❓ The Commander asks: which branch?", body: "main or next?", expeditionId: "exp-s" },
      { type: "answered", id: "ask-q", answer: "n", lapsed: true, expeditionId: "exp-s" },
    );
    // Who spoke is shown by the mark drawn for them under the pack that's on: the Commander's rocket
    // (a drawing turned on its side, so a group), the Quartermaster's compass (a ring first).
    const avatars = () => [...document.querySelectorAll(".pc-msg__avatar")].map((a) => a.textContent + (a.querySelector("svg.avatar-mark")?.firstElementChild?.tagName ?? ""));
    expect(screen.getByText("The ship was restarted while this mission was running.")).toBeTruthy();
    expect(screen.getByText("The Commander asks: which branch?")).toBeTruthy();
    expect(screen.getByText("Not answered (the ship was restarted)")).toBeTruthy();
    expect(avatars()).toEqual(["g"]);
    draw("guild");
    expect(screen.getByText("The camp was restarted while this quest was running.")).toBeTruthy();
    expect(screen.getByText("The Quartermaster asks: which branch?")).toBeTruthy();
    expect(screen.getByText("Not answered (the camp was restarted)")).toBeTruthy();
    expect(screen.getByText("Quartermaster")).toBeTruthy();
    expect(avatars()).toEqual(["circle"]);
    expect(screen.queryByText(/\bship\b|Commander/)).toBeNull();
    // What you were asked is shown as it was written.
    expect(screen.getByText("main or next?")).toBeTruthy();
  } finally { setWords(undefined); setCrewColors([]); wearPack(undefined); }
});

test("a run cut off by a restart says so in the pack's words, from the token or from an older camp's line with the place written in", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  const { setWords } = await import("../utils/words.ts");
  const store = createFeedStore();
  setWords("starship", PACKS);
  try {
    send(store,
      { type: "expedition_start", id: "exp-a", task: "Check the release", source: "user" },
      { type: "expedition_end", id: "exp-a", status: "interrupted", text: "The {camp} was restarted while this was running." },
      { type: "expedition_start", id: "exp-b", task: "Tidy the README", source: "user" },
      { type: "expedition_end", id: "exp-b", status: "interrupted", text: "The camp was restarted while this was running." },
    );
    render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
    expect(screen.getAllByText("The ship was restarted while this was running.")).toHaveLength(2);
    expect(screen.queryByText(/The camp was restarted/)).toBeNull();
  } finally { setWords(undefined); }
});

// jsdom lays nothing out: the feed is given a height, a content height and a scroll position by hand.
function scrollable(el: HTMLElement) {
  let top = 0;
  const scrolls: ScrollToOptions[] = [];
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => 2000 });
  Object.defineProperty(el, "clientHeight", { configurable: true, get: () => 500 });
  Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v: number) => { top = Math.min(v, 1500); } });
  el.scrollTo = ((o: ScrollToOptions) => { scrolls.push(o); top = Math.min(o.top ?? 0, 1500); }) as typeof el.scrollTo;
  const scrollTo = (v: number) => act(() => { top = v; el.dispatchEvent(new Event("scroll")); });
  return { scrolls, scrollTo, top: () => top };
}

test("scrolled up, Jump to latest appears, says when something new came in, and takes you back to following the end", () => {
  const store = createFeedStore();
  const { container } = render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, { type: "expedition_start", id: "j1", task: "Write the notes", source: "user" }, { type: "text", ...qm, text: "First part.", expeditionId: "j1" });
  const feed = container.querySelector<HTMLElement>(".feed")!;
  const box = scrollable(feed);
  box.scrollTo(1500);
  expect(screen.queryByRole("button", { name: /Jump to latest|New messages/ })).toBeNull(); // at the end: nothing to jump to

  box.scrollTo(400); // up, to read
  expect(screen.getByRole("button", { name: "Jump to latest" })).toBeTruthy();
  send(store, { type: "text", ...qm, text: "Second part.", expeditionId: "j1" });
  expect(box.top()).toBe(400); // it doesn't pull you down while you read
  // It says who said what since: a review by its findings and must-fixes.
  const jump = screen.getByRole("button", { name: "Quartermaster: new message" });
  expect(jump.classList.contains("pc-topchip--news")).toBe(true);
  expect(jump.querySelector(".pc-dot--live")).toBeTruthy();
  send(store, { type: "text", who: "Warden", emoji: "🛡️", depth: 0, expeditionId: "j1",
    text: "Review.\n\n```findings\n" + JSON.stringify([{ severity: "blocker", file: "a.ts", title: "Breaks" }, { severity: "should", file: "b.ts", title: "Leaks" }]) + "\n```" });
  expect(jump.textContent).toBe("Quartermaster: new message·Warden: 2 findings1 must fix");

  fireEvent.click(jump);
  expect(box.scrolls).toEqual([{ top: 2000, behavior: "auto" }]); // no motion preference to read here: straight there
  expect(box.top()).toBe(1500);
  expect(screen.queryByRole("button", { name: /Jump to latest|New messages/ })).toBeNull();
  feed.scrollTop = 1000; // the layout moves it, not you
  send(store, { type: "text", ...qm, text: "Third part.", expeditionId: "j1" });
  expect(box.top()).toBe(1500); // following the end again
});

test("scrolled up in a conversation, a reply streaming in another one doesn't say New messages, and only its own does", () => {
  const store = createFeedStore();
  send(store,
    { type: "expedition_start", id: "m1", task: "Mine", source: "user", thread: "c1" },
    { type: "text", ...qm, text: "First part.", expeditionId: "m1" },
    { type: "expedition_start", id: "o1", task: "Theirs", source: "user", thread: "c2" });
  const { container } = render(<Feed store={store} onReply={() => {}} onExample={() => {}} view={{ kind: "conversation", id: "c1" }} />);
  const box = scrollable(container.querySelector<HTMLElement>(".feed")!);
  box.scrollTo(1500);
  box.scrollTo(400); // up, to read
  expect(screen.getByRole("button", { name: "Jump to latest" })).toBeTruthy();
  for (const word of ["Somewhere ", "else ", "entirely."]) send(store, { type: "text_delta", ...qm, delta: word, expeditionId: "o1" });
  expect(screen.getByRole("button", { name: "Jump to latest" })).toBeTruthy(); // nothing new here
  send(store, { type: "text_delta", ...qm, delta: "Here", expeditionId: "m1" });
  expect(screen.getByRole("button", { name: /New messages|new message/ })).toBeTruthy();
});

test("Jump to latest eases down, unless you've asked for less motion", () => {
  for (const reduce of [false, true]) {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("reduce"), addEventListener() {}, removeEventListener() {} }));
    const store = createFeedStore();
    const { container, unmount } = render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
    send(store, { type: "expedition_start", id: `m${reduce}`, task: "Long one", source: "user" });
    const box = scrollable(container.querySelector<HTMLElement>(".feed")!);
    box.scrollTo(1500);
    box.scrollTo(200);
    fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
    expect(box.scrolls[0].behavior).toBe(reduce ? "auto" : "smooth");
    unmount();
  }
});

test("on a narrow screen, where the page scrolls instead of the thread, Jump to latest reads and moves the page", () => {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width"), addEventListener() {}, removeEventListener() {} }));
  let y = 0;
  const moves: ScrollToOptions[] = [];
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => y });
  window.scrollBy = ((o: ScrollToOptions) => { moves.push(o); y += o.top ?? 0; }) as typeof window.scrollBy;
  const store = createFeedStore();
  const { container } = render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, { type: "expedition_start", id: "p1", task: "On the phone", source: "user" });
  const feed = container.querySelector<HTMLElement>(".feed")!;
  feed.getBoundingClientRect = () => ({ bottom: 2000 - y } as DOMRect); // the thread ends 2000px down the page
  const pageTo = (v: number) => act(() => { y = v; window.dispatchEvent(new Event("scroll")); });
  pageTo(2000 - window.innerHeight);
  expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  pageTo(300);
  fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
  expect(moves).toEqual([{ top: 1700 - window.innerHeight, behavior: "smooth" }]);
  expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
});

test("a quest's worktree chip names the branch, or the repository when it works in several", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const smith = { who: "Artificer", emoji: "🔨", depth: 1 };
  const tree = (questId: string, link: string) => ({ type: "quest_tree", ...smith, questId, expeditionId: "exp-w", link, branch: `outpost/quest-${questId}`, state: "working" });
  send(store, { type: "expedition_start", id: "exp-w", task: "Fix the input", source: "user" },
    { type: "dispatch", ...smith, questId: "q1", expeditionId: "exp-w", brief: "One repo" },
    { type: "dispatch", ...smith, questId: "q2", expeditionId: "exp-w", brief: "Three repos" },
    tree("q1", "web"), tree("q2", "web"), tree("q2", "api"), tree("q2", "docs"));
  const chips = [...document.querySelectorAll(".pc-qrow")].map((q) => [...q.querySelectorAll(".pc-qrow__what .pc-tag code")].map((c) => c.textContent));
  expect(chips).toEqual([["outpost/quest-q1"], ["links/web", "links/api", "links/docs"]]);
});

// A card that came down without your answer (A7) is drawn again in the pack that's on, as one that
// lapsed in a restart always was.
test("a card withdrawn by Stop reads in the pack that's on now, and not as a no", async () => {
  const { PACKS } = await import("../../../src/shared/packs.ts");
  const { setWords } = await import("../utils/words.ts");
  const store = createFeedStore();
  try {
    setWords("starship", PACKS);
    render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
    send(store,
      { type: "expedition_start", id: "exp-w", task: "Tidy up", source: "user" },
      { type: "ask", id: "ask-w", kind: "plan", title: "📋 Plan", body: "1. Tidy the build folder", expeditionId: "exp-w" },
      { type: "answered", id: "ask-w", answer: "n", why: "stopped", expeditionId: "exp-w" },
    );
    expect(screen.getByText("Not answered (the voyage was stopped)")).toBeTruthy();
    cleanup();
    setWords(undefined);
    render(<Feed key="guild" store={store} onReply={() => {}} onExample={() => {}} />);
    expect(screen.getByText("Not answered (the expedition was stopped)")).toBeTruthy();
    expect(screen.queryByText(/Plan stopped|Declined/)).toBeNull();
  } finally { setWords(undefined); }
});
