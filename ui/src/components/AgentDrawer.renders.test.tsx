// An agent's page while a reply streams in: the words are put on the page a frame at a time, the
// reply is drawn through Markdown as it comes (tables and all, see AgentDrawer.test.tsx) and once
// it's whole, and the conversation above it isn't drawn again for every word.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Counters: how often the reply is formatted, and how often an earlier exchange is drawn (its
// bubble shows the time it was said, so each draw reads the clock once).
const formatted = vi.hoisted(() => new Map<string, number>());
const earlierDrawn = vi.hoisted(() => ({ n: 0 }));
vi.mock("./Markdown.tsx", async (load) => {
  const real = await load<typeof import("./Markdown.tsx")>();
  const Markdown = (p: Parameters<typeof real.Markdown>[0]) => {
    const key = p.text.startsWith("Earlier") ? "earlier" : "reply";
    formatted.set(key, (formatted.get(key) ?? 0) + 1);
    return <real.Markdown {...p} />;
  };
  return { ...real, Markdown };
});
vi.mock("../utils/format.ts", async (load) => {
  const real = await load<typeof import("../utils/format.ts")>();
  return { ...real, clock: (t: string) => { earlierDrawn.n++; return real.clock(t); } };
});

import { createFeedStore } from "../feed/store.ts";
import { AgentDrawer } from "./AgentDrawer.tsx";

const SCOUT = { id: "scout", name: "Scout", emoji: "🔭", role: "Finds things out", model: "claude-sonnet-5", effort: "medium", xp: 10, overridden: false,
  stats: { runs: 0, successRate: null, cost: 0 }, runs: [],
  sessions: [{ file: "s1.json", time: "2026-01-01T09:00:00.000Z", source: "direct", task: "Where are we?", result: "Earlier answer, **all** done.", status: "done" }] };
beforeEach(() => { formatted.clear(); earlierDrawn.n = 0; vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify(SCOUT))))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("a burst of words is drawn a frame at a time, through Markdown while it comes and once it's whole, and the earlier exchange isn't drawn again", async () => {
  const store = createFeedStore();
  const { container } = render(<AgentDrawer agentId="scout" tab="chat" setTab={() => {}} S={null} store={store} pickerOpen={false} onOpenPicker={() => {}} onClose={() => {}} />);
  await screen.findByText("Where are we?");
  const drawnBefore = earlierDrawn.n;
  const formattedBefore = formatted.get("earlier");
  let seq = 0;
  const apply = (body: object) => store.apply({ who: "Scout", emoji: "🔭", depth: 0, ...body, seq: ++seq, time: new Date().toISOString() } as never);

  // Fifty words, each arriving on its own (as they do from the server), five to a frame.
  for (let frame = 0; frame < 10; frame++) {
    for (let i = 0; i < 5; i++) act(() => { apply({ type: "text_delta", delta: `w${frame * 5 + i} ` }); });
    await act(() => new Promise((r) => setTimeout(r, 20)));
  }
  const live = container.querySelector(".pc-bubble--agent .md.live")!;
  expect(live.textContent).toContain("w0 w1");
  expect(live.textContent).toContain("w49");
  const replyDraws = formatted.get("reply")!;
  expect(replyDraws).toBeLessThanOrEqual(10); // once a frame, not once a word (50)
  expect(earlierDrawn.n).toBe(drawnBefore);   // the exchange above wasn't drawn again
  expect(formatted.get("earlier")).toBe(formattedBefore);

  act(() => { apply({ type: "text", text: "The **whole** reply." }); });
  await waitFor(() => expect(container.querySelector(".md.live")).toBeNull());
  expect(container.querySelector(".pc-bubble--agent:last-child strong")!.textContent).toBe("whole");
  expect(earlierDrawn.n).toBe(drawnBefore);
});
