// The folders attached to where you are: the project's, the conversation's, its worktrees and
// whatever is in the message box; folders the camp doesn't have or the conversation is without are dropped.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { camp, conv, project } from "../app.fixtures.ts";
import { useFileRoots } from "./useFileRoots.ts";

afterEach(cleanup);

const S = camp({ links: [{ name: "api", path: "/r/api" }, { name: "web", path: "/r/web" }, { name: "docs", path: "/r/docs" }] });

test("nothing is attached with no project and no conversation", () => {
  const { result } = renderHook(() => useFileRoots(S, undefined, undefined));
  expect(result.current).toMatchObject({ fileRoots: [], hasFiles: false });
});

test("a project's folders, then the conversation's own, then the ones attached to the message", () => {
  const { result } = renderHook(() => useFileRoots(S, project({ links: ["api"] }), conv({ links: ["web"] })));
  expect(result.current.fileRoots).toEqual([{ link: "api" }, { link: "web" }]);
  expect(result.current.hasFiles).toBe(true);
  act(() => result.current.setAttached(["docs", "api"]));
  expect(result.current.fileRoots).toEqual([{ link: "api" }, { link: "web" }, { link: "docs" }]);
});

test("a folder the conversation worked in its own worktree shows that worktree", () => {
  const c = conv({ workspaces: { api: { path: "/wt/api", branch: "feat/x" } } });
  const { result } = renderHook(() => useFileRoots(S, project({ links: ["api", "web"] }), c));
  expect(result.current.fileRoots).toEqual([{ link: "api", path: "/wt/api", branch: "feat/x" }, { link: "web" }]);
});

test("folders the camp doesn't have, and ones the conversation is without, are left out", () => {
  const c = conv({ links: ["gone", "web"], without: ["api"] });
  const { result } = renderHook(() => useFileRoots(S, project({ links: ["api"] }), c));
  expect(result.current.fileRoots).toEqual([{ link: "web" }]);
});

test("the General project brings no folders of its own", () => {
  const { result } = renderHook(() => useFileRoots(S, project({ id: "general", links: ["api"] }), undefined));
  expect(result.current.fileRoots).toEqual([]);
});

test("nothing shows before the camp has answered", () => {
  const { result } = renderHook(() => useFileRoots(null, project({ links: ["api"] }), undefined));
  expect(result.current.hasFiles).toBe(false);
});
