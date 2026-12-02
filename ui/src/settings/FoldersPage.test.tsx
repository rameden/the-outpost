// Settings → Folders: linking a folder without a project, and the folders already linked.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { FoldersPage } from "./FoldersPage.tsx";
import { camp, posts, show, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const withLinks = (over: Partial<CampState> = {}) => ({ ...camp(), links: [{ name: "site", path: "/Users/me/site", access: "read", files: 12 }], ...over }) as unknown as CampState;

test("Folders is a section of its own, beside Connectors", () => {
  show("folders", withLinks());
  expect(screen.getByRole("button", { name: /Folders/ }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByText("links/site")).toBeTruthy();
  expect(screen.getByText(/\/Users\/me\/site · 12 files/)).toBeTruthy();
});

test("Connectors no longer lists linked folders", () => {
  show("connectors", withLinks());
  expect(screen.queryByText("links/site")).toBeNull();
});

test("a typed path is linked for editing by default, or read-only if you pick that", async () => {
  const refresh = vi.fn();
  render(<FoldersPage S={withLinks()} refresh={refresh} onAttachLink={() => {}} />);
  const link = screen.getByRole("button", { name: "Link" }) as HTMLButtonElement;
  expect(link.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: " /Users/me/app " } });
  fireEvent.click(link);
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links", body: { path: "/Users/me/app", access: "write" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect((screen.getByLabelText("Folder path") as HTMLInputElement).value).toBe("");

  fireEvent.click(screen.getByLabelText("Read-only"));
  fireEvent.change(screen.getByLabelText("Folder path"), { target: { value: "/Users/me/docs" } });
  fireEvent.keyDown(screen.getByLabelText("Folder path"), { key: "Enter" });
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/links", body: { path: "/Users/me/docs", access: "read" } }));
});

test("from another device a folder can only be linked to read, and the folder dialog is off", () => {
  render(<FoldersPage S={withLinks({ here: false } as Partial<CampState>)} refresh={() => {}} onAttachLink={() => {}} />);
  expect((screen.getByLabelText("Can edit") as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByLabelText("Read-only") as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("button", { name: "Choose folder…" }) as HTMLButtonElement).disabled).toBe(true);
});

test("Attach hands the folder over", () => {
  const onAttachLink = vi.fn();
  render(<FoldersPage S={withLinks()} refresh={() => {}} onAttachLink={onAttachLink} />);
  fireEvent.click(screen.getByRole("button", { name: "Attach" }));
  expect(onAttachLink).toHaveBeenCalledWith(expect.objectContaining({ name: "site" }));
});
