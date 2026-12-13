// The findings dock over the message box: a conversation's review findings you haven't dealt with,
// grouped by review; tick to send, untick and dismiss; sent ones stay marked while work goes on.
// And what the "new messages" button reads from the feed: who said what since you scrolled up.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyFeed, type FeedNode, type FeedState } from "./reducer.ts";
import type { FeedStore } from "./store.ts";
import { FindingsDock } from "./FindingsDock.tsx";
import { arrivals, findingsIn, findingsNow, messageIds, reviewsIn } from "./findingsDock.ts";
import { Findings, type Finding } from "./Findings.tsx";
import { FindingsNow } from "./context/FindingsNow.tsx";
import { handledNow, markFindings, reloadHandled } from "../stores/findings.store.ts";
import { hear, type Ask } from "../services/bus.service.ts";

const block = (list: object[]) => "Here's the review.\n\n```findings\n" + JSON.stringify(list) + "\n```\n";
const warden = [
  { severity: "should", file: "a.ts", line: 3, title: "Leaks store errors", detail: "" },
  { severity: "blocker", file: "b.ts", line: 9, title: "Rejects report.doc.v2.pdf", detail: "" },
  { severity: "nit", file: "c.ts", title: "Typo in a comment", detail: "" },
];
const pilot = [{ severity: "blocker", file: "d.ts", title: "Second upload skips the size check", detail: "" }];
const msg = (id: string, who: string, text: string, streaming = false): FeedNode => ({ kind: "msg", id, who, emoji: "🛡️", text, streaming });
const run = (expId: string, nodes: FeedNode[], ended = false): FeedNode =>
  ({ kind: "exp", id: `x-${expId}`, expId, task: "Fix it", source: "user", followUp: false, thread: "t1", attachments: [], time: "", nodes,
    end: ended ? { status: "done", seconds: 1, changed: 0, workspaces: {} } : null }) as FeedNode;
const storeOf = (items: FeedNode[], quests: FeedState["quests"] = []) => {
  const s = { ...emptyFeed, items, quests } as FeedState;
  return { getState: () => s, subscribe: () => () => {} } as unknown as FeedStore;
};
const view = { kind: "conversation", id: "t1" } as const;
const engineer = [{ id: "q1", expId: "r1", node: "q1", who: "Engineer", emoji: "🔧", brief: "", started: 0, line: "", waiting: false, last: 0 }];

let asks: Ask[] = [];
let unhear = () => {};
beforeEach(() => {
  localStorage.clear();
  reloadHandled();
  asks = [];
  unhear = hear((a) => { asks.push(a); if (a.do === "send") a.sent?.("now"); });
});
afterEach(() => { cleanup(); unhear(); vi.unstubAllGlobals(); });

test("findingsIn reads closed findings blocks, and reviewsIn skips messages still coming in", () => {
  expect(findingsIn(block(warden))?.map((f) => f.severity)).toEqual(["blocker", "should", "nit"]);
  expect(findingsIn("no block here")).toBeNull();
  expect(findingsIn("```findings\n[{\"title\":\"x\"}]")).toBeNull(); // not closed yet
  const nodes = [run("r1", [msg("m1", "Warden", block(warden)), msg("m2", "Test Pilot", block(pilot), true)])];
  expect(reviewsIn(nodes).map((r) => r.who)).toEqual(["Warden"]);
});

test("arrivals says who spoke since, a review by its findings and must-fixes", () => {
  const before = [run("r1", [msg("m1", "Scout", "Found three call sites")])];
  const seen = messageIds(before);
  const after = [run("r1", [msg("m1", "Scout", "Found three call sites"), msg("m2", "Warden", block(warden)), msg("m3", "Scribe", "Draft is ready")])];
  expect(arrivals(after, seen)).toEqual([
    { who: "Warden", findings: 3, blockers: 1 },
    { who: "Scribe", findings: 0, blockers: 0 },
  ]);
});

