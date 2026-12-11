import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { PictureGrid, picturesIn } from "./PictureGrid.tsx";
import type { FeedNode } from "./reducer.ts";

afterEach(cleanup);
const file = (path: string, id = path, bytes = 2048): FeedNode => ({ kind: "file", id, who: "designer", path, change: "created", bytes });
const quest = (nodes: FeedNode[]): FeedNode => ({ kind: "quest", id: "q1", who: "designer", emoji: "🎨", status: "done", nodes });
const out = (name: string) => `camp/agents/designer/outputs/${name}`;

test("the pictures a quest made are gathered once each, newest card kept; the lead's own and other files are left out", () => {
  const nodes: FeedNode[] = [
    file(out("lead.png")), // the lead's own: already a card in the answer
    quest([file(out("01-parade.png"), "a"), file(out("notes.md")), file(out("02-walk.png")), file(out("01-parade.png"), "b", 4096)]),
  ];
  const found = picturesIn(nodes);
  expect(found.map((f) => f.path)).toEqual([out("01-parade.png"), out("02-walk.png")]);
  expect(found[0]).toMatchObject({ id: "b", bytes: 4096 });
});

test("the grid shows each picture as a tile that opens it, and drops one that can't be fetched", () => {
  render(<PictureGrid nodes={[quest([file(out("01-parade.png")), file(out("02-walk.png"))])]} />);
  expect(screen.getByRole("region", { name: "The 2 pictures this run made" })).toBeTruthy();
  const img = screen.getByRole("img", { name: "01-parade.png" });
  expect(screen.getByRole("button", { name: "Open 02-walk.png, made by designer" })).toBeTruthy();
  fireEvent.error(img);
  expect(screen.queryByRole("img", { name: "01-parade.png" })).toBeNull();
  expect(screen.getByRole("region", { name: "The picture this run made" })).toBeTruthy();
});

test("nothing is shown when no quest made a picture", () => {
  const { container } = render(<PictureGrid nodes={[file(out("lead.png")), quest([file(out("notes.md"))])]} />);
  expect(container.innerHTML).toBe("");
});
