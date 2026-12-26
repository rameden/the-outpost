// The approval card: what the page adds to the catalog's AskCard, and what a written plan reads as.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AskCard } from "./AskCard.tsx";
import type { AskNode } from "./reducer.ts";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const plan = (body: string, over: Partial<AskNode> = {}): AskNode => ({ kind: "ask", id: "n1", askId: "ask_1", askKind: "plan", who: "Quartermaster", outcome: null, title: "🗺️ The plan:", body, ...over });

test("a written plan reads as numbered rows, with what's under a step kept with it; a plan with no numbers is left as written", () => {
  const { container, unmount } = render(<AskCard ask={plan("Research, then writing.\n\n1. Scout: survey four harnesses\n   Brings back sources\n2) Scribe: write the doc\n\nAbout six minutes.")} />);
  const rows = screen.getAllByRole("listitem");
  expect(rows.map((li) => li.textContent)).toEqual(["1Scout: survey four harnessesBrings back sources", "2Scribe: write the doc"]);
  // What came before the first row and after the last stay as text, around the rows.
  const card = container.firstElementChild as HTMLElement;
  expect(within(card).getByText("Research, then writing.").compareDocumentPosition(rows[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(rows[1].compareDocumentPosition(within(card).getByText("About six minutes.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  unmount();

  render(<AskCard ask={plan("1. Backend\n2. Studio UI\n3. I read the diffs")} />);
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["1Backend", "2Studio UI", "3I read the diffs"]);
  cleanup();

  render(<AskCard ask={plan("I'll look into it and report back.")} />);
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(screen.getByText("I'll look into it and report back.")).toBeTruthy();
});

test("a plan's card says what each of the Artificer's steps usually takes, under that step, and that there's no total", () => {
  const time = (n: number, mid: number, more: object = {}) => ({ n, seconds: { mid, low: mid / 2, high: mid * 2 }, quests: 12, from: "project" as const, ...more });
  const BODY = "1. Scout: survey four harnesses\n2. Artificer: build the adapter\n   With tests\n3. Scribe: write the doc\n4. Artificer: fix what the review finds";
  render(<AskCard ask={plan(BODY, { estimates: [time(2, 252), time(4, 60, { from: "all" })] })} />);
  const rows = screen.getAllByRole("listitem");
  expect(rows.map((li) => li.textContent)).toEqual([
    "1Scout: survey four harnesses",
    "2Artificer: build the adapterWith testsUsual time: about 4.2 min (usually 2.1 min to 8.4 min)",
    "3Scribe: write the doc",
    "4Artificer: fix what the review findsUsual time: about 60 s (usually 30 s to 2.0 min)",
  ]);
  // Whose it is and what it's from are on the line itself, for whoever hovers it.
  expect(within(rows[1]).getByText(/Usual time/).getAttribute("title")).toBe("What one of the Artificer's quests usually takes in this project, going by their last 12: the middle, and the range half of them fell in.");
  expect(within(rows[3]).getByText(/Usual time/).getAttribute("title")).not.toContain("in this project");
  // The card's own note says the times are per quest, and don't add up to one for the plan.
  expect(document.querySelector(".pc-ask__note")!.textContent).toBe("Nothing starts until you approve. Each time is what one of the Artificer's quests usually takes, from the quest log. There's no total for the plan.");
  expect(screen.getByRole("button", { name: "Approve and start" })).toBeTruthy();
  cleanup();

  // No estimates, or ones that don't read as numbers (a feed is replayed from a file): the card is as it always was.
  render(<AskCard ask={plan(BODY)} />);
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)[1]).toBe("2Artificer: build the adapterWith tests");
  expect(document.querySelector(".pc-ask__note")!.textContent).toBe("Nothing starts until you approve.");
  cleanup();
  render(<AskCard ask={plan(BODY, { estimates: [{ n: 2, seconds: { mid: NaN, low: 1, high: 2 }, quests: 3, from: "all" }, { n: 9, seconds: { mid: 60, low: 30, high: 90 }, quests: 9, from: "all" }] })} />);
  expect(screen.getAllByRole("listitem").map((li) => li.textContent).join("")).not.toContain("Usual time"); // one unreadable, one for a step the plan doesn't have
});

test("an answered command folds to one line that opens to the whole card, and keeps its id", () => {
  render(<AskCard ask={{ ...plan("\nnpm test -- --watch=false\necho done"), askKind: "shell", title: "💻 The Scout wants to run:", outcome: "✓ Command allowed" }} />);
  const card = document.getElementById("ask-ask_1")!;
  const line = within(card).getByRole("button", { expanded: false });
  expect(line.textContent).toContain("✓ Command allowed");
  expect(line.textContent).toContain("npm test -- --watch=false"); // the command's first line that says anything
  expect(line.textContent).not.toContain("echo done");
  expect(within(card).queryByRole("button", { name: "Run command" })).toBeNull(); // a record: nothing left to answer
});

// jsdom lays nothing out: what the command's box holds, and how much of it shows.
const sized = (whole: number, showing: number) => {
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(whole);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(showing);
};
const command = (over: Partial<AskNode> = {}) => ({ ...plan("set -e\nnpm test\necho done\n"), askKind: "shell" as const, title: "💻 The Artificer wants to run:", ...over });

test("a long command shows its start, with a button that shows the rest and puts it away again", () => {
  sized(900, 300);
  const { container } = render(<AskCard ask={command()} />);
  const body = container.querySelector(".pc-ask__body--cmd")!;
  expect(body.textContent).toBe("set -e\nnpm test\necho done\n"); // all of it is there, clipped
  expect(body.classList.contains("pc-ask__body--clip")).toBe(true);
  const more = screen.getByRole("button", { name: "Show the whole command (3 lines)" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(more);
  expect(body.classList.contains("pc-ask__body--clip")).toBe(false);
  const less = screen.getByRole("button", { name: "Show less" });
  expect(less.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(less);
  expect(body.classList.contains("pc-ask__body--clip")).toBe(true);
  expect(screen.getByRole("button", { name: "Run command" })).toBeTruthy(); // none of that answered it
});

test("a command that fits has no button, and a connector's long call is named for what it is", () => {
  sized(120, 120);
  render(<AskCard ask={command()} />);
  expect(screen.queryByRole("button", { name: /Show the whole/ })).toBeNull();
  cleanup();
  sized(900, 300);
  render(<AskCard ask={command({ askKind: "tool", body: "one very long line" })} />);
  expect(screen.getByRole("button", { name: "Show the whole call" })).toBeTruthy();
});