test("lists open findings by review, must-fix first, and sends the ticked ones to whoever is working", () => {
  const store = storeOf([run("r1", [msg("m1", "Warden", block(warden)), msg("m2", "Test Pilot", block(pilot))])], engineer);
  render(<FindingsDock store={store} view={view} past={[]} />);
  expect(screen.getByText("4 open findings")).toBeTruthy();
  expect(screen.getByText("2 must fix")).toBeTruthy();
  expect(screen.getByText("1 should fix")).toBeTruthy(); // the small one isn't counted as one
  expect(screen.getByText("2 reviews")).toBeTruthy();
  const titles = screen.getAllByText(/Leaks|Rejects|Typo|Second upload/).map((el) => el.textContent);
  expect(titles).toEqual(["Rejects report.doc.v2.pdf", "Leaks store errors", "Typo in a comment", "Second upload skips the size check"]);
  // The small one starts unticked, as in the review itself.
  fireEvent.click(screen.getByRole("button", { name: "Send 3 to Engineer" }));
  const sent = asks.find((a) => a.do === "send");
  expect(sent && sent.do === "send" && sent.text).toContain("Rejects report.doc.v2.pdf");
  expect(sent && sent.do === "send" && sent.text).not.toContain("Typo in a comment");
  expect(Object.values(handledNow()).filter((h) => h === "sent")).toHaveLength(3);
  expect(screen.getAllByText("sent")).toHaveLength(3); // still running: they stay, marked
  expect(screen.getByText("1 open finding")).toBeTruthy();
});

test("Dismiss takes the unticked findings off the dock; with nothing left it's gone", () => {
  const store = storeOf([run("r1", [msg("m1", "Warden", block(warden))], true)]);
  const { container } = render(<FindingsDock store={store} view={view} past={[]} />);
  fireEvent.click(screen.getByLabelText("Include: Leaks store errors"));
  fireEvent.click(screen.getByRole("button", { name: "Dismiss 2 unticked" }));
  expect(screen.queryByText("Leaks store errors")).toBeNull();
  expect(screen.queryByText("Typo in a comment")).toBeNull();
  expect(screen.getByText("1 open finding")).toBeTruthy();
  // Sent once nothing is running: off the dock straight away, and the dock goes with it.
  fireEvent.click(screen.getByRole("button", { name: "Send 1 to the crew" }));
  expect(container.innerHTML).toBe("");
});

test("Dismiss with nothing unticked says what to do instead", () => {
  render(<FindingsDock store={storeOf([run("r1", [msg("m1", "Test Pilot", block(pilot))])])} view={view} past={[]} />);
  expect(screen.getByText("Test Pilot")).toBeTruthy(); // one review: named in the header
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.getByRole("status").textContent).toMatch(/Untick the findings/);
  expect(Object.keys(handledNow())).toHaveLength(0);
});

test("folds to its header line, remembered per conversation; nothing outside a conversation", () => {
  const store = storeOf([run("r1", [msg("m1", "Warden", block(warden))])]);
  const { unmount } = render(<FindingsDock store={store} view={view} past={[]} />);
  fireEvent.click(screen.getByRole("button", { name: /open findings/ }));
  expect(screen.queryByText("Leaks store errors")).toBeNull();
  unmount();
  render(<FindingsDock store={store} view={view} past={[]} />);
  expect(screen.queryByText("Leaks store errors")).toBeNull();
  cleanup();
  const { container } = render(<FindingsDock store={store} view={{ kind: "all" }} past={[]} />);
  expect(container.innerHTML).toBe("");
});

const quest = (id: string, who: string, brief: string, nodes: FeedNode[] = []): FeedNode =>
  ({ kind: "quest", id, who, emoji: "🔧", status: null, nodes, brief }) as FeedNode;

test("a review the crew handed on by itself is being fixed, not waiting on you, and gone once the work ends", () => {
  const handedOn = (ended: boolean) => [run("r1", [
    quest("q1", "Warden", "Review the upload change", [msg("m1", "Warden", block(warden))]),
    quest("q2", "Test Pilot", "Run the upload tests"), // someone else's work after it: doesn't count
    quest("q3", "Engineer", "The Warden reviewed your change. Fix these, in the same worktree…"),
  ], ended)];
  expect(reviewsIn(handedOn(false))[0].handedTo).toBe("Engineer");
  render(<FindingsDock store={storeOf(handedOn(false))} view={view} past={[]} />);
  expect(screen.getByText("3 being fixed")).toBeTruthy();
  expect(screen.getAllByText("with Engineer")).toHaveLength(3);
  expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
  cleanup();
  // Read back from history once it's all done: nothing left to show.
  const { container } = render(<FindingsDock store={storeOf([])} view={view} past={handedOn(true)} />);
  expect(container.innerHTML).toBe("");
});

test("findings a later request named (a fix request sent before the dock kept track) aren't open", () => {
  const asked = { ...run("r2", [], true), task: "Fix these review findings.\n\n1. [must fix] `b.ts:9` — Rejects report.doc.v2.pdf" } as FeedNode;
  const store = storeOf([run("r1", [msg("m1", "Warden", block(warden))], true), asked]);
  render(<FindingsDock store={store} view={view} past={[]} />);
  expect(screen.queryByText("Rejects report.doc.v2.pdf")).toBeNull();
  expect(screen.getByText("2 open findings")).toBeTruthy();
  expect(screen.getByText("Leaks store errors")).toBeTruthy();
});

