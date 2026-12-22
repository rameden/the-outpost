// A file opened from a path as the crew wrote it: links/<name>/…, a camp path, a full path inside
// a linked folder, or a relative path inside the folders attached here. The first place the
// server has it is opened; when none has it, the page says so.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CAMP_FILES } from "../../components/Files.tsx";
import type { FileRoot } from "../../components/Files.tsx";
import { createFeedStore } from "../../feed/store.ts";
import { unsaved } from "../../stores/unsaved.store.ts";
import { camp, said } from "../app.fixtures.ts";
import { useOpenPath } from "./useOpenPath.ts";

const S = camp({ links: [{ name: "api", path: "/r/api" }, { name: "web", path: "/r/web" }] });
let has: (url: string) => boolean;
let asked: string[];

beforeEach(() => {
  asked = []; has = () => true;
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    asked.push(decodeURIComponent(url));
    return Promise.resolve(new Response(JSON.stringify(has(url) ? {} : { error: "nope" }), { status: has(url) ? 200 : 404 }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const setup = (roots: FileRoot[] = []) => {
  const store = createFeedStore();
  return { store, ...renderHook(() => useOpenPath(S, store, roots)) };
};
const open = async (h: ReturnType<typeof setup>, path: string, line?: number) => { await act(async () => { await h.result.current.openPath(path, line); }); };

test("links/<name>/… opens that file in the linked folder, at the line given", async () => {
  const h = setup();
  await open(h, "links/api/src/a.ts", 12);
  expect(h.result.current.opened).toEqual({ root: { link: "api" }, rel: "src/a.ts", line: 12 });
  expect(asked).toEqual(["/api/tree/file?link=api&path=src/a.ts"]);
});

test("a linked folder that's attached as a worktree opens in that worktree", async () => {
  const h = setup([{ link: "api", path: "/wt/api", branch: "b" }]);
  await open(h, "links/api/x.ts");
  expect(h.result.current.opened?.root).toEqual({ link: "api", path: "/wt/api", branch: "b" });
});

test("a camp path opens in the camp's own files", async () => {
  const h = setup();
  await open(h, "/Users/me/outpost/camp/wiki/x.md");
  expect(h.result.current.opened).toEqual({ root: { link: CAMP_FILES }, rel: "wiki/x.md", line: undefined });
  await open(h, "./camp/agents/scout/outputs/r.md");
  expect(h.result.current.opened?.rel).toBe("agents/scout/outputs/r.md");
});

test("a full path inside a linked folder opens relative to it", async () => {
  const h = setup();
  await open(h, "/r/web/src/b.ts");
  expect(h.result.current.opened).toMatchObject({ root: { link: "web" }, rel: "src/b.ts" });
});

test("a full path inside an attached worktree is tried there first", async () => {
  const h = setup([{ link: "api", path: "/wt/api" }]);
  await open(h, "/wt/api/src/c.ts");
  expect(h.result.current.opened).toMatchObject({ root: { link: "api", path: "/wt/api" }, rel: "src/c.ts" });
});

test("a relative path is tried in each attached folder, and the first the server has is opened", async () => {
  has = (url) => url.includes("link=web");
  const h = setup([{ link: "api" }, { link: "web" }]);
  await open(h, "src/d.ts");
  expect(asked).toEqual(["/api/tree/file?link=api&path=src/d.ts", "/api/tree/file?link=web&path=src/d.ts"]);
  expect(h.result.current.opened).toMatchObject({ root: { link: "web" }, rel: "src/d.ts" });
});

test("a path nobody has says so, and opens nothing", async () => {
  has = () => false;
  const h = setup([{ link: "api" }]);
  await open(h, "src/missing.ts");
  expect(h.result.current.opened).toBeNull();
  expect(said(h.store)).toEqual(["Couldn't find src/missing.ts in the folders attached here."]);
});

test("a camp file nobody has says so in the camp's words", async () => {
  has = () => false;
  const h = setup();
  await open(h, "camp/wiki/gone.md");
  expect(said(h.store)).toHaveLength(1);
  expect(said(h.store)[0]).toMatch(/^Couldn't find camp\/wiki\/gone\.md in the .* folder\.$/);
});

test("a link the camp doesn't have opens nothing", async () => {
  const h = setup();
  await open(h, "links/nope/x.ts");
  expect(asked).toEqual([]);
  expect(h.result.current.opened).toBeNull();
});

test("an open file can be closed, and a file can be opened directly", () => {
  const h = setup();
  act(() => h.result.current.openFile({ link: "api" }, "a.ts", 3));
  expect(h.result.current.opened).toEqual({ root: { link: "api" }, rel: "a.ts", line: 3 });
  act(() => h.result.current.closeOpened());
  expect(h.result.current.opened).toBeNull();
});

test("a folder that couldn't be read isn't taken as not having the file: no other folder's is opened", async () => {
  const h = setup([{ link: "api", path: "/wt/api" }, { link: "web" }]);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("link=api")) throw new TypeError("Failed to fetch");
    return new Response("{}");
  }));
  await open(h, "README.md");
  expect(h.result.current.opened).toBeNull();
  expect(said(h.store).join()).toContain("Couldn't read README.md: Failed to fetch");
});

test("a folder the server couldn't look into stops the search too, and so does a file it won't open", async () => {
  for (const status of [500, 400]) {
    const h = setup([{ link: "api", path: "/wt/api" }, { link: "web" }]);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("link=api") ? new Response(JSON.stringify({ error: "Git couldn't say." }), { status }) : new Response("{}")));
    await open(h, "README.md");
    expect(h.result.current.opened).toBeNull();
    expect(said(h.store).join()).toContain("Couldn't read README.md: Git couldn't say.");
  }
});

test("opening another file asks about the one open here with changes unsaved; the same file again doesn't", () => {
  const h = setup();
  act(() => h.result.current.openFile({ link: "api" }, "a.ts"));
  let answer: ((go: boolean) => void) | null = null;
  const off = unsaved({ inPanel: false, ask: (a) => { answer = a; } });
  act(() => h.result.current.openFile({ link: "api" }, "a.ts", 4));
  expect(answer).toBeNull();
  act(() => h.result.current.openFile({ link: "api", path: "/wt/api" }, "a.ts")); // a worktree's copy is another file
  expect(h.result.current.opened?.root.path).toBeUndefined();
  act(() => answer!(false));
  expect(h.result.current.opened?.root.path).toBeUndefined();
  act(() => h.result.current.openFile({ link: "web" }, "b.ts"));
  act(() => { off(); answer!(true); });
  expect(h.result.current.opened).toMatchObject({ root: { link: "web" }, rel: "b.ts" });
});
