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
const posts: { path: string; body: any }[] = [];
beforeEach(() => {
  procs = [proc("p1"), proc("p2", { command: "npm run watch", state: "exited", exitCode: 0, why: "stopped when its quest ended", listening: undefined })];
  posts.length = 0;
  localStorage.clear();
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (init?.method === "POST") posts.push({ path, body });
    if (path === "/api/term") return new Response(JSON.stringify({ terminals: [{ id: "t1", title: "mae", cwd: "/x", exited: null }] }));
    if (path === "/api/term/procs") return new Response(JSON.stringify({ procs }));
    if (path.startsWith("/api/term/procs/output")) return new Response(JSON.stringify({ text: "  VITE ready\n  ➜ Local: http://localhost:5173/\n", lost: 0, total: 40 }));
    if (path === "/api/term/procs/stop") { procs = procs.map((p) => (p.id === body.id ? { ...p, state: "stopped", why: "stopped by you" } : p)); return new Response(JSON.stringify({ proc: procs[0] })); }
    return new Response(JSON.stringify({ ok: true }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// Folded down to one "Crew processes (n)" tab at first; clicking it slides their tabs out.
const openGroup = async () => fireEvent.click(await screen.findByRole("button", { name: "Crew processes (2)" }));

test("the crew's processes fold into one tab that opens out to theirs, and stays as you left it", async () => {
  render(<TerminalPanel onHide={() => {}} />);
  const group = await screen.findByRole("button", { name: "Crew processes (2)" });
  expect(group.getAttribute("aria-expanded")).toBe("false");
  expect(document.getElementById("term-procs")!.hasAttribute("inert")).toBe(true);
  fireEvent.click(group);
  expect(group.getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById("term-procs")!.hasAttribute("inert")).toBe(false);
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
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  await screen.findByText("stopped by you");
  expect(posts).toContainEqual({ path: "/api/term/procs/stop", body: { id: "p1" } });
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
});

test("an ended one says how it ended, and has no Stop", async () => {
  render(<TerminalPanel onHide={() => {}} />);
  await openGroup();
  fireEvent.click(await screen.findByRole("tab", { name: /^p2:/ }));
  expect(await screen.findByText("stopped when its quest ended")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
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
