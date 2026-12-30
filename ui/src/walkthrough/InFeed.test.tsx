// The Walkthrough in a run's card (InFeed.tsx, walked.ts): the Walk through button asks for one and
// its card appears under that run, at once and again after a reload, from the conversation's record.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Walked, WalkStatus } from "../../../src/shared/walkthrough.ts";
import { StatusLine } from "../components/StatusLine.tsx";
import { forgetSends } from "../services/sendonce.service.ts";
import { WalkButton, WalkCards } from "./InFeed.tsx";
import { SMALL, status } from "./walkthrough.fixtures.ts";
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
const Run = ({ id }: { id: string }) => <section aria-label={id}><WalkButton thread="c1" after={id} at={AT} /><WalkCards thread="c1" after={id} /></section>;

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
