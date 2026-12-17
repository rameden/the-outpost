// The log, through the feed itself: how a run reads in it.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampEvent } from "../../types/camp.ts";
import { clock } from "../../utils/format.ts";
import { Feed } from "../Feed.tsx";
import { createFeedStore } from "../store.ts";

const T0 = new Date("2026-12-10T21:53:00.000Z").getTime();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

let seq = 0;
// Each event lands a minute after the last, unless it says when (`at`, in seconds from the start).
function send(store: ReturnType<typeof createFeedStore>, ...bodies: (Record<string, unknown> & { at?: number })[]) {
  act(() => {
    for (const { at, ...b } of bodies) {
      if (at !== undefined) vi.setSystemTime(T0 + at * 1000);
      store.apply({ ...b, seq: ++seq, time: new Date().toISOString() } as unknown as CampEvent);
    }
    vi.advanceTimersByTime(20); // the store tells React once per frame
  });
}
const at = (seconds: number) => clock(new Date(T0 + seconds * 1000).toISOString());
const qm = { who: "Quartermaster", emoji: "🧭", depth: 0 };
const scout = { who: "Scout", emoji: "🔭", depth: 1 };
const scribe = { who: "Scribe", emoji: "✒️", depth: 1 };
const rows = () => [...document.querySelectorAll(".pc-qrow__row")].map((r) => ["pc-qrow__time", "pc-qrow__who", "pc-qrow__what", "pc-qrow__status", "pc-qrow__took"].map((c) => r.querySelector(`.${c}`)!.textContent));
const start = (id: string) => ({ type: "expedition_start", id, task: "Research memory, then write it up", source: "user", at: 0 });
const plan = (id: string) => [
  { type: "ask", id: `pl-${id}`, kind: "plan", title: "🗺️  The Quartermaster's plan:", body: "Research, then writing.\n1. Survey four harnesses\n2. Write the doc\n3. I read it over", expeditionId: id, at: 10 },
];
const approved = (id: string) => [
  { type: "answered", id: `pl-${id}`, answer: "", at: 20 },
  { type: "plan", steps: [{ n: 1, text: "Survey four harnesses" }, { n: 2, text: "Write the doc" }, { n: 3, text: "I read it over" }], expeditionId: id, at: 20 },
];

test("the feed is the log: one row per step, in place of the quest sections", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, start("s1"), { type: "dispatch", ...scout, questId: "q1", expeditionId: "s1", brief: "Survey four harnesses", at: 60 },
    { type: "tool", ...scout, tool: "web_search", input: "agent memory", questId: "q1", expeditionId: "s1", at: 70 });
  const shown = () => [document.querySelectorAll("section.quest").length, document.querySelectorAll(".steps").length, document.querySelectorAll(".pc-qrow__row").length];
  fireEvent.click(screen.getByRole("button", { name: /Scout/ })); // condensed, a step starts closed
  expect(shown()).toEqual([0, 0, 1]);
  expect(rows()).toEqual([[at(60), "Scout", "Survey four harnesses", "working", "10s"]]);
  expect(screen.getByRole("group", { name: "Quest log" })).toBeTruthy();
  expect(document.querySelector(".pc-plan__head .pc-plan__cap")!.textContent).toBe("Quest log"); // a run with no plan: the head is the log's name alone
  expect([...document.querySelectorAll(".lg-act")].map((l) => l.textContent)).toEqual(["webagent memorynow"]);
});

