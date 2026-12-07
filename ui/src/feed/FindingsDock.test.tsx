// The findings dock over the message box: a conversation's review findings you haven't dealt with,
// grouped by review; tick to send, untick and dismiss; sent ones stay marked while work goes on.
// And what the "new messages" button reads from the feed: who said what since you scrolled up.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyFeed, type FeedNode, type FeedState } from "./reducer.ts";
import type { FeedStore } from "./store.ts";
import { FindingsDock } from "./FindingsDock.tsx";
import { arrivals, findingsIn, messageIds, reviewsIn } from "./findingsDock.ts";
import { handledNow, reloadHandled } from "../stores/findings.store.ts";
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
