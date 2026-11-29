import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { FileCard, pictureUrl } from "./FileCard.tsx";

afterEach(cleanup);
const file = (path: string) => ({ kind: "file" as const, id: "f1", who: "Artificer", path, change: "created" as const, bytes: 2048 });

test("a picture the crew made is shown in its card; one that can't be fetched falls back to the plain card", () => {
  render(<FileCard file={file("camp/agents/artificer/outputs/shots/home.png")} />);
  const img = screen.getByRole("img", { name: "home.png" }) as HTMLImageElement;
  expect(img.src).toContain("/api/tree/raw?");
  expect(decodeURIComponent(img.src)).toContain("agents/artificer/outputs/shots/home.png");
  expect(screen.getByRole("button", { name: "Open home.png, created by Artificer" })).toBeTruthy();
  fireEvent.error(img);
  expect(screen.queryByRole("img", { name: "home.png" })).toBeNull();
  expect(screen.getByText("Open")).toBeTruthy();
});

test("only pictures the page can fetch get one: outputs and linked folders", () => {
  expect(pictureUrl("links/web/tests/baseline.png")).toContain("link=web");
  expect(pictureUrl("camp/agents/scribe/outputs/brief.md")).toBeNull();
  expect(pictureUrl("/tmp/shot.png")).toBeNull();
  render(<FileCard file={file("camp/agents/scribe/outputs/brief.md")} />);
  expect(screen.queryByRole("img")).toBeNull();
});
