// Switching your checkout's branch while the crew is working in it: you're asked first, with what
// the server says about it, and it's switched only on your yes.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RepoInfo } from "../types/camp.ts";
import { ApiError } from "../services/api.service.ts";
import { BranchPicker } from "./BranchPicker.tsx";
import { ConfirmHost } from "./Confirm.tsx";

const posts: { path: string; body: any }[] = [];
let answer: () => Response;
beforeEach(() => {
  posts.length = 0; answer = () => new Response(JSON.stringify({ branch: "release" }), { status: 200, headers: { "content-type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { posts.push({ path: String(path), body: init?.body ? JSON.parse(String(init.body)) : undefined }); return answer(); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const repo = { link: "web", branch: "main", access: "write", worktrees: [], branches: ["main", "release"] } as unknown as RepoInfo;
const busy = () => new ApiError("Work is going on there. Nothing more is committed there.", 409, {});
function show(first: () => Error) {
  let asked = 0;
  const onBranch = vi.fn(async () => { if (!asked++) throw first(); });
  render(<><BranchPicker r={repo} onBranch={onBranch} onClose={() => {}} /><ConfirmHost /></>);
  fireEvent.click(screen.getByRole("menuitem", { name: "release" }));
  return onBranch;
}

test("a folder being worked in is switched only once you say so", async () => {
  const onBranch = show(busy);
  await screen.findByText("Switch links/web to release?");
  expect(screen.getByText(/Nothing more is committed there/)).toBeTruthy();
  expect(posts).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Switch anyway" }));
  expect((await screen.findByRole("status")).textContent).toBe("Switched to release.");
  expect(posts.map((p) => p.body)).toEqual([{ link: "web", name: "release", create: false, anyway: true }]);
  expect(onBranch).toHaveBeenLastCalledWith("web", "release", false);
});

test("a no leaves the branch as it is, and says nothing went wrong", async () => {
  const onBranch = show(busy);
  await screen.findByText("Switch links/web to release?");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByText("Switch links/web to release?")).toBeNull());
  expect(posts).toEqual([]);
  expect(onBranch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("status")).toBeNull();
});

test("catching up with the remote asks for that folder alone, and says what moved or why nothing did", async () => {
  answer = () => new Response(JSON.stringify({ ok: true, folders: [{ link: "web", ok: true, said: ["Moved main forward 2 commits, to origin/main: links/web has the new files."] }] }), { status: 200, headers: { "content-type": "application/json" } });
  const heard = vi.fn();
  window.addEventListener("camp:repo-changed", heard);
  render(<BranchPicker r={repo} onBranch={vi.fn()} onClose={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Catch up with its remote" }));
  expect((await screen.findByRole("status")).textContent).toMatch(/Moved main forward 2 commits/);
  expect(posts).toEqual([{ path: "/api/repos/catch-up", body: { link: "web" } }]);
  expect(heard).toHaveBeenCalledTimes(1);
  window.removeEventListener("camp:repo-changed", heard);

  // A remote that couldn't be reached is an error, in the folder's own words.
  answer = () => new Response(JSON.stringify({ ok: true, folders: [{ link: "web", ok: false, said: ["Couldn't fetch from origin: no route to host."] }] }), { status: 200, headers: { "content-type": "application/json" } });
  fireEvent.click(screen.getByRole("button", { name: "Catch up with its remote" }));
  await screen.findByText(/Couldn't fetch from origin/);
  expect(screen.queryByRole("status")).toBeNull();
});

test("any other refusal is shown, with no question", async () => {
  show(() => new ApiError("links/web is being changed right now.", 423, {}));
  await screen.findByText(/being changed right now/);
  expect(screen.queryByText("Switch links/web to release?")).toBeNull();
  expect(posts).toEqual([]);
});
