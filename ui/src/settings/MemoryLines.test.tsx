// The Memory page's lines: how many suggestions are waiting and the way to the Inbox, the note
// about you, and each memory line by line.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryLines } from "./MemoryLines.tsx";
import { keep, state, tidy } from "./memory.fixtures.ts";

const posts: { path: string; body: any }[] = [];
let answer: (path: string) => Response = () => new Response(JSON.stringify({ ok: true }));
const asked: object[] = [];
const hear = (ev: Event) => asked.push((ev as CustomEvent).detail);
beforeEach(() => {
  posts.length = 0; asked.length = 0; answer = () => new Response(JSON.stringify({ ok: true }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) }); return answer(path); }));
  window.addEventListener("camp:ask", hear);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.removeEventListener("camp:ask", hear); });

test("each memory: how full it is, what no longer fits, where a line came from, and forgetting one", async () => {
  const refresh = vi.fn();
  render(<MemoryLines S={state()} refresh={refresh} />);
  expect(screen.queryByRole("region", { name: "Waiting for you" })).toBeNull();
  const place = within(screen.getByRole("region", { name: "Scribe's memory" }));
  expect(place.getByText("5,600 of 5,000 characters")).toBeTruthy();
  expect(place.getByRole("status").textContent).toMatch(/^This no longer all fits in a prompt\. 2 older lines are loaded only when a request is about them \(recall can still find them\)\. Pin a line to load it every time/);
  // Newest first; a line that isn't loaded says so.
  const rows = place.getAllByRole("listitem").map((li) => li.textContent);
  expect(rows[0]).toContain("No emoji in headings");
  expect(rows[0]).toContain("your feedback");
  expect(rows[0]).toContain("pinned");
  expect(place.getByRole("button", { name: "Unpin: No emoji in headings" }).getAttribute("aria-pressed")).toBe("true");
  expect(rows[3]).toMatch(/Use British spelling01\/02\/2026only when relevant/);
  // Pinning a line keeps it in every prompt; a pinned one says so and can be unpinned.
  fireEvent.click(place.getByRole("button", { name: "Pin: Use British spelling" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(posts.at(-1)).toEqual({ path: "/api/memory/pin", body: { where: "agent:scribe", line: "Use British spelling", on: true } });
  await waitFor(() => expect((place.getByRole("button", { name: "Forget: Use British spelling in docs" }) as HTMLButtonElement).disabled).toBe(false));
  // Where it came from is a way back to that conversation.
  fireEvent.click(place.getByRole("button", { name: "Write the release notes" }));
  expect(asked).toEqual([{ do: "open-conversation", id: "t1" }]);
  fireEvent.click(place.getByRole("button", { name: "Forget: Use British spelling in docs" }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(posts.at(-1)).toEqual({ path: "/api/memory/forget", body: { where: "agent:scribe", line: "Use British spelling in docs" } });
  // Asking for a tidy; what the camp says when there's nothing to propose is shown.
  answer = () => new Response(JSON.stringify({ error: "It came back no shorter, so there's nothing to propose. It may already be tidy." }), { status: 400 });
  fireEvent.click(place.getByRole("button", { name: "Tidy…" }));
  expect((await place.findByRole("alert")).textContent).toMatch(/no shorter/);
  expect(posts.at(-1)).toEqual({ path: "/api/memory/tidy", body: { where: "agent:scribe" } });
  // An empty memory has nothing to tidy.
  expect(within(screen.getByRole("region", { name: "Scout's memory" })).queryByRole("button", { name: "Tidy…" })).toBeNull();
  expect(within(screen.getByRole("region", { name: "Scout's memory" })).getByText("Nothing remembered yet.")).toBeTruthy();
});

test("about you is yours to write, whole", async () => {
  const refresh = vi.fn();
  render(<MemoryLines S={state()} refresh={refresh} />);
  const box = screen.getByLabelText("About you", { selector: "textarea" }) as HTMLTextAreaElement;
  expect(box.value).toBe("Call it Mira.\n- 2026-03-01 Eastern time"); // as written, the free-form line too
  const save = within(screen.getByRole("region", { name: "About you" })).getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(box, { target: { value: box.value + "\n- Lead with the answer" } });
  fireEvent.click(save);
  expect((await screen.findByText("Saved. The crew starts with it from their next run.")).getAttribute("role")).toBe("status");
  expect(posts.at(-1)).toEqual({ path: "/api/memory/about", body: { text: "Call it Mira.\n- 2026-03-01 Eastern time\n- Lead with the answer" } });
});

test("on the Memory page, what's waiting is a count and the way to the Inbox, where it's answered", () => {
  const onOpenInbox = vi.fn();
  const { rerender } = render(<MemoryLines S={state([tidy, keep])} refresh={vi.fn()} onOpenInbox={onOpenInbox} />);
  const waiting = within(screen.getByRole("region", { name: "Waiting for you" }));
  expect(waiting.getByRole("heading").textContent).toBe("Waiting for you 2");
  expect(waiting.getByText(/^2 suggestions about this memory are waiting for your say\. Nothing is kept or changed until you approve it\./)).toBeTruthy();
  // No cards here, and nothing to approve by mistake: the Inbox has them.
  expect(waiting.queryAllByRole("listitem")).toEqual([]);
  expect(screen.queryByRole("button", { name: /Replace it with this|Keep it|Don't keep/ })).toBeNull();
  fireEvent.click(waiting.getByRole("button", { name: "Answer them in the Inbox" }));
  expect(onOpenInbox).toHaveBeenCalledTimes(1);
  expect(posts).toEqual([]);
  // While a tidy is waiting for a memory, another can't be asked for.
  expect((within(screen.getByRole("region", { name: "Scribe's memory" })).getByRole("button", { name: "Tidy…" }) as HTMLButtonElement).disabled).toBe(true);
  rerender(<MemoryLines S={state([keep])} refresh={vi.fn()} onOpenInbox={onOpenInbox} />);
  expect(within(screen.getByRole("region", { name: "Waiting for you" })).getByRole("button", { name: "Answer it in the Inbox" })).toBeTruthy();
  expect(screen.getByText(/^1 suggestion about this memory is waiting for your say\./)).toBeTruthy();
});

test("by member: only that member's memory and what's waiting for it, and none of the project or about lines", () => {
  render(<MemoryLines S={state([tidy, keep])} refresh={vi.fn()} member="scribe" />);
  expect(screen.getByRole("region", { name: "Scribe's memory" })).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Waiting for you" })).getByRole("heading").textContent).toBe("Waiting for you 1"); // the tidy of Scribe's, not the one about you
  expect(screen.queryByRole("region", { name: "About you" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Scout's memory" })).toBeNull();
  cleanup();
  render(<MemoryLines S={state()} refresh={vi.fn()} member="scout" />);
  expect(screen.getByRole("region", { name: "Scout's memory" })).toBeTruthy();
});
