// The Terminal pane's "Crew processes": the crew's background processes as read-only tabs after
// your own, each showing what it printed, with Stop; and the feed's chip opening one's tab.
// xterm.js needs a real browser to draw, so a stand-in takes its place here.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80; rows = 24; options = {};
    loadAddon() {} focus() {} dispose() {} open() {} reset() {}
    write(_d: string, then?: () => void) { then?.(); }
    resize() {}
    onData() { return { dispose() {} }; }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

const { TerminalPanel } = await import("./Terminal.tsx");
const { showProc } = await import("../services/bus.service.ts");

const proc = (id: string, over: Record<string, unknown> = {}) => ({
  id, pid: 100, command: "npm run dev", cwd: "/x/links/web", owner: { agent: "artificer", expedition: "e1", quest: "q1" }, scope: "quest",
  startedAt: 0, log: "", state: "running", exitCode: null, port: 3101, listening: 5173, ...over,
});
let procs: ReturnType<typeof proc>[] = [];
let left: { id: string; command: string; agent: string; note: string }[] = [];
const posts: { path: string; body: any }[] = [];
beforeEach(() => {
  procs = [proc("p1"), proc("p2", { command: "npm run watch", state: "exited", exitCode: 0, why: "stopped when its quest ended", listening: undefined })];
  left = [];
  posts.length = 0;
  localStorage.clear();
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method === "POST") posts.push({ path, body });
    if (path === "/api/term") return new Response(JSON.stringify({ terminals: [{ id: "t1", title: "mae", cwd: "/x", exited: null }] }));
    if (path === "/api/term/procs") return new Response(JSON.stringify({ procs, left }));
    if (path === "/api/term/procs/seen") { left = left.filter((p) => p.id !== body.id); return new Response(JSON.stringify({ ok: true })); }
    if (path.startsWith("/api/term/procs/output")) return new Response(JSON.stringify({ text: "  VITE ready\n  ➜ Local: http://localhost:5173/\n", lost: 0, total: 40 }));
    if (path === "/api/term/procs/stop") { procs = procs.map((p) => (p.id === body.id ? { ...p, state: "stopped", why: "stopped by you" } : p)); return new Response(JSON.stringify({ proc: procs[0] })); }
    return new Response(JSON.stringify({ ok: true }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Folded down to one "Crew processes (n)" tab at first; clicking it slides their tabs out.
const openGroup = async () => fireEvent.click(await screen.findByRole("button", { name: "Crew processes (2)" }));

test("the crew's processes fold into one tab that opens out to theirs, and stays as you left it", async () => {
  render(<TerminalPanel onHide={() => {}} />);
  const group = await screen.findByRole("button", { name: "Crew processes (2)" });
  expect(group.getAttribute("aria-expanded")).toBe("false");
  // Folded, their tabs aren't in the tablist; opened, they come after yours in the same one.
  const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent);
  expect(tabNames()).toEqual(["1: mae"]);
  fireEvent.click(group);
  expect(group.getAttribute("aria-expanded")).toBe("true");
  expect(tabNames()).toEqual(["1: mae", "p1: npm run dev :5173", "p2: npm run watch :3101 (ended)"]);
  expect(screen.getByRole("tab", { name: "p1: npm run dev :5173" }).closest('[role="tablist"]')).toBe(screen.getByRole("tab", { name: "1: mae" }).closest('[role="tablist"]'));
  cleanup();
  render(<TerminalPanel onHide={() => {}} />);
  expect((await screen.findByRole("button", { name: "Crew processes (2)" })).getAttribute("aria-expanded")).toBe("true");
});

test("the crew's processes get tabs of their own after yours, with the port each serves on", async () => {
  render(<TerminalPanel onHide={() => {}} />);
  await openGroup();
  expect(screen.getByRole("tab", { name: "p1: npm run dev :5173" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "p2: npm run watch :3101 (ended)" })).toBeTruthy();
  // Your own shell is still the one on show.
  expect(screen.getByRole("tab", { name: "1: mae" }).getAttribute("aria-selected")).toBe("true");
});

test("a process's tab shows what it printed, read-only, and Stop stops it", async () => {
  render(<TerminalPanel onHide={() => {}} />);
  await openGroup();
  fireEvent.click(await screen.findByRole("tab", { name: "p1: npm run dev :5173" }));
  expect(screen.getByRole("tab", { name: "p1: npm run dev :5173" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("tab", { name: "1: mae" }).getAttribute("aria-selected")).toBe("false");
  await screen.findByText(/VITE ready/);
  const out = screen.getByLabelText("Output of p1");
  expect(out.textContent).toContain("VITE ready");
  expect(out.tagName).toBe("PRE"); // nothing to type into
  fireEvent.click(screen.getByRole("button", { name: "Stop p1" }));
  await screen.findByText("stopped by you");
  expect(posts).toContainEqual({ path: "/api/term/procs/stop", body: { id: "p1" } });
  expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
});

test("an ended one says how it ended, and has no Stop", async () => {
  render(<TerminalPanel onHide={() => {}} />);
  await openGroup();
  fireEvent.click(await screen.findByRole("tab", { name: /^p2:/ }));
  expect(await screen.findByText("stopped when its quest ended")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Stop/ })).toBeNull();
});

test("one that wouldn't all stop says so", async () => {
  procs[1] = proc("p2", { state: "stopped", why: "stopped by you", unstopped: true });
  render(<TerminalPanel onHide={() => {}} />);
  await openGroup();
  fireEvent.click(await screen.findByRole("tab", { name: /^p2:/ }));
  expect(await screen.findByText("stopped by you, but not all of it would stop")).toBeTruthy();
});

test("one the outpost left running when it went down is over the terminal with why, until you take it off the list", async () => {
  left = [{ id: "p70", command: "npm run dev", agent: "artificer", note: "it may still be running" }];
  render(<TerminalPanel onHide={() => {}} />);
  expect(await screen.findByText("p70: npm run dev")).toBeTruthy();
  expect(screen.getByText("Started by artificer: it may still be running.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Take off the list" }));
  await vi.waitFor(() => expect(screen.queryByText("p70: npm run dev")).toBeNull());
  expect(posts).toContainEqual({ path: "/api/term/procs/seen", body: { id: "p70" } });
});

test("the feed's Output opens that process's tab, even when it asked before the pane was there", async () => {
  showProc("p2");
  render(<TerminalPanel onHide={() => {}} />);
  await screen.findByText(/VITE ready/); // (once its output has been read)
  expect(screen.getByLabelText("Output of p2").textContent).toContain("VITE ready");
  expect(screen.getByRole("button", { name: "Crew processes (2)" }).getAttribute("aria-expanded")).toBe("true"); // opened out to show it
  act(() => showProc("p1"));
  expect(await screen.findByLabelText("Output of p1")).toBeTruthy();
});

// ---------- a tab reads only what's new (U8) ----------

const { ProcOutput, addChunk } = await import("./CrewProcs.tsx");

// A camp whose process prints `per` characters between reads (or answers with `status`), and the reads it was asked for.
function campPrinting(per: number, o: { status?: number } = {}) {
  let total = 10;
  const froms: number[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    const from = Number(new URL(path, "http://camp").searchParams.get("from"));
    froms.push(from);
    if (o.status) return new Response(JSON.stringify({ error: "That process has ended and its output is no longer kept here; all of it is in camp/procs/e1/p1.log." }), { status: o.status });
    const start = from > total ? 0 : from;
    const text = "x".repeat(total - start);
    const r = new Response(JSON.stringify({ text, lost: 0, total, start }));
    total += per;
    return r;
  }));
  return froms;
}
const hidden = (on: boolean) => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(on);
  document.dispatchEvent(new Event("visibilitychange"));
};
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

