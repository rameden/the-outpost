// A quest as one row of the log: its cells, the cells it leaves empty, and when it's open.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clock } from "../../utils/format.ts";
import { Detail } from "../context/Detail.tsx";
import type { FeedDetail } from "../condense.ts";
import type { FeedNode, QuestNode } from "../reducer.ts";
import { LogRow } from "./LogRow.tsx";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-10T21:55:00.000Z")); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const quest = (over: Partial<QuestNode> = {}): QuestNode => ({ kind: "quest", id: "q7", who: "Scout", emoji: "🔭", status: null, nodes: [], brief: "Survey four harnesses", started: "2026-12-10T21:54:00.000Z", ...over });
const cells = (row: HTMLElement) => ["lg-time", "lg-who", "lg-what", "lg-status", "lg-took"].map((c) => row.querySelector(`.${c}`)!.textContent);
const show = (q: QuestNode, detail: FeedDetail = "condensed") => render(<Detail.Provider value={detail}><LogRow quest={q}><p>what it did</p></LogRow></Detail.Provider>);
const row = () => screen.getByRole("button");

test("a quest that's back is a row of its cells: when it left, who, what for, a tick said as \"done\", and how long it took", () => {
  show(quest({ status: "done", ended: "2026-12-10T21:56:10.000Z", step: 2 }));
  expect(cells(row())).toEqual([clock("2026-12-10T21:54:00.000Z"), "Scout", "Survey four harnessesStep 2", "done", "2m 10s"]);
  expect(row().querySelector(".lg-status .sr-only")).toBeTruthy(); // the word is for screen readers: the tick shows it
  expect(row().querySelector(".lg-mark svg")).toBeTruthy();
  expect(row().className).toContain("done");
  expect(row().closest(".lg-step")!.id).toBe("quest-q7"); // where the plan's trail and the roster jump to
});

test("a row with no times leaves those cells empty and keeps every cell, so it still lines up", () => {
  show(quest({ status: "done", started: undefined }));
  expect(cells(row())).toEqual(["", "Scout", "Survey four harnesses", "done", ""]);
  expect(row().querySelectorAll(".lg-time, .lg-who, .lg-what, .lg-status, .lg-took, .lg-mark")).toHaveLength(6);
  cleanup();
  show(quest({ status: "done" })); // it set out, but when it came back wasn't kept
  expect(cells(row())).toEqual([clock("2026-12-10T21:54:00.000Z"), "Scout", "Survey four harnesses", "done", ""]);
});

test("a quest that's out says working and counts up from when it set out, without being read out on every tick", () => {
  show(quest());
  expect(cells(row()).slice(3)).toEqual(["working", "1m 00s"]);
  act(() => { vi.advanceTimersByTime(3000); });
  expect(cells(row())[4]).toBe("1m 03s");
  expect(document.querySelector("[aria-live], [role=status], [role=timer]")).toBeNull();
});