const steer = (id: string, text: string): FeedNode => ({ kind: "steer", id, text });
const fixer = (id: string, status: string | null): FeedNode => ({ ...quest(id, "Engineer", "Fix these review findings"), status } as FeedNode);
const asking = "Fix these review findings.\n\n1. [must fix] `b.ts:9` — Rejects report.doc.v2.pdf\n2. [should fix] `a.ts:3` — Leaks store errors";

test("a finding sent mid-run is ticked off once the one sent to fix it comes back, while the run goes on", () => {
  const nodes = (status: string | null) => [run("r1", [msg("m1", "Warden", block(warden)), steer("s1", asking), fixer("q1", status)])];
  const going = reviewsIn(nodes(null))[0].taken;
  expect(going.get("blocker|b.ts|9|Rejects report.doc.v2.pdf")).toEqual({ by: "asked", state: "going" });
  expect(going.has("nit|c.ts||Typo in a comment")).toBe(false); // not asked for: still yours
  render(<FindingsDock store={storeOf(nodes("done"))} view={view} past={[]} />);
  expect(screen.getAllByText("fixed")).toHaveLength(2);
  expect((screen.getByLabelText("Fixed: Rejects report.doc.v2.pdf") as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText("1 open finding")).toBeTruthy();
  expect(screen.getByText("2 fixed")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear 2 fixed" }));
  expect(screen.queryByText("Rejects report.doc.v2.pdf")).toBeNull();
  expect(screen.getByText("Typo in a comment")).toBeTruthy();
});

test("a later review by the same reviewer that no longer lists a finding marks it fixed; a run that ended badly, stopped", () => {
  const recheck = msg("m2", "Warden", block([warden[0]])); // still finds the leak, not the rejection
  const nodes = [run("r1", [msg("m1", "Warden", block(warden)), steer("s1", asking), fixer("q1", "failed"), recheck])];
  const taken = reviewsIn(nodes)[0].taken;
  expect(taken.get("blocker|b.ts|9|Rejects report.doc.v2.pdf")?.state).toBe("fixed");
  expect(taken.get("should|a.ts|3|Leaks store errors")?.state).toBe("going");
  const ended = [{ ...run("r1", [msg("m1", "Warden", block(warden)), steer("s1", asking)], true), end: { status: "stopped", seconds: 1, changed: 0, workspaces: {} } } as FeedNode];
  expect(reviewsIn(ended)[0].taken.get("should|a.ts|3|Leaks store errors")?.state).toBe("stopped");
});

test("a review handed on is ticked off once the one it went to comes back done", () => {
  const nodes = [run("r1", [msg("m1", "Warden", block(warden)), fixer("q1", "done"), run("r2", [])])];
  render(<FindingsDock store={storeOf(nodes)} view={view} past={[]} />);
  expect(screen.getByText("3 fixed")).toBeTruthy();
  expect(screen.queryByText("with Engineer")).toBeNull();
});

test("what's being fixed or fixed can't be sent again; what stopped, or was sent with nothing running now, can", () => {
  markFindings([warden[0] as Finding], "sent");
  const reviews = reviewsIn([run("r1", [msg("m1", "Warden", block(warden)), steer("s1", asking), fixer("q1", "done")])]);
  const now = findingsNow(reviews, handledNow(), true);
  expect(now.get("should|a.ts|3|Leaks store errors")).toEqual({ label: "fixed", fixed: true, busy: true });
  expect(now.has("nit|c.ts||Typo in a comment")).toBe(false);
  const sentOnly = findingsNow(reviewsIn([run("r1", [msg("m1", "Warden", block(warden))])]), handledNow(), true);
  expect(sentOnly.get("should|a.ts|3|Leaks store errors")).toEqual({ label: "sent", fixed: false, busy: true });
  expect(findingsNow(reviewsIn([run("r1", [msg("m1", "Warden", block(warden))], true)]), handledNow(), false).get("should|a.ts|3|Leaks store errors")?.busy).toBe(false);
  const ended = [{ ...run("r1", [msg("m1", "Warden", block(warden)), steer("s1", asking)], true), end: { status: "stopped", seconds: 1, changed: 0, workspaces: {} } } as FeedNode];
  expect(findingsNow(reviewsIn(ended), {}, true).get("should|a.ts|3|Leaks store errors")).toEqual({ label: "stopped", fixed: false, busy: false });
});

test("the review in the conversation locks the findings the dock shows as being fixed, and sends only the rest", () => {
  markFindings([warden[1] as Finding], "sent");
  const now = findingsNow(reviewsIn([run("r1", [msg("m1", "Warden", block(warden))])]), handledNow(), true);
  const { unmount } = render(<FindingsNow.Provider value={now}><Findings list={warden as Finding[]} /></FindingsNow.Provider>);
  const locked = screen.getByLabelText("Being fixed: Rejects report.doc.v2.pdf") as HTMLInputElement;
  expect(locked.disabled).toBe(true);
  expect(locked.checked).toBe(false);
  expect(screen.getByText("sent")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Ask for 1 of them to be fixed" }));
  const text = (asks[0] as Extract<Ask, { do: "send" }>).text;
  expect(text).toContain("Leaks store errors");
  expect(text).not.toContain("Rejects report.doc.v2.pdf");
  unmount();
  // Everything sent: nothing to ask for.
  markFindings(warden as Finding[], "sent");
  const all = findingsNow(reviewsIn([run("r1", [msg("m1", "Warden", block(warden))])]), handledNow(), true);
  render(<FindingsNow.Provider value={all}><Findings list={warden as Finding[]} /></FindingsNow.Provider>);
  expect((screen.getByRole("button", { name: /to be fixed/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toMatch(/nothing left to send/);
});

// A review whose findings the reviewer numbered, as the Test Pilot's are.
const numbered = ["Malformed stream events", "Compaction over the window", "Replay timer", "Pagination stops", "Stream cleanup", "Code map evicts", "Summaries skip cost", "Vector copies"]
  .map((t, i) => ({ severity: "should", file: `f${i + 1}.ts`, title: `R${i + 1} — ${t}`, detail: "" }));
const keyOf = (n: number) => `should|f${n}.ts||${numbered[n - 1].title}`;
const sent = (id: string, brief: string, status: string | null): FeedNode => ({ ...quest(id, "Engineer", brief), status } as FeedNode);

test("a request that names findings by id takes on those and no others, each fixed when the one sent for it is back", () => {
  const review = run("r1", [msg("m1", "Test Pilot", block(numbered))], true);
  const fix = { ...run("r2", [
    sent("q1", "Fix R1 (stream integrity) and R5 (stream cleanup), with tests.", "done"),
    sent("q2", "Fix R2, R3 and R4, with tests.", null),
    sent("q3", "Fix R6 (code map), with a test.", "done"),
    sent("q4", "Review the combined changes.", "done"), // names none: speaks for none while the others do
  ]), task: "Fix R1 - R6" } as FeedNode;
  const taken = reviewsIn([review, fix])[0].taken;
  expect([1, 5, 6].map((n) => taken.get(keyOf(n))?.state)).toEqual(["fixed", "fixed", "fixed"]);
  expect([2, 3, 4].map((n) => taken.get(keyOf(n)))).toEqual(Array(3).fill({ by: "asked", state: "going" }));
  expect(taken.has(keyOf(7))).toBe(false); // R7 and R8 weren't asked for: still yours
  expect(taken.has(keyOf(8))).toBe(false);
  render(<FindingsDock store={storeOf([review, fix])} view={view} past={[]} />);
  expect(screen.getByText("2 open findings")).toBeTruthy();
});

test("a review handed on to someone whose brief names some of its findings is handed on for those alone", () => {
  const nodes = [run("r1", [msg("m1", "Test Pilot", block(numbered)), sent("q1", "Fix R1 and R5 from the Test Pilot's review.", "done"), sent("q2", "Fix R2 to R4.", null)])];
  const taken = reviewsIn(nodes)[0].taken;
  expect(taken.get(keyOf(1))).toEqual({ by: "handed", state: "fixed" });
  expect(taken.get(keyOf(3))).toEqual({ by: "handed", state: "going" });
  expect(taken.get(keyOf(5))?.state).toBe("fixed");
  expect([6, 7, 8].some((n) => taken.has(keyOf(n)))).toBe(false);
  // A brief that names none of them hands the whole review on, as before.
  const whole = reviewsIn([run("r1", [msg("m1", "Test Pilot", block(numbered)), sent("q1", "Fix these review findings", "done")])])[0].taken;
  expect(numbered.every((_, i) => whole.get(keyOf(i + 1))?.state === "fixed")).toBe(true);
});
