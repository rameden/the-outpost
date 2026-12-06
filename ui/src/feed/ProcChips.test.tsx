// The chip under a quest for each background process its crew member started: the command, the port,
// Output (which asks for its tab in the Terminal pane) and Stop; and how the feed fills them in.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProcChips } from "./ProcChips.tsx";
import { SHOW_PROC } from "../services/bus.service.ts";
import { emptyFeed, applyEvent as reduce, type FeedNode } from "./reducer.ts";
import type { CampEvent } from "../types/camp.ts";

const posts: { path: string; body: any }[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ proc: {} }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("a running one: its command, its port, Output and Stop", async () => {
  const asked: string[] = [];
  const hear = (e: Event) => asked.push((e as CustomEvent<string>).detail);
  addEventListener(SHOW_PROC, hear);
  render(<ProcChips procs={[{ id: "p3", command: "npm run dev", state: "ready", port: 5173 }]} />);
  expect(screen.getByText("npm run dev")).toBeTruthy();
  expect(screen.getByText(":5173")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Output of p3" }));
  expect(asked).toEqual(["p3"]);
  fireEvent.click(screen.getByRole("button", { name: "Stop p3" }));
  await vi.waitFor(() => expect(posts).toContainEqual({ path: "/api/term/procs/stop", body: { id: "p3" } }));
  removeEventListener(SHOW_PROC, hear);
});

test("an ended one says how, keeps Output, and has no Stop", () => {
  render(<ProcChips procs={[{ id: "p4", command: "npm run watch", state: "exited", end: "exited with code 1" }]} />);
  expect(screen.getByText("exited with code 1")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Output of p4" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Stop p4" })).toBeNull();
});

// The events, as the feed gets them: started under its quest, then serving, then ended with its run.
let seq = 0;
const ev = (body: Record<string, unknown>) => ({ time: "2026-12-06T10:00:00.000Z", seq: ++seq, expeditionId: "e1", ...body }) as unknown as CampEvent;
const findQuest = (nodes: FeedNode[]): Extract<FeedNode, { kind: "quest" }> | undefined => {
  for (const n of nodes) {
    if (n.kind === "quest") return n;
    if (n.kind === "exp") { const q = findQuest(n.nodes); if (q) return q; }
  }
};
test("the feed puts the chip under the quest that started it, and fills it in", () => {
  let s = emptyFeed;
  for (const e of [
    ev({ type: "expedition_start", id: "e1", task: "Run the app", source: "user" }),
    ev({ type: "dispatch", who: "artificer", emoji: "🔨", questId: "q1", brief: "Start it" }),
    ev({ type: "process", id: "p5", state: "started", command: "npm run dev", who: "artificer", questId: "q1", port: 3101 }),
    ev({ type: "process", id: "p5", state: "ready", command: "npm run dev", who: "artificer", questId: "q1", port: 5173 }),
  ]) s = reduce(s, e);
  expect(findQuest(s.items)?.procs).toEqual([{ id: "p5", command: "npm run dev", state: "ready", port: 5173 }]);
  s = reduce(s, ev({ type: "expedition_end", id: "e1", status: "done", text: "Done." }));
  expect(findQuest(s.items)?.procs?.[0]).toMatchObject({ id: "p5", state: "exited", end: "stopped when its run ended" });
});
