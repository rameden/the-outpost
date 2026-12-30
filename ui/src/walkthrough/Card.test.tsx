// A walkthrough's card in the conversation (Card.tsx): what a small change and a larger one show,
// and what the card says plainly of each state a walkthrough can be in.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { WalkStatus } from "../../../src/shared/walkthrough.ts";
import { WALK_CHANGED } from "../services/bus.service.ts";
import { forgetSends } from "../services/sendonce.service.ts";
import { Button } from "../parts/parts.tsx";
import { Card } from "./Card.tsx";
import { LARGE, SMALL, status } from "./walkthrough.fixtures.ts";
import { forgetWalkedForTests } from "./walked.ts";
import { forgetWalksForTests as forgetStands } from "./walks.ts";

const forgetWalksForTests = () => { forgetWalkedForTests(); forgetStands(); };

const AT = { link: "web", path: "/r/web-tally" };
const GET = "/api/walkthrough?link=web&path=%2Fr%2Fweb-tally";
const calls: { url: string; body?: any }[] = [];
let now: WalkStatus | { refuse: number; error: string };
let after: WalkStatus | null = null; // what a POST leaves the branch at
beforeEach(() => {
  calls.length = 0; after = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    if (body && after) now = after;
    if ("refuse" in now) return new Response(JSON.stringify({ error: now.error }), { status: now.refuse });
    return new Response(JSON.stringify(body ? (body.action === "stop" ? { ok: true } : { ok: true, ...now }) : now));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetWalksForTests(); forgetSends(); });

const posts = () => calls.filter((c) => c.body).map((c) => c.body);
const show = async (s: typeof now) => { now = s; render(<Card at={AT} branch="by-step" />); await act(async () => {}); };
// The camp says a walkthrough changed (a build started or ended): the card reads where it stands again.
const changed = async (s: WalkStatus) => { now = s; await act(async () => { window.dispatchEvent(new Event(WALK_CHANGED)); }); };
const head = (commit: string) => commit.repeat(40);

