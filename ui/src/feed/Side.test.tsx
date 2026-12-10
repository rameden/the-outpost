// The Side panel: a question typed after /btw is asked as it opens, the answer shows when the camp
// says the side thread changed, and "Add to conversation" and "Send as steer" do what they say.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SideTurn } from "../../../src/stores/threads.store.ts";
import { SIDE_CHANGED } from "../services/bus.service.ts";
import { SideNotes, SidePanel } from "./Side.tsx";
import { forgetSideForTests } from "./side.ts";

const calls: { url: string; body?: any }[] = [];
let side: SideTurn[] = [];
const turn = (id: string, more: Partial<SideTurn> = {}): SideTurn => ({ id, thread: "c1", time: "2026-12-09T10:00:00.000Z", question: "what is it doing?", answer: "", status: "running", ...more });
beforeEach(() => {
  calls.length = 0;
  side = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (url === "/api/side" && body?.action === "add") side = side.map((s) => (s.id === body.id ? { ...s, added: "2026-12-09T10:05:00.000Z", after: "run1" } : s));
    else if (url === "/api/side" && body?.text) side = [...side, turn(`s${side.length + 1}`, { question: body.text })];
    return new Response(JSON.stringify(url === "/api/steer" ? { ok: true } : { ok: true, side }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetSideForTests(); });

const posts = (url: string) => calls.filter((c) => c.url === url && c.body).map((c) => c.body);
// The camp answered: the thread on the server changes, and the page is told to look again.
async function answered(id: string, answer: string) {
  side = side.map((s) => (s.id === id ? { ...s, answer, status: "done" } : s));
  await act(async () => { window.dispatchEvent(new Event(SIDE_CHANGED)); });
}

test("opened with a question, it asks it once, waits, and shows the answer when it comes", async () => {
  const { rerender } = render(<SidePanel open={{ thread: "c1", ask: "what is it doing?", n: 1 }} />);
  expect(await screen.findByText("what is it doing?")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("Reading the conversation");
  rerender(<SidePanel open={{ thread: "c1", ask: "what is it doing?", n: 1 }} />); // the page behind redraws
  expect(posts("/api/side")).toEqual([{ thread: "c1", text: "what is it doing?" }]);
  expect(calls[0].url).toBe("/api/side?thread=c1");

  await answered("s1", "It's **reading the schema**.");
  expect(await screen.findByText("reading the schema")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  // Nothing is running here, so there's nobody to steer.
  expect(screen.queryByRole("button", { name: "Send as steer" })).toBeNull();
});

test("Add to conversation sends the answer's id once, says it's added, and the note shows under its run", async () => {
  side = [turn("s1", { answer: "It's reading the schema.", status: "done" })];
  render(<><SideNotes thread="c1" after="run1" /><SidePanel open={{ thread: "c1", n: 1 }} /></>);
  expect(screen.queryByLabelText("Added from a side question")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Add to conversation" }));
  expect(await screen.findByText("Added to the conversation")).toBeTruthy();
  expect(screen.getByLabelText("Added from a side question").textContent).toContain("It's reading the schema.");
  expect(screen.queryByRole("button", { name: "Add to conversation" })).toBeNull();
  expect(posts("/api/side")).toEqual([{ thread: "c1", action: "add", id: "s1" }]);
});

test("with a run going, an answer can be sent to it as a steer", async () => {
  side = [turn("s1", { answer: "Use the v2 schema.", status: "done" })];
  render(<SidePanel open={{ thread: "c1", n: 1 }} live="run1" />);
  fireEvent.click(await screen.findByRole("button", { name: "Send as steer" }));
  expect(await screen.findByText("Sent as a steer")).toBeTruthy();
  const [sent] = posts("/api/steer");
  expect(sent.id).toBe("run1");
  expect(sent.text).toContain("Use the v2 schema.");
});

test("a follow-up typed in the panel goes on the side thread", async () => {
  side = [turn("s1", { answer: "It's reading the schema.", status: "done" })];
  render(<SidePanel open={{ thread: "c1", n: 1 }} />);
  const box = await screen.findByLabelText("Ask on the side") as HTMLTextAreaElement;
  await screen.findByText("It's reading the schema.");
  fireEvent.change(box, { target: { value: "is that the slow part?" } });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(await screen.findByText("is that the slow part?")).toBeTruthy();
  await waitFor(() => expect(box.value).toBe(""));
  expect(posts("/api/side")).toEqual([{ thread: "c1", text: "is that the slow part?" }]);
});
