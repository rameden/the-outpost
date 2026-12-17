// An agent's page, its chat box: one message at a time, like the main message box.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { AgentDrawer } from "./AgentDrawer.tsx";

const sends: any[] = [];
let landing: ((r: Response) => void)[] = []; // each /api/send waits here until the test lets it land
const SCOUT = { id: "scout", name: "Scout", emoji: "🔭", role: "Finds things out", model: "claude-sonnet-5", effort: "medium", xp: 10, overridden: false,
  stats: { runs: 0, successRate: null, cost: 0 }, sessions: [], runs: [] };
beforeEach(() => {
  sends.length = 0; landing = [];
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    if (url === "/api/send") {
      sends.push(JSON.parse(String(init?.body)));
      return new Promise<Response>((answer) => landing.push(answer));
    }
    return Promise.resolve(new Response(JSON.stringify(SCOUT)));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("a second Enter while a message is still on its way doesn't send it twice", async () => {
  render(<AgentDrawer agentId="scout" tab="chat" setTab={() => {}} S={null} store={createFeedStore()} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);
  const box = await screen.findByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  await screen.findByText("No conversations yet");
  const button = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
  fireEvent.change(box, { target: { value: "What's new?" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(sends.length).toBe(1));
  expect(button.disabled).toBe(true);
  expect(button.getAttribute("aria-busy")).toBe("true");
  fireEvent.keyDown(box, { key: "Enter" });
  fireEvent.click(button);
  expect(sends).toEqual([{ text: "@scout What's new?", chat: true }]);
  await act(async () => { landing[0](new Response(JSON.stringify({ ok: true, id: "r1", position: 0, attached: 0, thread: "t1" }))); });
  await waitFor(() => expect(button.getAttribute("aria-busy")).toBeNull());
  expect(box.value).toBe("");
  expect(button.disabled).toBe(true); // nothing to send until something's typed
  expect(screen.getByText("What's new?").className).toBe("pc-bubble pc-bubble--you"); // said once
  // The next one goes as usual. Shift-Enter is a new line, not a send.
  fireEvent.change(box, { target: { value: "And then?" } });
  expect(button.disabled).toBe(false);
  fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
  expect(sends.length).toBe(1);
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(sends.length).toBe(2));
});

test("the page is a dialog named after them, with their model as a button; Escape goes to their model picker before it closes the page", async () => {
  const onClose = vi.fn(), onOpenPicker = vi.fn();
  const S = { characters: [SCOUT] } as any;
  render(<AgentDrawer agentId="scout" tab="chat" setTab={() => {}} S={S} store={createFeedStore()} pickerOpen={false} onOpenPicker={onOpenPicker} onClose={onClose} />);
  const page = await screen.findByRole("dialog", { name: "Scout" });
  const model = await screen.findByRole("button", { name: "sonnet-5 · medium" });
  expect(model.className).toContain("pc-drawer__model"); // the class the picker leaves alone when it looks for a click outside itself (ModelPicker.tsx)
  fireEvent.click(model);
  expect(onOpenPicker).toHaveBeenCalledWith(SCOUT, model);
  // The picker is drawn by the page, outside the drawer: while it's open, Escape is its to answer.
  const picker = document.body.appendChild(Object.assign(document.createElement("div"), { className: "model-picker" }));
  fireEvent.keyDown(page, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  picker.remove();
  fireEvent.keyDown(page, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("the memory tab links to that member's memory on the Memory page, and closes the drawer", async () => {
  const asked: unknown[] = [];
  const hear = (ev: Event) => asked.push((ev as CustomEvent).detail);
  window.addEventListener("camp:ask", hear);
  const onClose = vi.fn();
  render(<AgentDrawer agentId="scout" tab="memory" setTab={() => {}} S={null} store={createFeedStore()} pickerOpen={false} onOpenPicker={() => {}} onClose={onClose} />);
  fireEvent.click(await screen.findByRole("button", { name: "Open in Memory" }));
  expect(asked).toEqual([{ do: "command", name: "memory", arg: "scout" }]);
  expect(onClose).toHaveBeenCalled();
  window.removeEventListener("camp:ask", hear);
});

// The tabs besides Chat, as the catalog's card draws them.
describe("runs, memory and outputs", () => {
  const USAGE = { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 };
  const FULL = { ...SCOUT, memory: "- Likes sources inline.", stats: { runs: 2, successRate: 50, cost: 0.4 },
    runs: [
      { time: "2026-11-10T09:00:00.000Z", kind: "quest", status: "done", task: "Find the docs.", result: "Found them.", cost: 0.3, seconds: 70, turns: 4, usage: USAGE, model: "claude-sonnet-5", effort: "medium", session: "r1.json" },
      { time: "2026-11-09T09:00:00.000Z", kind: "job", job: "digest", status: "max_turns", task: "Read the feeds.", result: "Stopped.", cost: 0.1, seconds: 20, turns: 2, usage: USAGE, model: "claude-sonnet-5" },
    ],
    outputs: [{ path: "camp/agents/scout/outputs/notes.txt", size: 2048, modified: "2026-11-10T09:00:00.000Z" }, { path: "camp/agents/scout/outputs/pack.zip", size: 4096, modified: "2026-11-10T09:00:00.000Z" }] };
  const saved: any[] = [];
  beforeEach(() => {
    saved.length = 0;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      const json = (body: object) => Promise.resolve(new Response(JSON.stringify(body)));
      if (url === "/api/agent/memory") { saved.push(JSON.parse(String(init?.body))); return json({ ok: true }); }
      if (url.startsWith("/api/agent/session")) return json({ messages: [{ role: "user", content: "Find the docs." }, { role: "assistant", content: [{ type: "tool_use", name: "web_search", input: { q: "docs" } }, { type: "text", text: "Found them." }] }] });
      if (url.startsWith("/api/agent/output")) return json(url.includes("pack.zip") ? { binary: true, size: 4096 } : { text: "line one" });
      return json(FULL);
    }));
  });
  const open = (tab: "runs" | "memory" | "outputs") =>
    render(<AgentDrawer agentId="scout" tab={tab} setTab={() => {}} S={null} store={createFeedStore()} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);

  test("each run is a card: how it ended as a pill, what was asked and what came back, and its steps on request", async () => {
    const { container } = open("runs");
    await screen.findByText("Find the docs.");
    const [first, older] = [...container.querySelectorAll<HTMLElement>(".agent-runs > .agent-run")];
    expect([first.querySelector(".pc-pill")!.className, first.querySelector(".pc-pill")!.textContent]).toEqual(["pc-pill pc-pill--done", "done"]);
    expect([older.querySelector(".pc-pill")!.className, older.querySelector(".pc-pill")!.textContent]).toEqual(["pc-pill pc-pill--bad", "max turns"]);
    expect(older.querySelector(".agent-run__top")!.textContent).toContain("Job: digest");
    // A run whose steps were kept shows them, one row each; an older one says they weren't.
    expect(older.textContent).toContain("Steps weren't recorded for this older run.");
    expect(older.querySelector("button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show steps" }));
    await screen.findByRole("button", { name: "Hide steps" });
    expect([...first.querySelectorAll(".agent-step > b")].map((b) => b.textContent)).toEqual(["Asked", "Used web_search", "Said"]);
    fireEvent.click(screen.getByRole("button", { name: "Hide steps" }));
    expect(first.querySelector(".agent-steps")).toBeNull();
    // The tab says how many.
    expect(screen.getByRole("tab", { name: /^Runs/ }).textContent).toBe("Runs 2");
  });

  test("their memory: Save is off until something changes, and off again once it's saved", async () => {
    open("memory");
    const box = await screen.findByRole("textbox", { name: "Scout's memory" }) as HTMLTextAreaElement;
    const save = screen.getByRole("button", { name: "Save memory" }) as HTMLButtonElement;
    expect([box.value, save.disabled]).toEqual(["- Likes sources inline.", true]);
    fireEvent.change(box, { target: { value: "- Likes sources inline.\n- Prefers primary sources." } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await screen.findByText("Saved.");
    expect(saved).toEqual([{ id: "scout", text: "- Likes sources inline.\n- Prefers primary sources." }]);
    expect(save.disabled).toBe(true);
  });

  test("a file they made opens in place, with Files to go back; a binary one says where to find it", async () => {
    open("outputs");
    fireEvent.click(await screen.findByRole("button", { name: /notes\.txt/ }));
    expect((await screen.findByText("line one")).tagName).toBe("PRE");
    expect(screen.getByText("camp/agents/scout/outputs/notes.txt").tagName).toBe("CODE");
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    fireEvent.click(await screen.findByRole("button", { name: /pack\.zip/ }));
    expect(await screen.findByText("Binary file (4 KB), open it from camp/agents/scout/outputs/pack.zip.")).toBeTruthy();
  });
});

// A table in a reply: drawn as a table while it's still coming in, and a row cut short isn't a line of pipes.
test("a reply with a table is drawn as a table while it comes in and after, with a cut-off row marked, never raw pipes", async () => {
  const table = "| # | Step | Status |\n|---|---|---|\n| 1 | Line up the trackers | RIGHT |\n| 4 | Trackin…";
  const scout = { ...SCOUT, sessions: [{ file: "s1.json", time: "2026-01-01T09:00:00.000Z", source: "direct", task: "Where are we?", result: table, status: "done" }] };
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify(scout)))));
  const store = createFeedStore();
  const { container } = render(<AgentDrawer agentId="scout" tab="chat" setTab={() => {}} S={null} store={store} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);
  await screen.findByText("Where are we?");
  const saved = container.querySelector(".pc-bubble--agent .md")!;
  expect(saved.querySelector(".md-table table")).toBeTruthy();
  expect(saved.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(saved.querySelector("tbody tr:last-child")!.classList.contains("md-row-cut")).toBe(true);
  expect(saved.textContent).not.toContain("|");

  // Now a reply streaming in: half a table so far.
  let seq = 0;
  const send = (body: object) => act(() => { store.apply({ ...body, seq: ++seq, time: new Date().toISOString() } as never); });
  send({ type: "text_delta", who: "Scout", emoji: "🔭", depth: 0, delta: "| Who | What |\n|---|---|\n| Scout | Readi" });
  const live = await waitFor(() => { const el = container.querySelector(".md.live"); expect(el).toBeTruthy(); return el!; });
  expect(live.querySelector("table")).toBeTruthy();
  expect(live.querySelector("tbody tr")!.classList.contains("md-row-cut")).toBe(true);
  expect(live.textContent).not.toContain("|");
  send({ type: "text_delta", who: "Scout", emoji: "🔭", depth: 0, delta: "ng the code |" });
  await waitFor(() => expect(container.querySelector(".md.live tbody tr")!.classList.contains("md-row-cut")).toBe(false)); // put on the page with the next frame
  send({ type: "text", who: "Scout", emoji: "🔭", depth: 0, text: "| Who | What |\n|---|---|\n| Scout | Reading the code |" });
  await waitFor(() => expect(container.querySelector(".md.live")).toBeNull());
  expect([...container.querySelectorAll(".pc-bubble--agent .md tbody td")].map((td) => td.textContent)).toContain("Reading the code");
});

// Opening a member's page while they're already working shows the run so far, then follows it.
test("opening the page partway through a run shows what they've done so far, and keeps following it", async () => {
  const store = createFeedStore();
  const ev = (e: object, seq: number) => store.apply({ time: "2026-01-01T09:00:00.000Z", seq, expeditionId: "x1", ...e } as any);
  ev({ type: "dispatch", who: "Scout", emoji: "🔭", questId: "q1", brief: "Look around" }, 1);
  ev({ type: "tool", who: "Scout", questId: "q1", tool: "web_search", input: "outposts" }, 2);
  ev({ type: "text_delta", who: "Scout", questId: "q1", delta: "Found three " }, 3);
  render(<AgentDrawer agentId="scout" tab="chat" setTab={() => {}} S={null} store={store} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);
  await screen.findByText("web_search");
  expect(screen.getByText(/Found three/)).toBeTruthy();
  act(() => { ev({ type: "text_delta", who: "Scout", questId: "q1", delta: "camps." }, 4); });
  await screen.findByText(/Found three camps\./);
  // Once they're back the store forgets the run (it's in the saved conversation now).
  act(() => { ev({ type: "return", who: "Scout", emoji: "🔭", status: "done", questId: "q1" }, 5); });
  expect(store.runSoFar("Scout")).toEqual([]);
});

test("two quests by the same member at once both show, and one coming back leaves the other", async () => {
  const store = createFeedStore();
  let seq = 0;
  const ev = (e: object) => store.apply({ time: "2026-01-01T09:00:00.000Z", seq: ++seq, expeditionId: "x1", ...e } as any);
  ev({ type: "dispatch", who: "Scout", emoji: "🔭", questId: "q1" });
  ev({ type: "dispatch", who: "Scout", emoji: "🔭", questId: "q2" });
  ev({ type: "text", who: "Scout", questId: "q1", text: "First quest's word." });
  ev({ type: "text", who: "Scout", questId: "q2", text: "Second quest's word." });
  ev({ type: "return", who: "Scout", emoji: "🔭", status: "done", questId: "q1" });
  render(<AgentDrawer agentId="scout" tab="chat" setTab={() => {}} S={null} store={store} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);
  await screen.findByText("Second quest's word.");
  expect(screen.queryByText("First quest's word.")).toBeNull();
});

test("a run you started by messaging them shows your message first", async () => {
  const store = createFeedStore();
  let seq = 0;
  const ev = (e: object) => store.apply({ time: "2026-01-01T09:00:00.000Z", seq: ++seq, ...e } as any);
  ev({ type: "expedition_start", id: "x2", task: "@scout What's new on the trail?", source: "direct" });
  ev({ type: "dispatch", who: "Scout", emoji: "🔭", questId: "q1", expeditionId: "x2" });
  ev({ type: "text_delta", who: "Scout", questId: "q1", expeditionId: "x2", delta: "Two new camps." });
  render(<AgentDrawer agentId="scout" tab="chat" setTab={() => {}} S={null} store={store} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);
  const mine = await screen.findByText("What's new on the trail?");
  expect(mine.className).toBe("pc-bubble pc-bubble--you");
  expect(screen.queryByText(/sent them on/)).toBeNull(); // not dressed up as a brief from the lead
  expect(screen.getByText(/Two new camps\./)).toBeTruthy();
  // Its expedition ending forgets the run.
  ev({ type: "expedition_end", id: "x2", expeditionId: "x2", status: "done", text: "" });
  expect(store.runSoFar("Scout")).toEqual([]);
});

// A reply that breaks off and is asked again: in the drawer as in the feed, the broken words go and
// the retry starts its own message; nothing stays marked as streaming once the run has moved on.
describe("a reply cut off and asked again", () => {
  const scout = { who: "Scout", emoji: "🔭", depth: 1, questId: "q1", expeditionId: "x1" };
  const cutOff = { type: "notice", ...scout, text: "⏳ The reply was cut off (Network error). Asking again in 2s (1 of 3).", retry: true };
  const route = { type: "route", ...scout, model: "gpt-5", choice: "auto", trigger: "provider_unavailable", reason: "cut off", switched: true };
  const setUp = (before: object[] = []) => {
    const store = createFeedStore();
    let seq = 0;
    const ev = (e: object) => store.apply({ time: "2026-01-01T09:00:00.000Z", seq: ++seq, ...e } as never);
    ev({ type: "dispatch", ...scout });
    for (const e of before) ev(e);
    const view = render(<AgentDrawer agentId="scout" tab="chat" setTab={() => {}} S={null} store={store} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);
    return { ev: (e: object) => act(() => { ev(e); }), ...view };
  };
  const bubbles = (c: HTMLElement) => [...c.querySelectorAll(".pc-bubble--agent")].map((b) => b.textContent);

  for (const [name, breaks] of [["a retry notice", cutOff], ["Auto switching model", route]] as const) {
    test(`after ${name}, the retry's words start a new message and the broken ones go`, async () => {
      const { ev, container } = setUp();
      await screen.findByText(/sent them on/);
      ev({ type: "text_delta", ...scout, delta: "Reading the policy fi" });
      await screen.findByText(/Reading the policy fi/);
      ev(breaks);
      ev({ type: "text_delta", ...scout, delta: "Freezes start on Monday." });
      await waitFor(() => expect(bubbles(container)).toEqual(["Freezes start on Monday."]));
      ev({ type: "text", ...scout, text: "Freezes start on Monday." });
      await waitFor(() => expect(container.querySelector(".md.live")).toBeNull());
      expect(bubbles(container)).toEqual(["Freezes start on Monday."]);
    });

    test(`after ${name}, a retry that only calls tools leaves nothing streaming`, async () => {
      const { ev, container } = setUp();
      await screen.findByText(/sent them on/);
      ev({ type: "text_delta", ...scout, delta: "Reading the policy fi" });
      await screen.findByText(/Reading the policy fi/);
      ev(breaks);
      ev({ type: "tool", ...scout, tool: "read_file", input: "policy.md" });
      await screen.findByText("read_file");
      expect(bubbles(container)).toEqual([]);
      expect(container.querySelector(".md.live")).toBeNull();
    });

    test(`opened after ${name}, the page shows only the retry's words`, async () => {
      const { container } = setUp([{ type: "text_delta", ...scout, delta: "Reading the policy fi" }, breaks, { type: "text_delta", ...scout, delta: "Freezes start" }]);
      await screen.findByText(/Freezes start/);
      expect(bubbles(container)).toEqual(["Freezes start"]);
    });
  }
});
