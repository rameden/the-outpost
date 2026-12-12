import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { FIRST_PICTURES, PictureGrid } from "./PictureGrid.tsx";
import { ResultBox } from "./log/ResultBox.tsx";
import type { FileNode } from "./reducer.ts";

afterEach(cleanup);
const file = (path: string, bytes = 2048): FileNode => ({ kind: "file", id: path, who: "designer", path, change: "created", bytes });
const out = (name: string) => `camp/agents/designer/outputs/${name}`;

test("the grid shows each picture as a tile that opens it, and drops one that can't be fetched", () => {
  render(<PictureGrid files={[file(out("01-parade.png")), file(out("02-walk.png"))]} />);
  expect(screen.getByRole("region", { name: "2 pictures" })).toBeTruthy();
  const img = screen.getByRole("img", { name: "01-parade.png" }) as HTMLImageElement;
  expect(decodeURIComponent(img.src)).toContain("agents/designer/outputs/01-parade.png");
  expect(screen.getByRole("button", { name: "Open 02-walk.png, made by designer" })).toBeTruthy();
  fireEvent.error(img);
  expect(screen.queryByRole("img", { name: "01-parade.png" })).toBeNull();
  expect(screen.getByRole("region", { name: "Picture" })).toBeTruthy();
});

test("a run's Result box shows its pictures once, as one grid, and its other files as rows", () => {
  render(<ResultBox files={[file(out("01-parade.png")), file(out("notes.md")), file(out("02-walk.png"))]} />);
  fireEvent.click(screen.getByRole("button", { name: /Result/ }));
  const grid = screen.getByRole("region", { name: "2 pictures" });
  expect(grid.querySelectorAll("img")).toHaveLength(2);
  expect(screen.getAllByRole("img")).toHaveLength(2); // no card repeats a picture
  expect(screen.getByText("3 files")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Open notes.md, created by designer" })).toBeTruthy();
});

test("a run's Result box starts closed, saying how many files it holds, and its head opens and closes it", () => {
  render(<ResultBox files={[file(out("01-parade.png")), file(out("notes.md"))]} />);
  const head = screen.getByRole("button", { name: /Result/ });
  expect(head.getAttribute("aria-expanded")).toBe("false");
  expect(head.textContent).toBe("Result2 files");
  expect(screen.queryAllByRole("img")).toHaveLength(0);
  expect(screen.queryByRole("button", { name: /^Open notes\.md/ })).toBeNull();
  fireEvent.click(head);
  expect(head.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getAllByRole("img")).toHaveLength(1);
  fireEvent.click(head);
  expect(screen.queryAllByRole("img")).toHaveLength(0);
});

test("past the first few, a +N more tile shows the rest", () => {
  const many = Array.from({ length: FIRST_PICTURES + 3 }, (_, i) => file(out(`shot-${i}.png`)));
  render(<PictureGrid files={many} />);
  expect(screen.getAllByRole("img")).toHaveLength(FIRST_PICTURES);
  fireEvent.click(screen.getByRole("button", { name: "+3 more" }));
  expect(screen.getAllByRole("img")).toHaveLength(FIRST_PICTURES + 3);
  expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
});

test("one past the first few shows it instead of a +1 more tile", () => {
  render(<PictureGrid files={Array.from({ length: FIRST_PICTURES + 1 }, (_, i) => file(out(`shot-${i}.png`)))} />);
  expect(screen.getAllByRole("img")).toHaveLength(FIRST_PICTURES + 1);
  expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
});
