// A failed step's retry on its row: inside a run that's going, as a reply once it's over, and when it isn't shown.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RunOf } from "../context/RunOf.tsx";
import type { ExpNode, QuestNode } from "../reducer.ts";
import { LogRow } from "./LogRow.tsx";

const posts: { path: string; body: unknown }[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const quest = (over: Partial<QuestNode> = {}): QuestNode => ({ kind: "quest", id: "q1", who: "Scout", emoji: "🔭", status: "error", nodes: [], brief: "Look it up", step: 1,
  started: "2026-12-16T10:00:00.000Z", ended: "2026-12-16T10:01:00.000Z", ...over });
const run = (nodes: QuestNode[], end: ExpNode["end"] = null): ExpNode => ({ kind: "exp", id: "e1", expId: "run-1", task: "Look it up", source: "user", followUp: false,
  attachments: [], time: "10:00", nodes, end });
const show = (q: QuestNode, exp: ExpNode) => render(<RunOf.Provider value={exp}><LogRow quest={q} view={() => <p>what it did</p>} /></RunOf.Provider>);
const retry = () => screen.queryByRole("button", { name: "Send step 1 again" });

test("a failed step in a run that's going: its retry sends it again inside the run, and goes", async () => {
  const q = quest();
  show(q, run([q]));
  fireEvent.click(retry()!);
  await vi.waitFor(() => expect(posts).toContainEqual({ path: "/api/retry-step", body: { id: "run-1", step: 1 } }));
  await vi.waitFor(() => expect(retry()).toBeNull());
});

test("once the run is over, the retry asks for the step again as a reply", async () => {
  const q = quest();
  show(q, run([q], { status: "error", seconds: 60, changed: 0, workspaces: {} as any }));
  fireEvent.click(retry()!);
  await vi.waitFor(() => expect(posts.some((p) => p.path === "/api/send" && (p.body as any).replyTo === "run-1" && /Step 1/.test((p.body as any).text))).toBe(true));
});

test("no retry on a step that's done, going, a helper's, or already tried again", () => {
  for (const q of [quest({ status: "done" }), quest({ status: null, ended: undefined }), quest({ helper: true })]) {
    const { unmount } = show(q, run([q]));
    expect(retry()).toBeNull();
    unmount();
  }
  const first = quest(), again = quest({ id: "q2", status: null, ended: undefined, started: "2026-12-16T10:02:00.000Z" });
  show(first, run([first, again]));
  expect(retry()).toBeNull();
});
