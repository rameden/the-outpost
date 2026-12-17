import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { hear, type Ask } from "../services/bus.service.ts";
import { FIRST_PICTURES, PictureGrid } from "./PictureGrid.tsx";
import { ResultBox } from "./log/ResultBox.tsx";
import type { FileNode } from "./reducer.ts";

afterEach(cleanup);
const file = (path: string, bytes = 2048): FileNode => ({ kind: "file", id: path, who: "designer", path, change: "created", bytes });
const out = (name: string) => `camp/agents/designer/outputs/${name}`;
// Every picture on the page (a tile's picture is named by its tile, so it's found as an element).
const pictures = () => document.querySelectorAll("img");

test("the grid shows each picture as a tile that opens it, and drops one that can't be fetched", () => {
  const asks: Ask[] = [];
  const stop = hear((a) => asks.push(a));
  render(<PictureGrid files={[file(out("01-parade.png")), file(out("02-walk.png"))]} />);
  expect(screen.getByRole("list", { name: "2 pictures" })).toBeTruthy();
  // (the tile is named for its picture; the picture inside it is the tile's own, with no name of its own)
  const tile = screen.getByRole("button", { name: "Open 01-parade.png, made by designer" });
  expect(tile.title).toBe(`Open ${out("01-parade.png")}`);
  expect(screen.getByText("01-parade.png")).toBeTruthy();
  const img = tile.querySelector("img") as HTMLImageElement;
  expect(decodeURIComponent(img.src)).toContain("agents/designer/outputs/01-parade.png");
  fireEvent.click(screen.getByRole("button", { name: "Open 02-walk.png, made by designer" }));
  expect(asks).toEqual([{ do: "open-file", path: out("02-walk.png") }]);
  stop();
  fireEvent.error(img);
  expect(screen.queryByRole("button", { name: /^Open 01-parade\.png/ })).toBeNull();
  expect(screen.queryByText("01-parade.png")).toBeNull();
  expect(screen.getByRole("list", { name: "Picture" })).toBeTruthy();
});

test("a run's Result box shows its pictures once, as one grid, and its other files as rows", () => {
  render(<ResultBox files={[file(out("01-parade.png")), file(out("notes.md")), file(out("02-walk.png"))]} />);
  fireEvent.click(screen.getByRole("button", { name: /Result/ }));
  const grid = screen.getByRole("list", { name: "2 pictures" });
  expect(grid.querySelectorAll("img")).toHaveLength(2);
  expect(pictures()).toHaveLength(2); // no card repeats a picture
  expect(screen.getByText("3 files")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Open notes.md, created by designer" })).toBeTruthy();
});

test("a run's Result box starts closed, saying how many files it holds, and its head opens and closes it", () => {
  render(<ResultBox files={[file(out("01-parade.png")), file(out("notes.md"))]} />);
  const head = screen.getByRole("button", { name: /Result/ });
  expect(head.getAttribute("aria-expanded")).toBe("false");
  expect([...head.querySelectorAll(".pc-disc__sum, .pc-meta")].map((x) => x.textContent)).toEqual(["Result", "2 files"]);
  expect(pictures()).toHaveLength(0);
  expect(screen.queryByRole("button", { name: /^Open notes\.md/ })).toBeNull();
  fireEvent.click(head);
  expect(head.getAttribute("aria-expanded")).toBe("true");
  expect(pictures()).toHaveLength(1);
  fireEvent.click(head);
  expect(pictures()).toHaveLength(0);
});

test("past the first few, a +N more tile shows the rest", () => {
  const many = Array.from({ length: FIRST_PICTURES + 3 }, (_, i) => file(out(`shot-${i}.png`)));
  render(<PictureGrid files={many} />);
  expect(pictures()).toHaveLength(FIRST_PICTURES);
  fireEvent.click(screen.getByRole("button", { name: "+3 more" }));
  expect(pictures()).toHaveLength(FIRST_PICTURES + 3);
  expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
});

test("one past the first few shows it instead of a +1 more tile", () => {
  render(<PictureGrid files={Array.from({ length: FIRST_PICTURES + 1 }, (_, i) => file(out(`shot-${i}.png`)))} />);
  expect(pictures()).toHaveLength(FIRST_PICTURES + 1);
  expect(screen.queryByRole("button", { name: /more$/ })).toBeNull();
});