test("a quest that failed or was stopped says so in words, and one waiting on your answer says waiting", () => {
  show(quest({ status: "out_of_turns", ended: "2026-12-10T21:54:30.000Z" }));
  expect(cells(row()).slice(3)).toEqual(["out of turns", "30s"]);
  expect(row().className).toContain("failed");
  cleanup();
  show(quest({ status: "stopped" }));
  expect(cells(row())[3]).toBe("stopped");
  cleanup();
  const ask: FeedNode = { kind: "ask", id: "a1", askId: "x", askKind: "shell", title: "", body: "rm -rf build", who: "Scout", outcome: null };
  show(quest({ nodes: [ask] }));
  expect(cells(row())[3]).toBe("waiting");
  expect(row().getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(row()); // it stays open while it needs you
  expect(screen.getByText("what it did")).toBeTruthy();
});

test("condensed, a quest starts closed, out or back; detailed opens every one; a click is yours to override either", () => {
  show(quest({ status: "done" }));
  expect(row().getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText("what it did")).toBeNull();
  fireEvent.click(row());
  expect(row().getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("what it did")).toBeTruthy();
  cleanup();

  show(quest()); // still out
  expect(row().getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText("what it did")).toBeNull();
  fireEvent.click(row());
  expect(screen.getByText("what it did")).toBeTruthy();
  cleanup();

  show(quest({ status: "done" }), "detailed");
  expect(row().getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("what it did")).toBeTruthy();
});

test("where it works, a helper, and its background processes stay with the row", () => {
  render(<LogRow quest={quest({ status: "done", helper: true })} trees={<span>links/web merged back</span>} procs={<div>npm run dev</div>}><p>what it did</p></LogRow>);
  expect(row().querySelector(".lg-what")!.textContent).toBe("Survey four harnessesHelperlinks/web merged back");
  expect(screen.getByText("npm run dev")).toBeTruthy(); // in sight though the row is closed
  expect(screen.queryByText("what it did")).toBeNull();
});

// What a closed row's quest is doing now (NowLines.tsx).
const tool = (id: string, name: string, input: string, time: string): FeedNode => ({ kind: "tool", id, who: "Scout", tool: name, input, time });
const said = (id: string, text: string): FeedNode => ({ kind: "msg", id, who: "Scout", emoji: "🔭", text, streaming: false });
const doing = () => [...document.querySelectorAll(".lg-doing .lg-act")].map((l) => [...l.children].map((c) => c.textContent));

test("a closed row whose quest is working says under it what it last said, what it's done so far and the call it's on, counting up", () => {
  show(quest({ nodes: [
    tool("t1", "read_file", "src/a.ts", "2026-12-10T21:54:05.000Z"),
    said("m1", "**12 of 42 reviewed**, one problem so far; running the sandbox tests\n\nmore"),
    tool("t2", "bash", "npm test", "2026-12-10T21:54:58.000Z"),
  ] }));
  expect(doing()).toEqual([
    ["said", "12 of 42 reviewed, one problem so far; running the sandbox tests"],
    ["so far", "Read 1 file, ran 1 command", "2 actions"],
    ["run", "npm test", "now"],
  ]);
  act(() => { vi.advanceTimersByTime(70_000); });
  expect(doing().at(-1)).toEqual(["run", "npm test", "1m 12s"]);
});

test("the lines make way when the row is open, and a quest that's back or has done nothing yet has none", () => {
  const nodes = [tool("t1", "bash", "npm test", "2026-12-10T21:54:58.000Z")];
  show(quest({ nodes }));
  expect(doing()).toEqual([["run", "npm test", "now"]]); // one call: nothing to add up yet
  fireEvent.click(row());
  expect(doing()).toEqual([]);
  cleanup();
  show(quest({ nodes, status: "done", ended: "2026-12-10T21:56:10.000Z" }));
  expect(doing()).toEqual([]);
  cleanup();
  show(quest());
  expect(document.querySelector(".lg-doing")).toBeNull();
});

// What a closed row's quest has said (Updates.tsx).
const view = (n: FeedNode) => (n.kind === "msg" ? <p className="update">{n.text}</p> : null);
const showSaid = (q: QuestNode) => render(<Detail.Provider value="condensed"><LogRow quest={q} view={view}><p>what it did</p></LogRow></Detail.Provider>);
const updates = () => [...document.querySelectorAll(".lg-said .update")].map((u) => u.textContent);

test("a closed row keeps the quest's newest update under it, whole, with a line that opens the earlier ones; its calls stay folded", () => {
  showSaid(quest({ nodes: [
    said("m1", "Cloning the branch"),
    tool("t1", "bash", "git clone", "2026-12-10T21:54:05.000Z"),
    said("m2", "Still rebasing"),
    said("m3", "Rebase applied cleanly.\n\nTypecheck and tests passed."),
    tool("t2", "bash", "gh pr view", "2026-12-10T21:54:58.000Z"),
  ] }));
  expect(updates()).toEqual(["Rebase applied cleanly.\n\nTypecheck and tests passed."]);
  expect(doing()).toEqual([["so far", "Ran 2 commands", "2 actions"], ["run", "gh pr view", "now"]]); // said once, above
  expect(screen.queryByText("what it did")).toBeNull();
  fireEvent.click(screen.getByText("2 earlier updates"));
  expect(updates()).toEqual(["Cloning the branch", "Still rebasing", "Rebase applied cleanly.\n\nTypecheck and tests passed."]);
});

test("when the quest ends, what was under its closed row folds away and is gone: the row is one line", () => {
  const nodes = [said("m1", "Pushed; the PR is mergeable."), tool("t1", "bash", "gh pr view", "2026-12-10T21:54:58.000Z")];
  const { rerender } = showSaid(quest({ nodes }));
  expect(updates()).toEqual(["Pushed; the PR is mergeable."]);
  expect(document.querySelector(".lg-fold")!.className).toBe("lg-fold");
  rerender(<Detail.Provider value="condensed"><LogRow quest={quest({ nodes, status: "done", ended: "2026-12-10T21:56:10.000Z" })} view={view}><p>what it did</p></LogRow></Detail.Provider>);
  expect(document.querySelector(".lg-fold")!.className).toBe("lg-fold shut"); // folding, still drawn
  expect(updates()).toEqual(["Pushed; the PR is mergeable."]);
  act(() => { vi.advanceTimersByTime(300); });
  expect(document.querySelector(".lg-fold")).toBeNull();
  expect(document.querySelector(".lg-step")!.children.length).toBe(1);
});

test("a quest that was already back has nothing under its closed row, and an open row says updates only where they were said", () => {
  showSaid(quest({ nodes: [said("m1", "Pushed; the PR is mergeable.")], status: "done", ended: "2026-12-10T21:56:10.000Z" }));
  expect(document.querySelector(".lg-fold")).toBeNull();
  cleanup();
  showSaid(quest({ nodes: [said("m1", "Thinking")] })); // working, nothing called yet
  expect(updates()).toEqual(["Thinking"]);
  expect(document.querySelector(".lg-doing")).toBeNull();
  fireEvent.click(row());
  expect(document.querySelector(".lg-said")).toBeNull(); // open: at once, nothing folds
  expect(screen.getByText("what it did")).toBeTruthy();
});