test("a running one's tab asks only for what's new since what it has, and adds it on", async () => {
  vi.useFakeTimers();
  try {
    const froms = campPrinting(5);
    render(<ProcOutput proc={proc("p1") as any} onChanged={() => {}} />);
    await tick(0);
    await tick(1_500);
    await tick(1_500);
    expect(froms).toEqual([0, 10, 15]);
    expect(screen.getByLabelText("Output of p1").textContent).toBe("x".repeat(20));
  } finally { vi.useRealTimers(); }
});

test("nothing is asked while the page is hidden; shown again, it carries on from where it was", async () => {
  vi.useFakeTimers();
  try {
    const froms = campPrinting(5);
    render(<ProcOutput proc={proc("p1") as any} onChanged={() => {}} />);
    await tick(0);
    hidden(true);
    await tick(60_000);
    expect(froms).toEqual([0]);
    hidden(false);
    await tick(0);
    expect(froms).toEqual([0, 10]);
    await tick(1_500);
    expect(froms).toEqual([0, 10, 15]);
  } finally { vi.useRealTimers(); }
});

test("an ended one is read to its end once, and then not asked again", async () => {
  vi.useFakeTimers();
  try {
    const froms = campPrinting(0);
    render(<ProcOutput proc={proc("p2", { state: "exited", exitCode: 0 }) as any} onChanged={() => {}} />);
    await tick(60_000);
    expect(froms).toEqual([0]);
  } finally { vi.useRealTimers(); }
});

test("one the camp no longer keeps says where its log is, and isn't asked again", async () => {
  vi.useFakeTimers();
  try {
    const froms = campPrinting(0, { status: 410 });
    render(<ProcOutput proc={proc("p1") as any} onChanged={() => {}} />);
    await tick(10_000);
    expect(froms).toEqual([0]);
    expect(screen.getByRole("alert").textContent).toMatch(/no longer kept here; all of it is in camp\/procs\/e1\/p1\.log/);
  } finally { vi.useRealTimers(); }
});

test("a chunk carries on from what the tab has, or replaces it when the part between is no longer kept; a tab keeps a megabyte", () => {
  const had = { text: "abc", lost: 0, at: 3 };
  expect(addChunk(had, { text: "de", lost: 0, total: 5, start: 3 })).toEqual({ text: "abcde", lost: 0, at: 5 });
  expect(addChunk(had, { text: "xyz", lost: 97, total: 103, start: 100 })).toEqual({ text: "xyz", lost: 100, at: 103 });
  const big = addChunk({ text: "a".repeat(999_999), lost: 0, at: 999_999 }, { text: "bb", lost: 0, total: 1_000_001, start: 999_999 });
  expect([big.text.length, big.lost, big.text.endsWith("abb")]).toEqual([1_000_000, 1, true]);
});
