// The Walkthrough in a run's card (InFeed.tsx, walked.ts): the Walk through button asks for one and
// its card appears under that run, at once and again after a reload, from the conversation's record.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Walked, WalkStatus } from "../../../src/shared/walkthrough.ts";
import { StatusLine } from "../components/StatusLine.tsx";
import { WALK_CHANGED } from "../services/bus.service.ts";
import { forgetSends } from "../services/sendonce.service.ts";
import { Button, TextArea } from "../parts/parts.tsx";
import { WalkButtons, WalkCards } from "./InFeed.tsx";
import { LARGE, SMALL, status } from "./walkthrough.fixtures.ts";
import { forgetWalkedForTests, knownWalks, walkThrough } from "./walked.ts";
import { forgetWalksForTests as forgetStands } from "./walks.ts";

const forgetWalksForTests = () => { forgetWalkedForTests(); forgetStands(); };

const AT = { link: "web", path: "/r/web-tally" };
const WALK: Walked = { ...AT, branch: "by-step", after: "run2" };
const calls: { url: string; body?: any }[] = [];
let now: WalkStatus;
let refuse: string | null = null;
beforeEach(() => {
  calls.length = 0; refuse = null; now = status(SMALL);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (body && refuse) return new Response(JSON.stringify({ error: refuse }), { status: 409 });
    return new Response(JSON.stringify(body ? { ok: true, ...now, walk: { link: body.link ?? AT.link, path: body.path ?? AT.path, branch: now.branch, after: body.after ?? "run2" } } : now));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetWalksForTests(); forgetSends(); });

const posts = () => calls.filter((c) => c.body).map((c) => c.body);
const Run = ({ id }: { id: string }) => <section aria-label={id}><WalkButtons thread="c1" after={id} of={[{ ...AT, branch: "by-step" }]} /><WalkCards thread="c1" after={id} /></section>;

test("Walk through asks for the branch's walkthrough once, and its card appears under that run", async () => {
  render(<><Run id="run1" /><Run id="run2" /></>);
  expect(screen.queryByRole("heading")).toBeNull();
  expect(calls).toEqual([]); // nothing is read for a run nobody asked about
  const [, second] = screen.getAllByRole("button", { name: "Walk through" });
  fireEvent.click(second);
  expect((await screen.findByRole("heading", { name: /The tally counts by a step/ })).closest("section[aria-label]")!.getAttribute("aria-label")).toBe("run2");
  expect(posts()).toEqual([{ thread: "c1", after: "run2", ...AT }]);
  expect(calls.filter((c) => !c.body)).toEqual([]); // the answer to the ask is where it stands: nothing is read twice
  // The button under that run has done its work; the one under the other run is still there.
  expect(screen.getAllByRole("button", { name: "Walk through" })).toHaveLength(1);
  expect(screen.getByLabelText("run1").querySelector("button")!.textContent).toBe("Walk through");
});

test("with several branches each has its own button that names its folder, and one asked for leaves the others", async () => {
  const of = [{ ...AT, branch: "by-step" }, { link: "api", path: "/r/api-1", branch: "limits" }, { link: "api", path: "/r/api-2", branch: "docs" }];
  render(<WalkButtons thread="c1" after="run2" of={of} />);
  const words = () => screen.getAllByRole("button").map((b) => b.textContent);
  expect(words()).toEqual(["Walk through web", "Walk through api (limits)", "Walk through api (docs)"]);
  fireEvent.click(screen.getByRole("button", { name: "Walk through web" }));
  await vi.waitFor(() => expect(words()).toEqual(["Walk through api (limits)", "Walk through api (docs)"]));
  expect(posts()).toEqual([{ thread: "c1", after: "run2", ...AT }]);
});

test("after a reload the card is there again, from the conversation's record, and reads where the walkthrough stands", async () => {
  render(<Run id="run2" />);
  await act(async () => { knownWalks([{ id: "c1", walks: [WALK] }, { id: "c2" }]); });
  expect(await screen.findByRole("heading", { name: /The tally counts by a step/ })).toBeTruthy();
  expect(calls.map((c) => c.url)).toEqual(["/api/walkthrough?link=web&path=%2Fr%2Fweb-tally"]);
  expect(screen.queryByRole("button", { name: "Walk through" })).toBeNull();
  // The same history read again changes nothing; asked for under a later run, the card moves there.
  await act(async () => { knownWalks([{ id: "c1", walks: [{ ...WALK }] }]); });
  expect(calls).toHaveLength(1);
  await act(async () => { knownWalks([{ id: "c1", walks: [{ ...WALK, after: "run3" }] }]); });
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.getByRole("button", { name: "Walk through" })).toBeTruthy();
});

test("/walkthrough names only the conversation: the camp says which folder, and the card goes under the run it answers with", async () => {
  render(<><Run id="run2" /><StatusLine /></>);
  await act(async () => { await walkThrough({ thread: "c1" }); });
  expect(posts()).toEqual([{ thread: "c1" }]);
  expect(await screen.findByRole("heading", { name: /The tally counts by a step/ })).toBeTruthy();
  // What was asked for here stays until the history has it too, and then the history's is the one shown.
  await act(async () => { knownWalks([{ id: "c1" }]); });
  expect(screen.getByRole("heading", { name: /The tally counts by a step/ })).toBeTruthy();
  await act(async () => { knownWalks([{ id: "c1", walks: [WALK] }]); });
  expect(screen.getAllByRole("heading", { name: /The tally counts by a step/ })).toHaveLength(1);
});

