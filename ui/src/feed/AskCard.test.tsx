// The approval card: what the page adds to the catalog's AskCard, and what a written plan reads as.
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { AskCard } from "./AskCard.tsx";
import type { AskNode } from "./reducer.ts";

afterEach(cleanup);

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

test("an answered command folds to one line that opens to the whole card, and keeps its id", () => {
  render(<AskCard ask={{ ...plan("\nnpm test -- --watch=false\necho done"), askKind: "shell", title: "💻 The Scout wants to run:", outcome: "✓ Command allowed" }} />);
  const card = document.getElementById("ask-ask_1")!;
  const line = within(card).getByRole("button", { expanded: false });
  expect(line.textContent).toContain("✓ Command allowed");
  expect(line.textContent).toContain("npm test -- --watch=false"); // the command's first line that says anything
  expect(line.textContent).not.toContain("echo done");
  expect(within(card).queryByRole("button", { name: "Run command" })).toBeNull(); // a record: nothing left to answer
});