test("no step is open, out or back, until you open it, condensed or detailed; detailed shows every call of one you open", () => {
  const events = [start("c1"),
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "c1", brief: "Survey four harnesses", at: 60 },
    { type: "tool", ...scout, tool: "web_search", input: "agent memory", questId: "q1", expeditionId: "c1", at: 70 },
    { type: "return", ...scout, status: "done", questId: "q1", expeditionId: "c1", at: 190 },
    { type: "dispatch", ...scribe, questId: "q2", expeditionId: "c1", brief: "Write the doc", at: 200 },
    { type: "tool", ...scribe, tool: "read_file", input: "notes/findings.md", questId: "q2", expeditionId: "c1", at: 210 },
  ];
  const open = () => screen.getAllByRole("button", { name: /Scout|Scribe/ }).map((b) => b.getAttribute("aria-expanded"));
  const lines = () => [...document.querySelectorAll(".lg-act")].map((l) => l.textContent);
  const under = () => [...document.querySelectorAll(".lg-doing")].map((l) => l.textContent); // the line under a closed row that's out
  const store = createFeedStore();
  const first = render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, ...events);
  expect(rows()).toEqual([[at(60), "Scout", "Survey four harnesses", "done", "2m 10s"], [at(200), "Scribe", "Write the doc", "working", "10s"]]);
  expect(open()).toEqual(["false", "false"]);
  expect(under()).toEqual(["read notes/findings.mdnow"]); // the step that's out says the call it's on, closed as it is
  expect(document.querySelectorAll(".lg-doing")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: /Scribe/ }));
  expect(open()).toEqual(["false", "true"]);
  expect(lines()).toEqual(["readnotes/findings.mdnow"]);
  expect(document.querySelector(".lg-doing")).toBeNull(); // open, the line is the step's own
  first.unmount();

  const again = createFeedStore();
  render(<Feed store={again} onReply={() => {}} onExample={() => {}} detail="detailed" />);
  send(again, ...events);
  expect(open()).toEqual(["false", "false"]);
  expect(under()).toEqual(["read notes/findings.mdnow"]); // only the line under the step that's out
  expect(lines()).toEqual([]);
  screen.getAllByRole("button", { name: /Scout|Scribe/ }).forEach((b) => fireEvent.click(b));
  expect(open()).toEqual(["true", "true"]);
  expect(lines()).toEqual([`webagent memory${at(70)}`, "readnotes/findings.mdnow"]);
});

test("a plan waiting on you stays a box, its numbered lines as rows and its buttons as they were; approved, it folds into the log's head", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, start("p1"), ...plan("p1"));
  const box = document.querySelector<HTMLElement>(".pc-ask[data-kind=plan]")!;
  expect(box.className).not.toContain("resolved");
  expect(within(box).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["1Survey four harnesses", "2Write the doc", "3I read it over"]);
  expect(within(box).getByText("Research, then writing.")).toBeTruthy();
  expect(within(box).getAllByRole("button").map((b) => b.textContent)).toEqual(["Turn into tickets", "Approve and start", "Approve, start later", "Request changes"]);
  expect(within(box).getByRole("textbox", { name: "Changes to the plan" })).toBeTruthy();
  expect(document.querySelector(".pc-plan__head")).toBeNull(); // no log yet: nothing has started

  send(store, ...approved("p1"),
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "p1", brief: "Survey four harnesses", step: 1, at: 60 },
    { type: "return", ...scout, status: "done", questId: "q1", expeditionId: "p1", at: 190 },
    { type: "dispatch", ...scribe, questId: "q2", expeditionId: "p1", brief: "Write the doc", step: 2, at: 200 });
  const head = screen.getByRole("group", { name: "The plan, step by step" });
  expect(head.className).toBe("pc-plan__head");
  expect([...head.querySelectorAll(".pc-plan__cap, .pc-plan__meta")].map((x) => x.textContent)).toEqual(["Quest log", "1 of 3 done · 1 working · 1 queued"]);
  expect(document.querySelector(".pc-plan-card")).toBeNull(); // no box of its own
  // The steps are the log's rows, numbered as the plan numbers them: the quests sent, and the step nobody has been sent on yet.
  expect(rows()).toEqual([
    ["1", "Scout", "Survey four harnesses", "done", "2m 10s"],
    ["2", "Scribe", "Write the doc", "working", "0s"],
    ["3", "", "I read it over", "queued", ""],
  ]);
  expect(document.querySelector(".pc-qrow__row[data-state=queued]")!.tagName).toBe("DIV"); // nothing to open yet

  // The trail is as it was, and List comes back to the head.
  fireEvent.click(within(head).getByRole("button", { name: "Trail" }));
  expect(within(document.querySelector<HTMLElement>(".pc-plan-card")!).getByRole("group", { name: "The plan as a trail" })).toBeTruthy();
  expect(document.querySelector(".pc-plan__head")).toBeNull();
  expect(rows()).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "List" }));
  expect(document.querySelector(".pc-plan-card")).toBeNull();
  expect(document.querySelector(".pc-plan__head .pc-plan__meta")!.textContent).toBe("1 of 3 done · 1 working · 1 queued");
});