test("a branch that can't be walked through says why, and the button stays", async () => {
  refuse = "by-step has no commits of its own yet, so there's nothing to walk through.";
  render(<><Run id="run2" /><StatusLine /></>);
  fireEvent.click(screen.getByRole("button", { name: "Walk through" }));
  expect(await screen.findByText(refuse)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Walk through" })).toBeTruthy();
  expect(screen.queryByRole("heading")).toBeNull();
});

test("a larger change asked for here opens its map once it's ready, and a small one stays a card", async () => {
  now = status(LARGE);
  render(<Run id="run2" />);
  fireEvent.click(screen.getByRole("button", { name: "Walk through" }));
  const page = await screen.findByRole("dialog", { name: /^Walkthrough of steady-rigs/ });
  expect(page.textContent).toContain("Stop 1 of 2");
  // Closed, it's the card that's left, and it doesn't open again by itself.
  fireEvent.keyDown(document.body, { key: "Escape" });
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "Open the map" })).toBeTruthy();
  cleanup(); forgetWalksForTests(); forgetSends();

  now = status(SMALL);
  render(<Run id="run2" />);
  fireEvent.click(screen.getByRole("button", { name: "Walk through" }));
  expect(await screen.findByRole("heading", { name: /The tally counts by a step/ })).toBeTruthy();
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("it opens once it's built, however long that took, and not over what you're typing", async () => {
  // Asked: the camp is building it. Done, the camp says so, and the map opens.
  now = status(undefined, { state: "building", branch: "steady-rigs" });
  render(<><Run id="run2" /><TextArea aria-label="Message" defaultValue="" /></>);
  fireEvent.click(screen.getByRole("button", { name: "Walk through" }));
  expect(await screen.findByRole("status")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  now = status(LARGE);
  await act(async () => { window.dispatchEvent(new Event(WALK_CHANGED)); });
  expect(await screen.findByRole("dialog", { name: /^Walkthrough of steady-rigs/ })).toBeTruthy();
  cleanup(); forgetWalksForTests(); forgetSends();

  // Part-way through a message when it's ready: the card is there, and the map waits to be opened.
  now = status(undefined, { state: "building", branch: "steady-rigs" });
  render(<><Run id="run2" /><TextArea aria-label="Message" defaultValue="" /></>);
  fireEvent.click(screen.getByRole("button", { name: "Walk through" }));
  await screen.findByRole("status");
  const box = screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  box.focus(); fireEvent.change(box, { target: { value: "and one more thing" } });
  now = status(LARGE);
  await act(async () => { window.dispatchEvent(new Event(WALK_CHANGED)); });
  expect(await screen.findByRole("button", { name: "Open the map" })).toBeTruthy();
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a card that's there after a reload doesn't open its map: only one asked for in this page does", async () => {
  now = status(LARGE);
  knownWalks([{ id: "c1", walks: [{ ...WALK, branch: "steady-rigs" }] }]);
  render(<Run id="run2" />);
  expect(await screen.findByRole("button", { name: "Open the map" })).toBeTruthy();
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the run's next step goes to the card of the folder it's for, and from there onto its page", async () => {
  now = status(LARGE);
  knownWalks([{ id: "c1", walks: [{ ...WALK, branch: "steady-rigs" }] }]);
  const push = <Button variant="primary">Push</Button>;
  const { rerender } = render(<WalkCards thread="c1" after="run2" step={{ at: AT, button: push }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Open the map" }));
  expect((await screen.findByRole("dialog")).querySelector(".walk-top")!.textContent).toContain("Push");
  // A step for another folder, or none (the conversation moved on), isn't on this walkthrough's page.
  for (const other of [{ link: "web", path: "/r/elsewhere" }, { link: "api", path: AT.path }]) {
    rerender(<WalkCards thread="c1" after="run2" step={{ at: other, button: push }} />);
    expect(screen.getByRole("dialog").querySelector(".walk-top")!.textContent).not.toContain("Push");
  }
  rerender(<WalkCards thread="c1" after="run2" step={false} />);
  expect(screen.getByRole("dialog").querySelector(".walk-top")!.textContent).not.toContain("Push");
});

test("it doesn't open on an earlier commit's walkthrough while the one asked for is built, and opens when that's here", async () => {
  now = status(LARGE, { state: "building", behind: true, head: "c".repeat(40) });
  render(<Run id="run2" />);
  fireEvent.click(screen.getByRole("button", { name: "Walk through" }));
  expect(await screen.findByRole("button", { name: "Open the map" })).toBeTruthy(); // the earlier one is there to read
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
  now = status({ ...LARGE, id: "walk-c", head: "c".repeat(40) });
  await act(async () => { window.dispatchEvent(new Event(WALK_CHANGED)); });
  expect((await screen.findByRole("dialog", { name: /^Walkthrough of steady-rigs/ })).textContent).toContain("steady-rigs at ccccccc");
});

test("it doesn't open over another dialog, and a small walkthrough uses the ask up: one built again larger doesn't open unasked", async () => {
  now = status(LARGE);
  const { unmount } = render(<><Run id="run2" /><div role="dialog" aria-label="Settings" /></>);
  fireEvent.click(screen.getByRole("button", { name: "Walk through" }));
  expect(await screen.findByRole("button", { name: "Open the map" })).toBeTruthy();
  await act(async () => {});
  expect(screen.getAllByRole("dialog")).toHaveLength(1); // only the one that was there
  unmount(); forgetWalksForTests(); forgetSends();

  now = status(SMALL);
  render(<Run id="run2" />);
  fireEvent.click(screen.getByRole("button", { name: "Walk through" }));
  expect(await screen.findByRole("heading", { name: /The tally counts by a step/ })).toBeTruthy();
  now = status({ ...LARGE, branch: "by-step" });
  await act(async () => { window.dispatchEvent(new Event(WALK_CHANGED)); });
  expect(await screen.findByRole("heading", { name: /Rigs hold their level/ })).toBeTruthy();
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
});