test("a small change: its map, what changed and where, what to watch for, a line to say, and the answer behind a press", async () => {
  await show(status(SMALL));
  expect(calls.map((c) => c.url)).toEqual([GET]);
  expect(screen.getByRole("heading", { name: /The tally counts by a step/ })).toBeTruthy();
  // The small map: a star for each piece, the tests folded, the caller hollow, and a line for each use.
  const map = screen.getByRole("img", { name: "A map of the change: 6 changed pieces and 4 lines between what uses what" });
  expect([...map.querySelectorAll("g.walk-at > text")].map((t) => t.textContent)).toEqual(["STEP", "tally()", "report()", "imports", "2 tests", "main()"]);
  expect(map.querySelectorAll("circle.walk-star--new")).toHaveLength(4); // STEP, and the fold's three small stars
  expect(map.querySelectorAll("circle.walk-star--changed")).toHaveLength(3);
  expect(map.querySelectorAll("circle.walk-caller")).toHaveLength(1);
  expect([map.querySelectorAll("path.walk-line").length, map.querySelectorAll("path.walk-line--soft").length]).toEqual([4, 1]);
  expect(map.querySelector("animate, animateTransform, animateMotion")).toBeNull(); // nothing moves
  expect(within(screen.getByLabelText("What the marks mean")).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["New", "Changed", "Folded: tests, or types and imports", "Uses it, unchanged"]);
  // The pieces, each with its file and line.
  const rows = within(screen.getByLabelText("What changed, and where")).getAllByRole("listitem").map((li) => li.textContent);
  expect(rows).toEqual(["STEPsrc/tally.ts:4new · +1 −0", "tally()src/tally.ts:6+3 −1", "report()src/report.ts:10+2 −2", "importssrc/tally.ts:1+1 −0", "2 testssrc/tally.test.ts:8+11 −0"]);
  // The words, with the names they mark set as code.
  const words = screen.getByText(/now adds/).closest("p")!;
  expect(words.textContent).toBe("tally() now adds STEP where it added one, and report() prints the step beside the count.");
  expect([...words.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["tally()", "report()"]);
  expect(within(screen.getByText("Watch for").parentElement!).getAllByRole("listitem")).toHaveLength(2);
  expect([...screen.getByText(/even when it is 1/).querySelectorAll("code")].map((c) => c.textContent)).toEqual(["report()", "STEP"]);
  expect(screen.getByText("The tally goes up by a step you can set, and the report says which.")).toBeTruthy();
  // The check question's answer is there once it's pressed for.
  const q = screen.getByRole("button", { name: "What does tally() add when STEP is 1?" });
  expect(q.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByText("One, as it did before.").closest("[hidden]")).toBeTruthy();
  fireEvent.click(q);
  expect(screen.getByText("One, as it did before.").closest("[hidden]")).toBeNull();
  // Always: whose words these are. And nothing it has no cause to say.
  expect(screen.getByText("A model's reading of the diff. The names are checked against the change; the sentences aren't.")).toBeTruthy();
  expect(screen.getByText(/^by-step at bbbbbbb · Built 12\/29\/2026/).textContent).toContain("haiku-5-5 · 1 stop · 3 files, +18 −3");
  for (const not of [/Not checked/, /Behind the branch/, /uncommitted/, /Not in a stop/]) expect(screen.queryByText(not)).toBeNull();
  expect(screen.queryByRole("button", { name: /Build it/ })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull(); // the card is the whole of it until the map is asked for
});

test("Open the map, on a small card and a larger one, opens the full-screen page over everything, and the card stays as the record", async () => {
  for (const [w, title] of [[SMALL, /The tally counts by a step/], [LARGE, /Rigs hold their level and end at once/]] as const) {
    await show(status(w));
    expect(screen.queryByRole("dialog")).toBeNull(); // a card that's only shown opens nothing by itself
    fireEvent.click(screen.getByRole("button", { name: "Open the map" }));
    const page = await screen.findByRole("dialog", { name: `Walkthrough of ${w.branch}: the change as a map, stop by stop` });
    expect(page.parentElement).toBe(document.body);
    expect(within(page).getByRole("group", { name: /^The map of the change/ })).toBeTruthy();
    expect(within(page).getByRole("complementary", { name: `Stop 1 of ${w.stops.length}` })).toBeTruthy();
    expect(calls.map((c) => c.url)).toEqual([GET]); // the page reads what the card read: nothing is asked for twice
    fireEvent.keyDown(document.body, { key: "Escape" });
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    cleanup(); forgetWalksForTests(); calls.length = 0;
  }
});

test("the next step the card was handed is on its page, and not on the card", async () => {
  now = status(LARGE);
  render(<Card at={AT} branch="steady-rigs" step={<Button variant="primary">Push</Button>} />);
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "Push" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open the map" }));
  expect(within(await screen.findByRole("dialog")).getByRole("button", { name: "Push" })).toBeTruthy();
});

test("while it's built, failed or not there, there's no map to open", async () => {
  await show(status(undefined, { state: "building" }));
  expect(screen.queryByRole("button", { name: "Open the map" })).toBeNull();
  await changed(status(undefined, { error: "The model's answer wasn't stops." }));
  expect(screen.queryByRole("button", { name: "Open the map" })).toBeNull();
  await changed(status(SMALL));
  expect(screen.getByRole("button", { name: "Open the map" })).toBeTruthy();
});

test("a larger change: its stops in order, each with its title and its line to say, opening to its words; then what's in no stop", async () => {
  await show(status(LARGE));
  expect(screen.queryByRole("img")).toBeNull(); // its map is the full-screen page
  expect(screen.getByRole("list", { name: "The stops, in order" }).children).toHaveLength(2);
  const first = screen.getByRole("button", { name: /1\. Rigs stand on levelled ground/ }), second = screen.getByRole("button", { name: /2\. Over at once when there's no room/ });
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(first.textContent).toContain("The rigs remember how high the ground was when they were levelled.");
  expect(first.textContent).toContain("9 pieces");
  expect(second.textContent).toContain("A scene with no room is over at once.");
  expect(second.textContent).toContain("4 pieces");
  expect(first.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(first);
  const open = document.getElementById(first.getAttribute("aria-controls")!)!;
  expect(open.hidden).toBe(false);
  expect(within(open).getByText(/work their base out from/).textContent).toContain("CatapultScene() and GhostTrainScene() work their base out from depthAt()");
  expect(within(open).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["The base leans on depthAt(), which the change didn't touch.", "oldLevel() is gone: nothing may still call it."]);
  expect(within(open).getByRole("button", { name: "What does arm() hang from?" }).getAttribute("aria-expanded")).toBe("false");
  expect(within(open).queryByText("A line to say")).toBeNull(); // it's in the stop's heading already
  // The second stop has nothing to watch for, and says nothing about that.
  fireEvent.click(second);
  expect(within(document.getElementById(second.getAttribute("aria-controls")!)!).queryByText("Watch for")).toBeNull();
  const rest = screen.getByText("Not in a stop").parentElement!;
  expect(within(rest).getByRole("listitem").textContent).toBe("package-lock.json: A lock file, rewritten by the install.");
  expect(screen.getByText(/^steady-rigs at bbbbbbb/).textContent).toContain("2 stops · 6 files, +63 −16");
});

test("a change small enough for a card that came back with two stops is shown as stops", async () => {
  await show(status({ ...SMALL, size: "page", stops: [{ ...SMALL.stops[0], edits: SMALL.stops[0].edits.slice(0, 3) }, { ...SMALL.stops[0], title: "And its report", edits: SMALL.stops[0].edits.slice(3) }] }));
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("button", { name: /1\. Counting by a step/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /2\. And its report/ })).toBeTruthy();
});

test("while it's built it says so and can be stopped, and it shows what came of it when the camp says it's done", async () => {
  await show(status(undefined, { state: "building" }));
  expect(screen.getByRole("status").textContent).toContain("Reading the change and writing its stops, for bbbbbbb");
  expect(screen.getByText("by-step")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  await act(async () => {});
  expect(posts()).toEqual([{ ...AT, action: "stop" }]);
  expect(calls.filter((c) => !c.body)).toHaveLength(1); // nothing is asked on a timer
  await changed(status(SMALL));
  expect(calls.filter((c) => !c.body)).toHaveLength(2);
  expect(screen.getByRole("heading", { name: /The tally counts by a step/ })).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

test("a build that came to nothing says why, and can be tried again", async () => {
  await show(status(undefined, { state: "failed", error: "The model declined to write this walkthrough's stops." }));
  expect(screen.getByText("The walkthrough wasn't built.")).toBeTruthy();
  expect(screen.getByText("The model declined to write this walkthrough's stops.")).toBeTruthy();
  after = status(undefined, { state: "building" });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("status")).toBeTruthy();
  expect(posts()).toEqual([AT]);
});

test("stops that failed the check are shown as they came, said to be unchecked, with what the check found", async () => {
  const failed = ['Stop 1 ("Counting by a step") names shout, which the facts don\'t have as a piece, a hub or a caller.', "1 edit in src/report.ts is in no stop, and the file isn't on the notInStop list: src/report.ts#report (line 10)."];
  await show(status({ ...SMALL, checked: false, failed }));
  expect(screen.getByText("Not checked.")).toBeTruthy();
  expect(screen.getByText(/didn't pass the check against the diff, so they're shown as they came/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "What the check found (2)" }));
  expect(failed.every((f) => screen.getByText(f))).toBe(true);
  expect(screen.getByRole("img")).toBeTruthy(); // the walkthrough itself is still there to read
  after = status(SMALL, { state: "building" });
  fireEvent.click(screen.getByRole("button", { name: "Build it again" }));
  await act(async () => {});
  expect(posts()).toEqual([{ ...AT, again: true }]); // anew, although this commit has one kept
});

test("a walkthrough that passed on the model's second answer says so, quietly, and one that passed first time doesn't", async () => {
  await show(status(SMALL));
  expect(screen.queryByText(/second answer/)).toBeNull();
  cleanup(); forgetWalksForTests();
  await show(status({ ...SMALL, took: { ...SMALL.took, asks: 2, firstFailed: ["Stop 1 has no line to say.", "Stop 1 names shout, which the facts don't have as a piece, a hub or a caller."] } }));
  expect(screen.getByText("This is the model's second answer: its first failed the check on 2 points.")).toBeTruthy();
  expect(screen.queryByText("Not checked.")).toBeNull();
});

test("behind the branch's head it says which commit it explains, and builds for the newest while the earlier one stays to read", async () => {
  await show(status(SMALL, { behind: true, head: head("c") }));
  const says = screen.getByText("Behind the branch.").closest(".pc-banner")!;
  expect(says.textContent).toContain("This explains bbbbbbb. by-step is at ccccccc now, and what was committed since isn't in it.");
  after = status(SMALL, { state: "building", behind: true, head: head("c") });
  fireEvent.click(within(says as HTMLElement).getByRole("button", { name: "Build it again" }));
  expect((await screen.findByRole("status")).textContent).toContain("Building it again for ccccccc, the branch's newest commit");
  expect(posts()).toEqual([AT]); // for the head it's at now: not `again`
  expect(screen.queryByText("Behind the branch.")).toBeNull();
  expect(screen.getByRole("img")).toBeTruthy();
  // That build came to nothing: the earlier one is still shown, with why.
  await changed(status(SMALL, { behind: true, head: head("c"), error: "It was stopped before it was built." }));
  expect(screen.getByText("Building it again came to nothing.").closest(".pc-banner")!.textContent).toContain("It was stopped before it was built.");
  expect(screen.getByText("Behind the branch.")).toBeTruthy();
});

test("uncommitted edits aren't in it, and it says how many files", async () => {
  await show(status(SMALL, { uncommitted: 3 }));
  expect(screen.getByText("3 uncommitted files aren't in it: a walkthrough explains what's committed.")).toBeTruthy();
  cleanup(); forgetWalksForTests();
  await show(status(SMALL, { uncommitted: 1 }));
  expect(screen.getByText("1 uncommitted file isn't in it: a walkthrough explains what's committed.")).toBeTruthy();
});

test("with none kept it offers to build one, and a folder the camp can't answer for says why", async () => {
  await show(status(undefined));
  expect(screen.getByText("No walkthrough of by-step is kept for bbbbbbb.")).toBeTruthy();
  after = status(undefined, { state: "building" });
  fireEvent.click(screen.getByRole("button", { name: "Build it" }));
  expect(await screen.findByRole("status")).toBeTruthy();
  cleanup(); forgetWalksForTests(); after = null;

  await show({ refuse: 404, error: "/r/web-tally isn't a worktree of links/web." });
  expect(screen.getByText("/r/web-tally isn't a worktree of links/web.")).toBeTruthy();
  now = status(SMALL);
  fireEvent.click(screen.getByRole("button", { name: "Look again" }));
  expect(await screen.findByRole("heading", { name: /The tally counts by a step/ })).toBeTruthy();
});
