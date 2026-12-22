// A file with changes you haven't saved, and each way of leaving it: the page asks first, keeps the
// edit if you'd rather stay, and only then goes.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { OPEN_BROWSER } from "../services/bus.service.ts";
import { resetNotes } from "../stores/notes.store.ts";
import { camp } from "./app.fixtures.ts";

vi.mock("@xterm/xterm", () => ({ Terminal: class { options = {}; loadAddon() {} open() {} focus() {} dispose() {} write() {} reset() {} onData() { return { dispose() {} }; } } }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
const { App } = await import("./App.tsx");

const conv = (id: string, title: string) => ({ id, title, project: "site", created: "2026-12-01T00:00:00.000Z", updated: "2026-12-02T00:00:00.000Z", agent: "quartermaster", direct: false, expeditions: [], status: "done" });
const S = {
  ...camp(), here: true, settings: { memoryCare: { tidy: false, suggest: false } }, links: [{ name: "web", path: "/w/web", access: "write" }],
  history: { projects: [{ id: "site", name: "Site", links: ["web"] }], conversations: [conv("c1", "First"), conv("c2", "Second")] },
};
const J = (o: unknown) => new Response(JSON.stringify(o));
let posts: string[];

beforeEach(() => {
  posts = [];
  localStorage.clear();
  localStorage.setItem("camp-files-open-pane", "1");
  history.replaceState(null, "", "/c/c1");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("EventSource", class { readyState = 1; close() {} addEventListener(n: string, h: (m: unknown) => void) { if (n === "hello") setTimeout(() => h({ data: JSON.stringify({ bootId: "b1" }) })); } });
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const url = String(u);
    if (url.startsWith("/api/state")) return J(S);
    if (url.startsWith("/api/tree/file")) {
      if (init?.method === "POST") posts.push(JSON.parse(String(init.body)).text);
      const path = new URL(url, "http://camp").searchParams.get("path");
      return J({ path, abs: `/w/web/${path}`, size: 10, text: posts.at(-1) ?? "one\n", version: `v${posts.length}` });
    }
    if (url.startsWith("/api/tree/diff")) return J({ diff: "", untracked: false });
    if (url.startsWith("/api/tree?")) return J({ entries: [{ name: "a.ts", dir: false, size: 10 }, { name: "b.ts", dir: false, size: 10 }], changed: { "b.ts": "M" } });
    if (url.startsWith("/api/conversation")) return J({ events: [] });
    return new Promise<Response>(() => {});
  }));
});
afterEach(() => { cleanup(); resetNotes(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const settle = (ms = 40) => act(() => new Promise((r) => setTimeout(r, ms)));
const box = () => document.querySelector<HTMLTextAreaElement>(".file-layer textarea");
const question = () => screen.queryByRole("dialog", { name: /Unsaved changes/ });
const answer = async (name: string) => { fireEvent.click(within(question()!).getByRole("button", { name })); await settle(); };
const tree = () => within(document.querySelector<HTMLElement>(".files-tree")!);
const press = (init: KeyboardEventInit) => fireEvent.keyDown(document.activeElement ?? document.body, init);

async function edit() {
  render(<App store={createFeedStore()} />);
  await waitFor(() => tree().getByText("a.ts"));
  fireEvent.click(tree().getByText("a.ts"));
  await waitFor(() => expect(box()?.value).toBe("one\n"));
  fireEvent.change(box()!, { target: { value: "two\n" } });
  await settle();
}
const panelGone = () => expect(document.querySelector(".files-tree")).toBeNull();
const onSecond = () => expect(location.pathname).toBe("/c/c2");
const onB = () => expect(document.querySelector(".file-layer .pc-sheet")!.textContent).toContain("links/web/b.ts");

const ways: [string, () => void, () => void][] = [
  ["the files shortcut", () => press({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true }), panelGone],
  ["the panel's own hide button", () => fireEvent.click(screen.getByRole("button", { name: "Hide the files", hidden: true })), panelGone],
  ["a press beside the panel on a narrow page", () => fireEvent.click(document.querySelector(".files-scrim")!), panelGone],
  ["opening the browser over it", () => { window.dispatchEvent(new Event(OPEN_BROWSER)); }, panelGone],
  ["Back or Forward to another conversation", () => { history.pushState(null, "", "/c/c2"); fireEvent(window, new PopStateEvent("popstate")); }, onSecond],
  ["another conversation in the list", () => fireEvent.click(screen.getAllByText("Second")[0]), onSecond],
  ["another file in the tree", () => fireEvent.click(tree().getByText("b.ts")), onB],
  ["Escape", () => press({ key: "Escape" }), () => expect(box()).toBeNull()],
];

for (const [name, go, there] of ways) {
  test(`${name}: asks before an unsaved edit goes, and stays if you'd rather`, async () => {
    await edit();
    act(go); await settle();
    expect(question()).toBeTruthy();
    expect(box()?.value).toBe("two\n");
    await answer("Keep editing");
    expect(question()).toBeNull();
    expect(box()?.value).toBe("two\n");
    expect(location.pathname).toBe("/c/c1");

    act(go); await settle();
    await answer("Discard them");
    await waitFor(there);
    expect(question()).toBeNull();
    expect(posts).toEqual([]);
  });

  test(`${name}: Save writes the edit, then goes`, async () => {
    await edit();
    act(go); await settle();
    await answer("Save");
    await waitFor(there);
    expect(posts).toEqual(["two\n"]);
  });
}

test("a second way out while the question is up takes the first one's place", async () => {
  await edit();
  history.pushState(null, "", "/c/c2"); fireEvent(window, new PopStateEvent("popstate")); await settle();
  press({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true }); await settle();
  expect(location.pathname).toBe("/c/c1"); // the address is back on the page that's showing
  await answer("Discard them");
  await waitFor(panelGone);
  expect(location.pathname).toBe("/c/c1");
});

test("closing or reloading the page with an unsaved edit has the browser ask", async () => {
  const leaving = () => { const ev = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(ev); return ev.defaultPrevented; };
  await edit();
  expect(leaving()).toBe(true);
  press({ key: "Escape" }); await settle();
  await answer("Discard them");
  expect(leaving()).toBe(false);
});

test("with nothing unsaved, nothing asks", async () => {
  await edit();
  fireEvent.click(screen.getByRole("button", { name: "Revert", hidden: true })); await settle();
  press({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true }); await settle();
  expect(question()).toBeNull();
  await waitFor(panelGone);
});