test("a file the crew wrote is a row of the Result box, which opens it; the finished run closes its log with a total", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  const path = "camp/agents/scribe/outputs/agent-memory.md";
  send(store, start("r1"), ...plan("r1"), ...approved("r1"),
    { type: "dispatch", ...scribe, questId: "q1", expeditionId: "r1", brief: "Write the doc", step: 2, at: 60 },
    { type: "tool", ...scribe, tool: "write_file", input: path, questId: "q1", expeditionId: "r1", at: 70 },
    { type: "file", ...scribe, path, change: "created", bytes: 2048, questId: "q1", expeditionId: "r1", at: 71 },
    { type: "file", ...scribe, path, change: "updated", bytes: 4096, questId: "q1", expeditionId: "r1", at: 80 },
    { type: "return", ...scribe, status: "done", questId: "q1", expeditionId: "r1", at: 118 },
    { type: "text", ...qm, text: "The doc is written.", expeditionId: "r1", at: 119 },
    { type: "expedition_end", id: "r1", status: "done", text: "done", at: 360 });

  const result = screen.getByRole("group", { name: "Result" });
  const head = within(result).getByRole("button", { name: /Result/ });
  expect([...head.querySelectorAll(".pc-disc__sum, .pc-meta")].map((x) => x.textContent)).toEqual(["Result", "1 file"]);
  expect(head.getAttribute("aria-expanded")).toBe("false"); // it starts closed, and draws no rows while it is
  expect(result.querySelector(".lg-file")).toBeNull();
  fireEvent.click(head);
  expect(head.getAttribute("aria-expanded")).toBe("true");
  const row = result.querySelector<HTMLElement>(".lg-file")!;
  expect([...row.querySelectorAll(".lg-file-path, .lg-meta")].map((x) => x.textContent)).toEqual([path, "Created · Markdown · 4 KB"]);
  expect(document.querySelector(".artifact")).toBeNull(); // not the feed's card as well
  // In the step that wrote it, the file is the line of the call that wrote it, and opens from there too.
  fireEvent.click(document.querySelector("button.pc-qrow__row")!);
  expect([...document.querySelectorAll(".pc-qrow__body .lg-act")].map((l) => l.textContent)).toEqual([`create${path}`, `update${path}`]);
  const heard: unknown[] = [];
  const on = (ev: Event) => heard.push((ev as CustomEvent).detail);
  window.addEventListener("camp:ask", on);
  fireEvent.click(within(row).getByRole("button", { name: "Open agent-memory.md, created by Scribe" }));
  window.removeEventListener("camp:ask", on);
  expect(heard).toEqual([{ do: "open-file", path }]);

  // The run is over: steps nobody was sent on are the lead's own, done with it; the last row is the total.
  expect(rows()).toEqual([
    ["1", "", "Survey four harnesses", "done", ""],
    ["2", "Scribe", "Write the doc", "done", "58s"],
    ["3", "", "I read it over", "done", ""],
    ["total", "", "1 quest · 1 file written", "", "6m 00s"],
  ]);
  expect(screen.getByText("The doc is written.")).toBeTruthy(); // the answer is the feed's own message
});

