// The To rate page: every run still to rate, one under another; a thumb records it and it drops off; Skip takes it off with no thumb.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { RatePage } from "./RatePage.tsx";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const runs = [
  { expedition: "e2", thread: "t2", title: "Fix the login", agent: "quartermaster", time: "2026-11-28T10:00:00Z", task: "Fix it", reply: "Fixed **it**." },
  { expedition: "e1", thread: "t1", title: "Write notes", agent: "scribe", time: "2026-11-27T10:00:00Z", task: "Notes please", reply: "Here." },
];

test("lists them, a thumb (with its note) records the rating and takes the card off, and nothing else is sent", async () => {
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify(String(url).includes("/api/unrated") ? { runs } : { ok: true }), { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  render(<RatePage S={{ unrated: { count: 2 } } as unknown as CampState} />);
  await screen.findByText("Fix the login");
  expect(screen.getByText("Write notes")).toBeTruthy();
  const card = screen.getByRole("article", { name: "Fix the login" });
  fireEvent.change(card.querySelector("input")!, { target: { value: "spot on" } });
  fireEvent.click(card.querySelector('[aria-label="Good answer"]')!);
  await waitFor(() => expect(screen.queryByText("Fix the login")).toBeNull());
  const posts = () => fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST");
  expect(posts().map(([u]) => String(u))).toEqual([expect.stringContaining("/api/feedback")]);
  expect(JSON.parse(String((posts()[0][1] as RequestInit).body))).toMatchObject({ id: "e2", rating: "up", note: "spot on" });
  // Skip takes it off for good, with no thumb either way.
  fireEvent.click(screen.getByRole("button", { name: "Skip" }));
  await waitFor(() => expect(screen.queryByText("Write notes")).toBeNull());
  expect(posts().map(([u]) => String(u))).toEqual([expect.stringContaining("/api/feedback"), expect.stringContaining("/api/unrated/skip")]);
  expect(JSON.parse(String((posts()[1][1] as RequestInit).body))).toEqual({ id: "e1" });
});

test("Auto-rate shows what it would do first, and only rates on Do it", async () => {
  let left = runs;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/api/unrated/auto")) {
      const preview = JSON.parse(String(init?.body)).preview;
      if (!preview) left = [];
      return new Response(JSON.stringify({ ok: true, rated: [{ expedition: "e2", title: "Fix the login", task: "Fix it", rating: "up", why: "Answered what was asked.", by: "model" }, { expedition: "e1", title: "Write notes", task: "Notes please", rating: "down", why: "Wrote about something else.", by: "model" }], left: 0 }), { status: 200 });
    }
    return new Response(JSON.stringify({ runs: left }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetch);
  render(<RatePage S={{ unrated: { count: 2 } } as unknown as CampState} />);
  await screen.findByText("Fix the login");
  fireEvent.click(screen.getByRole("button", { name: "Auto-rate…" }));
  await screen.findByText("Auto-rate would give 1 good, 1 bad; 0 left for you.");
  expect(screen.getByRole("article", { name: "Fix the login" })).toBeTruthy(); // nothing rated yet
  // The thumbs-down is listed with its reason, to look over first; unticked, it's left for you.
  expect(screen.getByRole("listitem").textContent).toBe(" Bad Write notes: Wrote about something else.");
  fireEvent.click(screen.getByRole("checkbox"));
  const autoPosts = () => fetch.mock.calls.filter(([u]) => String(u).includes("/api/unrated/auto")).map(([, i]) => JSON.parse(String(i?.body)));
  expect(autoPosts()).toEqual([{ preview: true }]);
  fireEvent.click(screen.getByRole("button", { name: "Do it" }));
  await screen.findByText("Auto-rated: 1 good, 1 bad; 0 left for you.");
  await waitFor(() => expect(screen.queryByRole("article")).toBeNull());
  expect(autoPosts()).toEqual([{ preview: true }, { preview: false, leave: ["e1"] }]);
});
