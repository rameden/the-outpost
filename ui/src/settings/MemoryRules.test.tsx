// A place's rules with each one's health under it.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MemoryRules } from "./MemoryRules.tsx";
import { scribe, state } from "./memory.fixtures.ts";
import type { RuleHealth } from "../types/camp.ts";

const asked: string[] = [];
let answer: () => Response;
const healthy = (h: Partial<RuleHealth>) => () => new Response(JSON.stringify({ place: "agent:scribe", rules: [{ id: "r_scribe1", boreOn: 0, held: 0, broke: 0, lastRelevant: null, evidence: 0, ...h }] }));
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string) => { asked.push(path); return answer(); }));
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