test("the lead's own calls are a row that opens to them, and whatever else a run holds is still there", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, start("o1"),
    { type: "tool", ...qm, tool: "read_file", input: "docs/git.md", expeditionId: "o1", at: 5 },
    { type: "tool", ...qm, tool: "bash", input: "git status", expeditionId: "o1", at: 8 },
    { type: "text", ...qm, text: "Sending the Scout.", expeditionId: "o1", at: 10 },
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "o1", brief: "Check the remote", at: 20 },
    { type: "text", ...scout, text: "The remote is ahead by two.", questId: "q1", expeditionId: "o1", at: 30 },
    { type: "ask", id: "sh-1", kind: "shell", title: "💻 The Scout wants to run:", body: "git fetch", ...scout, questId: "q1", expeditionId: "o1", at: 40 });
  expect(rows()).toEqual([
    [at(5), "Quartermaster", "Read 1 file, ran 1 command", "", ""],
    [at(20), "Scout", "Check the remote", "waiting", "20s"],
  ]);
  // Two blocks of the log, with a message between them; only the first carries the head.
  expect(document.querySelectorAll(".pc-plan")).toHaveLength(2);
  expect(document.querySelectorAll(".pc-plan__head")).toHaveLength(1);
  expect(screen.getByText("Sending the Scout.")).toBeTruthy();
  // The quest that needs you is open: its message and the approval, with its buttons, are the feed's own.
  expect(screen.getByText("The remote is ahead by two.")).toBeTruthy();
  expect(within(document.querySelector<HTMLElement>(".pc-qrow__body .pc-ask")!).getByRole("button", { name: "Decline" })).toBeTruthy();
  // The lead's row is closed, condensed, now that something came after it; it opens to its lines.
  const own = screen.getByRole("button", { name: /Read 1 file, ran 1 command/ });
  expect(own.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(own);
  expect([...own.parentElement!.querySelectorAll(".lg-act")].map((l) => l.textContent)).toEqual([`readdocs/git.md${at(5)}`, "rungit status"]); // the same minute: said once
});

test("the lead's row shows when it began from picking the model, before its first call comes in", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, start("o1"),
    { type: "route", ...qm, model: "claude-opus-5-5", choice: "auto", trigger: "start", reason: "a plan", switched: false, expeditionId: "o1", at: 3 });
  expect(rows()).toEqual([[at(3), "Quartermaster", "Picked a model", "working", ""]]);
  send(store, { type: "tool", ...qm, tool: "read_file", input: "docs/git.md", expeditionId: "o1", at: 5 });
  expect(rows()[0][0]).toBe(at(3));
});

test("a step that's on a page in the browser keeps the feed's browsing row under its lines", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, start("b1"), { type: "dispatch", ...scout, questId: "q1", expeditionId: "b1", brief: "Survey four harnesses", at: 60 },
    { type: "tool", ...scout, tool: "browser_open", input: "opencode.ai/docs", tab: "T1", questId: "q1", expeditionId: "b1", at: 70 });
  fireEvent.click(screen.getByRole("button", { name: /Scout/ }));
  const body = document.querySelector<HTMLElement>(".pc-qrow--open .pc-qrow__body")!;
  expect([...body.children].map((c) => c.className)).toEqual(["pc-qrow__item"]); // the stretch of calls and the browsing row are one item of the open row
  expect([...body.firstElementChild!.children].map((c) => c.className)).toEqual(["lg-acts", "browsing"]);
  expect(within(body).getByRole("button", { name: "Open the browser" })).toBeTruthy();
  expect(within(body).getByRole("button", { name: "Take over" })).toBeTruthy();
});

test("a plan of one step: the line saying what started is above the log, and the lead's steps either side of it are one row", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, start("o1"), { type: "tool", ...qm, tool: "submit_plan", input: "", expeditionId: "o1", at: 5 },
    { type: "notice", ...qm, opens: true, text: "🗺️ One step, so started without asking: Scout surveys four harnesses", expeditionId: "o1", at: 6 },
    { type: "tool", ...qm, tool: "edit_file", input: "notes.md", expeditionId: "o1", at: 7 },
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "o1", brief: "Survey four harnesses", at: 10 });
  const said = document.querySelector(".pc-notice")!;
  const log = screen.getByRole("group", { name: "Quest log" });
  expect(said.textContent).toContain("One step, so started without asking");
  expect(said.compareDocumentPosition(log) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.querySelectorAll(".pc-plan")).toHaveLength(1);
  expect(rows().map((r) => [r[1], r[2]])).toEqual([["Quartermaster", "1 edit, 1 other step"], ["Scout", "Survey four harnesses"]]);
});

