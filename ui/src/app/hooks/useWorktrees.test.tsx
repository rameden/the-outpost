// A conversation's worktrees and where each stands: which come from its workspaces, which pull
// requests count as merged, the step shown on a row in Files, and the looking-again counter.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { camp, conv } from "../app.fixtures.ts";
import { useWorktrees } from "./useWorktrees.tsx";

afterEach(cleanup);

const two = conv({ workspaces: { api: { path: "/wt/api", branch: "a" }, web: { path: "/wt/web", branch: "b" } }, title: "T", jira: "J-1" });
const prs = [
  { path: "/wt/api", state: "MERGED", number: 1 },
  { path: "/wt/web", state: "OPEN", number: 2 },
  { path: "/wt/old", state: "CLOSED", number: 3 },
];

test("each workspace of the conversation is a worktree", () => {
  const { result } = renderHook(() => useWorktrees(camp(), two, false));
  expect(result.current.worktrees).toEqual([{ link: "api", path: "/wt/api", branch: "a" }, { link: "web", path: "/wt/web", branch: "b" }]);
  expect(renderHook(() => useWorktrees(camp(), undefined, false)).result.current.worktrees).toEqual([]);
});

test("only merged pull requests count as merged", () => {
  const { result } = renderHook(() => useWorktrees(camp({ prs }), two, false));
  expect([...result.current.mergedPaths]).toEqual(["/wt/api"]);
});

test("a row in Files has no step of its own with fewer than two worktrees", () => {
  expect(renderHook(() => useWorktrees(camp(), conv({ workspaces: { api: { path: "/wt/api", branch: "a" } } }), false)).result.current.worktreeStep).toBeUndefined();
  expect(renderHook(() => useWorktrees(camp(), undefined, false)).result.current.worktreeStep).toBeUndefined();
});

test("with two or more, each row gets the step for its own worktree and pull request", () => {
  const { result } = renderHook(() => useWorktrees(camp({ prs }), two, true));
  const el = result.current.worktreeStep!({ link: "web", path: "/wt/web" }) as any;
  expect(el.props).toMatchObject({ compact: true, ws: { link: "web", path: "/wt/web", branch: "b" }, pr: { number: 2 }, running: true, title: "T", ticket: "J-1", lastRun: "e1", status: "done" });
  expect(result.current.worktreeStep!({ link: "api", path: "/elsewhere" })).toBeNull();
});

test("a click in one step looks again at all of them", () => {
  const { result } = renderHook(() => useWorktrees(camp(), two, false));
  expect(result.current.stepLooks).toBe(0);
  act(() => result.current.stepChanged());
  expect(result.current.stepLooks).toBe(1);
  expect((result.current.worktreeStep!({ link: "api", path: "/wt/api" }) as any).props.refresh).toBe(1);
});
