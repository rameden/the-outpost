// The Memory page's lines: how many suggestions are waiting and the way to the Inbox, the note
// about you, and each memory line by line, with its rules apart from its notes.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryLines } from "./MemoryLines.tsx";
import { keep, said, state, tidy, trade } from "./memory.fixtures.ts";

const posts: { path: string; body: any }[] = [];
let answer: (path: string) => Response = () => new Response(JSON.stringify({ ok: true }));
const asked: object[] = [];
const hear = (ev: Event) => asked.push((ev as CustomEvent).detail);
beforeEach(() => {
  posts.length = 0; asked.length = 0; answer = () => new Response(JSON.stringify({ ok: true }));
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => { if (init?.method === "POST") posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) }); return answer(path); }));
  window.addEventListener("camp:ask", hear);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.removeEventListener("camp:ask", hear); });

test("each memory: how full it is, what no longer fits, where a line came from, and forgetting one", async () => {
  const refresh = vi.fn();
  render(<MemoryLines S={state()} refresh={refresh} />);
  expect(screen.queryByRole("region", { name: "Waiting for you" })).toBeNull();
  const place = within(screen.getByRole("region", { name: "Scribe's memory" }));
  expect(place.getByText("5,600 of 5,000 characters")).toBeTruthy();
  // The gauge says full once lines no longer fit, in words as well as red.
  expect(place.getByRole("meter", { name: "Characters a prompt loads" }).getAttribute("aria-valuetext")).toBe("5,600 of 5,000 characters, full");
  expect(place.getByRole("status").textContent).toMatch(/^This no longer all fits in a prompt\. 2 older lines are loaded only when a request is about them \(recall can still find them\)\. Make a line a rule to load it every time/);
  // Newest first; a line that isn't loaded says so.
  const rows = within(place.getByRole("list", { name: "Notes" })).getAllByRole("listitem").map((li) => li.textContent);
  expect(rows[0]).toContain("No emoji in headings");
  expect(rows[0]).toContain("your feedback");
  expect(rows[3]).toMatch(/Use British spelling01\/02\/2026only when relevant/);
  expect(place.queryByRole("button", { name: /^(Pin|Unpin):/ })).toBeNull();
  // Make a rule: drafted from the note, to approve with this place's rules.
  fireEvent.click(place.getByRole("button", { name: "Make a rule: Use British spelling" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(posts.at(-1)).toEqual({ path: "/api/rules/from-note", body: { where: "agent:scribe", line: "Use British spelling" } });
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

test("each place's rules, apart from its notes: the why, the count against the cap, and reword, move and retire as proposals", async () => {
  const refresh = vi.fn();
  render(<MemoryLines S={state([trade])} refresh={refresh} />);
  // About you holds the camp-wide rules.
  const camp = within(screen.getByRole("group", { name: "Rules: About you" }));
  expect(camp.getByText("1 of 15")).toBeTruthy();
  expect(within(camp.getByRole("list", { name: "Rules" })).getByRole("listitem").textContent).toMatch(/^Lead with the answerIt's what gets read/);
  const rules = within(screen.getByRole("group", { name: "Rules: Scribe's memory" }));
  expect(rules.getByText("1 of 20")).toBeTruthy();
  expect(rules.getByRole("heading", { name: "Rules" })).toBeTruthy();
  // The change waiting for Scribe's rules is right here, as a card.
  expect(rules.getByRole("listitem", { name: "Trade one rule for another? Scribe's rules" })).toBeTruthy();
  expect(within(screen.getByRole("group", { name: "Rules: Scout's memory" })).getByText(/^No rules here yet\./)).toBeTruthy();

  // Reword: new words and a why, proposed (not applied).
  fireEvent.click(rules.getByRole("button", { name: "Reword: Use British spelling" }));
  fireEvent.change(rules.getByLabelText("New words for: Use British spelling"), { target: { value: "Write in British English" } });
  fireEvent.change(rules.getByLabelText("Why"), { target: { value: "The readers are in the UK" } });
  fireEvent.click(rules.getByRole("button", { name: "Propose" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/rules/propose", body: { change: "reword", rules: ["r_scribe1"], text: "Write in British English", why: "The readers are in the UK" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  // Move: to another place's rules.
  fireEvent.click(rules.getByRole("button", { name: "Move: Use British spelling" }));
  fireEvent.change(rules.getByLabelText("Where to move: Use British spelling"), { target: { value: "project:web" } });
  fireEvent.click(rules.getByRole("button", { name: "Propose" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/rules/propose", body: { change: "move", rules: ["r_scribe1"], to: "project:web" } }));
  // Retire, with a reason; a refusal is said where it was asked.
  answer = () => new Response(JSON.stringify({ error: "That was turned down before." }), { status: 400 });
  fireEvent.click(rules.getByRole("button", { name: "Retire: Use British spelling" }));
  fireEvent.change(rules.getByLabelText("Why retire: Use British spelling"), { target: { value: "Covered by the style guide" } });
  fireEvent.click(rules.getByRole("button", { name: "Propose" }));
  expect(said(await rules.findByRole("alert"))).toBe("That was turned down before.");
  expect(posts.at(-1)).toEqual({ path: "/api/rules/propose", body: { change: "retire", rules: ["r_scribe1"], reason: "Covered by the style guide" } });
  fireEvent.click(rules.getByRole("button", { name: "Cancel" }));
  expect(rules.getByRole("button", { name: "Reword: Use British spelling" })).toBeTruthy();
});

test("about you is yours to write, whole, and has parity with other places", async () => {
  const refresh = vi.fn();
  render(<MemoryLines S={state()} refresh={refresh} />);
  const region = within(screen.getByRole("region", { name: "About you" }));
  const box = screen.getByLabelText("About you", { selector: "textarea" }) as HTMLTextAreaElement;
  expect(box.value).toBe("Call it Mira.\n- 2026-03-01 Eastern time"); // as written, the free-form line too
  // Bullet lines in About you can also be made into a camp-wide rule.
  fireEvent.click(region.getByRole("button", { name: "Make a rule: Eastern time" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(posts.at(-1)).toEqual({ path: "/api/rules/from-note", body: { where: "about", line: "Eastern time" } });
  const save = region.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(box, { target: { value: box.value + "\n- Lead with the answer" } });
  fireEvent.click(save);
  expect((await screen.findByText("Saved. The crew starts with it from their next run.")).getAttribute("role")).toBe("status");
  expect(posts.at(-1)).toEqual({ path: "/api/memory/about", body: { text: "Call it Mira.\n- 2026-03-01 Eastern time\n- Lead with the answer" } });
});

test("about you shows overflow warning, Tidy, and Find duplicates when full enough", async () => {
  const refresh = vi.fn();
  const base = state();
  const bigAbout = {
    ...base.memory[0],
    size: 2800,
    unloaded: 2,
    lines: [
      { text: "Line one", date: "2026-01-01", loaded: false },
      { text: "Line two", date: "2026-01-02", loaded: false },
      { text: "Line three", date: "2026-01-03", loaded: true },
      { text: "Line four", date: "2026-01-04", loaded: true },
    ],
  };
  render(<MemoryLines S={{ ...base, memory: [bigAbout, ...base.memory.slice(1)] }} refresh={refresh} />);
  const region = within(screen.getByRole("region", { name: "About you" }));
  expect(region.getByRole("status").textContent).toMatch(/^The oldest 2 lines no longer fit in a prompt/);
  fireEvent.click(region.getByRole("button", { name: "Tidy…" }));
  await waitFor(() => expect(posts.at(-1)).toEqual({ path: "/api/memory/tidy", body: { where: "about" } }));
  answer = () => new Response(JSON.stringify({ where: "about", calls: 1, paused: false, groups: 0, found: { rule: 0, merge: 0, drop: 0 }, proposed: { rule: 0, merge: 0, drop: 0 }, applied: 0, held: 0, asking: 0, ids: [], skipped: { covered: 0, dismissed: 0, waiting: 0, apart: 0, weak: 0, retired: 0, notOne: 0, facts: 0, said: 0, failed: 0, lossy: 0, held: 0, left: 0 } }));
  fireEvent.click(region.getByRole("button", { name: "Find duplicates" }));
  expect((await region.findByRole("status", { name: "What Find duplicates found" })).textContent).toBe("Nothing to merge.");
  expect(posts.at(-1)).toEqual({ path: "/api/rules/find", body: { where: "about" } });
});

test("inline note edit updates one note in place and shows errors on refusal", async () => {
  const refresh = vi.fn();
  render(<MemoryLines S={state()} refresh={refresh} />);
  const place = within(screen.getByRole("region", { name: "Scribe's memory" }));
  fireEvent.click(place.getByRole("button", { name: "Edit: Headings in sentence case" }));
  const field = place.getByLabelText("Edit note: Headings in sentence case") as HTMLTextAreaElement;
  expect(field.value).toBe("Headings in sentence case");
  const saveBtn = place.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(saveBtn.disabled).toBe(true);
  fireEvent.change(field, { target: { value: "Use sentence case for all headings" } });
  expect(saveBtn.disabled).toBe(false);
  fireEvent.click(saveBtn);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(posts.at(-1)).toEqual({ path: "/api/memory/edit", body: { where: "agent:scribe", line: "Headings in sentence case", text: "Use sentence case for all headings" } });

  // Refusal shows inline alert and keeps the edit box open until canceled.
  answer = () => new Response(JSON.stringify({ error: "A note is one line." }), { status: 400 });
  fireEvent.click(place.getByRole("button", { name: "Edit: No emoji in headings" }));
  fireEvent.change(place.getByLabelText("Edit note: No emoji in headings"), { target: { value: "Line 1\nLine 2" } });
  fireEvent.click(place.getByRole("button", { name: "Save" }));
  expect(said(await place.findByRole("alert"))).toBe("A note is one line.");
  fireEvent.click(place.getByRole("button", { name: "Cancel" }));
  expect(place.queryByLabelText("Edit note: No emoji in headings")).toBeNull();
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
  render(<MemoryLines S={state([tidy, keep])} refresh={vi.fn()} where="agent:scribe" />);
  expect(screen.getByRole("region", { name: "Scribe's memory" })).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "Waiting for you" })).getByRole("heading").textContent).toBe("Waiting for you 1"); // the tidy of Scribe's, not the one about you
  expect(screen.queryByRole("region", { name: "About you" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Scout's memory" })).toBeNull();
  cleanup();
  render(<MemoryLines S={state()} refresh={vi.fn()} where="agent:scout" />);
  expect(screen.getByRole("region", { name: "Scout's memory" })).toBeTruthy();
});

test("Find duplicates: looks in that place now, says so while it runs, and says in a line what it found and where it went", async () => {
  const refresh = vi.fn();
  const report = (more: object = {}) => ({ where: "agent:scribe", calls: 1, paused: false, groups: 0, found: { rule: 0, merge: 0, drop: 0 }, proposed: { rule: 0, merge: 0, drop: 0 },
    applied: 0, held: 0, asking: 0, ids: [], skipped: { covered: 0, dismissed: 0, waiting: 0, apart: 0, weak: 0, retired: 0, notOne: 0, facts: 0, said: 0, failed: 0, lossy: 0, held: 0, left: 0 }, ...more });
  let reply: (v: Response) => void = () => {};
  answer = () => new Response(JSON.stringify(report({ groups: 2, found: { rule: 1, merge: 1, drop: 0 }, proposed: { rule: 1, merge: 1, drop: 0 }, asking: 2, ids: ["p1", "p2"] })));
  vi.stubGlobal("fetch", vi.fn((path: string, init?: RequestInit) => { posts.push({ path, body: JSON.parse(String(init?.body ?? "{}")) }); return new Promise<Response>((r) => { reply = r; }); }));
  render(<MemoryLines S={state()} refresh={refresh} />);
  const place = within(screen.getByRole("region", { name: "Scribe's memory" }));
  fireEvent.click(place.getByRole("button", { name: "Find duplicates" }));
  const looking = place.getByRole("button", { name: "Looking…" }) as HTMLButtonElement;
  expect(looking.disabled).toBe(true);
  expect(posts.at(-1)).toEqual({ path: "/api/rules/find", body: { where: "agent:scribe" } });
  reply(answer("/api/rules/find"));
  expect((await place.findByText(/^Found 2/)).textContent).toBe("Found 2 groups: 1 merge and 1 rule waiting in the Inbox.");
  expect((place.getByRole("button", { name: "Find duplicates" }) as HTMLButtonElement).disabled).toBe(false);
  expect(refresh).toHaveBeenCalledTimes(1);

  // Nothing alike; made on its own; already waiting and calls left over; the usage limit used up; an error.
  vi.stubGlobal("fetch", vi.fn(async () => answer("/api/rules/find")));
  const press = async (r: object) => {
    answer = () => new Response(JSON.stringify(r));
    fireEvent.click(place.getByRole("button", { name: "Find duplicates" }));
    await waitFor(() => expect((place.getByRole("button", { name: "Find duplicates" }) as HTMLButtonElement).disabled).toBe(false));
    return place.getByRole("status", { name: "What Find duplicates found" }).textContent;
  };
  expect(await press(report())).toBe("Nothing to merge.");
  expect(await press(report({ groups: 1, found: { rule: 0, merge: 1, drop: 0 }, proposed: { rule: 0, merge: 1, drop: 0 }, applied: 1, ids: ["a1"] })))
    .toBe("Found 1 group: 1 merge, made on its own (undo it within 7 days).");
  expect(await press(report({ groups: 3, skipped: { ...report().skipped, waiting: 1, apart: 1, left: 1 } })))
    .toBe("Found 3 groups, nothing new to propose: 1 already waiting in the Inbox and 1 not about one thing. 1 more group waits for another press.");
  expect(await press(report({ groups: 2, paused: true, calls: 0, skipped: { ...report().skipped, left: 2 } }))).toMatch(/^Found 2 groups, but your usage limit is used up/);
  answer = () => new Response(JSON.stringify({ error: "Already looking for duplicates in this place." }), { status: 400 });
  fireEvent.click(place.getByRole("button", { name: "Find duplicates" }));
  expect(said(await place.findByRole("alert"))).toBe("Already looking for duplicates in this place.");
  expect(place.queryByRole("status", { name: "What Find duplicates found" })).toBeNull();
  // A memory with fewer than two notes has nothing to compare.
  expect(within(screen.getByRole("region", { name: "Scout's memory" })).queryByRole("button", { name: "Find duplicates" })).toBeNull();
});