test("a step's background processes are counted in its row, going and over, and shown when it's open", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, start("p1"),
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "p1", brief: "Check the build", at: 60 },
    { type: "process", id: "p5", state: "started", command: "npm run dev", who: "scout", questId: "q1", expeditionId: "p1", port: 3101 },
    { type: "process", id: "p6", state: "started", command: "npm run typecheck", who: "scout", questId: "q1", expeditionId: "p1" },
    { type: "process", id: "p6", state: "exited", command: "npm run typecheck", who: "scout", questId: "q1", expeditionId: "p1", end: "exited with code 0" });
  const row = screen.getByRole("button", { name: /Check the build/ });
  expect(within(row).getByText("1 process running")).toBeTruthy();
  expect(within(row).getByText("1 ended process")).toBeTruthy();
  expect(screen.queryByText("npm run dev")).toBeNull();
  expect(screen.queryByText("npm run typecheck")).toBeNull();
  fireEvent.click(row);
  expect(screen.getByText("npm run dev")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Stop p5" })).toBeTruthy();
  expect(screen.getByText("exited with code 0")).toBeTruthy();
});

test("under a plan the log reads as the plan: steps in the plan's order and words, the brief inside the row, and the lead's calls and notes as one row", () => {
  const store = createFeedStore();
  render(<Feed store={store} onReply={() => {}} onExample={() => {}} />);
  send(store, start("o1"),
    { type: "plan", steps: [{ n: 1, text: "Shared types" }, { n: 2, text: "Token storage" }, { n: 3, text: "Review", after: [1, 2] }], expeditionId: "o1", at: 10 },
    { type: "tool", ...qm, tool: "edit_file", input: "notes/plan.md", expeditionId: "o1", at: 20 },
    { type: "notice", text: "Step 2 is ready, and starts by itself once step 1 is back.", expeditionId: "o1", at: 21 },
    { type: "dispatch", ...scribe, questId: "q2", expeditionId: "o1", brief: "Part A of the plan. Read first: camp/uploads/plan.md", step: 2, at: 30 },
    { type: "tool", ...qm, tool: "edit_file", input: "notes/plan.md", expeditionId: "o1", at: 40 },
    { type: "notice", text: "Step 3 is ready, and starts by itself once steps 1 and 2 are back.", expeditionId: "o1", at: 41 },
    { type: "dispatch", ...scout, questId: "q1", expeditionId: "o1", brief: "Follow skills/shared/ts/SKILL.md", step: 1, at: 50 });
  expect(rows()).toEqual([
    ["", "Quartermaster", "Step 3 is ready, and starts by itself once steps 1 and 2 are back.2 edits2 notes", "", ""],
    ["1", "Scout", "Shared types", "working", "0s"],
    ["2", "Scribe", "Token storage", "working", "20s"],
    ["3", "", "Review", "after steps 1, 2", ""],
  ]);
  expect(document.querySelectorAll(".pc-notice")).toHaveLength(0); // the notes are in the lead's row, not between the steps
  expect(screen.queryByText(/Part A of the plan/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Token storage/ }));
  expect(document.querySelector(".pc-qrow__brief")!.textContent).toBe(`${at(30)} · Part A of the plan. Read first: camp/uploads/plan.md`);
  fireEvent.click(screen.getByRole("button", { name: /Quartermaster/ }));
  expect([...document.querySelectorAll(".pc-notice")].map((n) => n.textContent)).toEqual(["Step 2 is ready, and starts by itself once step 1 is back.", "Step 3 is ready, and starts by itself once steps 1 and 2 are back."]);
});
