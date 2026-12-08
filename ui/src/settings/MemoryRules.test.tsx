// A place's rules with each one's health under it, and adding a rule directly.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryRules } from "./MemoryRules.tsx";
import { about, scribe, state } from "./memory.fixtures.ts";
import type { RuleHealth } from "../types/camp.ts";

const asked: string[] = [];
const posts: { path: string; body: any }[] = [];
let answer: (path: string) => Response;
const healthy = (h: Partial<RuleHealth>) => () => new Response(JSON.stringify({ place: "agent:scribe", rules: [{ id: "r_scribe1", boreOn: 0, held: 0, broke: 0, lastRelevant: null, evidence: 0, ...h }] }));
beforeEach(() => {
  asked.length = 0;
  posts.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    asked.push(path);
    if (init?.method === "POST") posts.push({ path, body: JSON.parse(String(init.body ?? "{}")) });
    return answer(path);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = () => render(<MemoryRules m={scribe} S={state()} refresh={vi.fn()} />);

test("each rule shows the runs it bore on, held and broke, when it was last relevant and its evidence", async () => {
  answer = healthy({ boreOn: 4, held: 3, broke: 0, lastRelevant: "2026-12-03T15:00:00Z", evidence: 2 });
  show();
  expect(await screen.findByText("Bore on 4 runs in 30 days")).toBeTruthy();
  expect(screen.getByText("3 held")).toBeTruthy();
  expect(screen.getByText("last 12/03/2026")).toBeTruthy();
  expect(screen.getByText("2 pieces of evidence")).toBeTruthy();
  expect(screen.queryByRole("img", { name: /Broken/ })).toBeNull();
  expect(asked).toEqual(["/api/memory/rule-health?place=agent%3Ascribe"]);
});

test("a rule that hasn't borne on any run says so plainly", async () => {
  answer = healthy({});
  show();
  expect(await screen.findByText("Hasn't borne on a run yet")).toBeTruthy();
  expect(screen.getByText("0 pieces of evidence")).toBeTruthy();
  expect(screen.queryByText(/held/)).toBeNull();
});

test("a rule the review saw broken gets a marker beside its text", async () => {
  answer = healthy({ boreOn: 3, held: 1, broke: 2, lastRelevant: "2026-12-04T09:00:00Z", evidence: 1 });
  show();
  expect(await screen.findByRole("img", { name: "Broken in 2 runs" })).toBeTruthy();
  expect(screen.getByText("2 broke")).toBeTruthy();
  expect(screen.getByText("1 piece of evidence")).toBeTruthy();
});

test("a failed ask leaves the rules as they were", async () => {
  answer = () => new Response(JSON.stringify({ error: "nope" }), { status: 500 });
  show();
  await waitFor(() => expect(asked.length).toBe(1));
  expect(screen.getByText("Use British spelling")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reword: Use British spelling" })).toBeTruthy();
  expect(screen.queryByText(/Bore on|borne/)).toBeNull();
});

test("Add rule form proposes a new rule directly for the place (including camp for About you) and shows refusals", async () => {
  answer = (path) => path.includes("/api/rules/propose")
    ? new Response(JSON.stringify({ ok: true, proposal: { id: "p_new" } }))
    : healthy({})();
  const refresh = vi.fn();
  render(<MemoryRules m={scribe} S={state()} refresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
  const input = screen.getByLabelText("New rule for Scribe's memory");
  const proposeBtn = screen.getByRole("button", { name: "Propose" }) as HTMLButtonElement;
  expect(proposeBtn.disabled).toBe(true);
  fireEvent.change(input, { target: { value: "Keep release notes under 200 words" } });
  fireEvent.change(screen.getByLabelText("Why"), { target: { value: "Easy to skim" } });
  fireEvent.click(proposeBtn);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(posts.at(-1)).toEqual({
    path: "/api/rules/propose",
    body: { change: "add", place: "agent:scribe", text: "Keep release notes under 200 words", why: "Easy to skim" },
  });

  // About you maps to place: "camp", and a server refusal is shown inline.
  cleanup();
  answer = (path) => path.includes("/api/rules/propose")
    ? new Response(JSON.stringify({ error: "It can't be proposed as a rule because it has text hidden in invisible characters." }), { status: 400 })
    : new Response(JSON.stringify({ place: "camp", rules: [] }));
  render(<MemoryRules m={about} S={state()} refresh={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
  fireEvent.change(screen.getByLabelText("New rule for About you"), { target: { value: "Lead with the result" } });
  fireEvent.click(screen.getByRole("button", { name: "Propose" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/hidden in invisible characters/);
  expect(posts.at(-1)).toEqual({ path: "/api/rules/propose", body: { change: "add", place: "camp", text: "Lead with the result" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByLabelText("New rule for About you")).toBeNull();
});
