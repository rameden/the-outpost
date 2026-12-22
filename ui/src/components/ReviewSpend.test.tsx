// What Usage says of the money that isn't the crew's runs: the outpost's own small jobs, and what was
// counted at a guessed price.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { CampState } from "../types/camp.ts";
import { GuessedSpend, SmallSpend } from "./ReviewSpend.tsx";

afterEach(cleanup);
const at = "$10 in / $50 out per million tokens";
const S = (o: object) => ({ spend: { today: 5, week: 9, total: 20,
  small: { today: 0, week: 0, total: 0, count: 0, jobs: [] }, guessed: { today: 0, week: 0, total: 0, at }, ...o } }) as unknown as CampState;

test("small jobs are named with their times and cost, and said to be in the totals", () => {
  render(<SmallSpend S={S({ small: { today: 0.25, week: 0.75, total: 2, count: 9, jobs: [{ what: "Naming the conversation", count: 3, cost: 0.5 }] } })} />);
  expect(document.body.textContent).toMatch(/Small jobs: \$0\.25 today, \$0\.75 in the last 7 days, \$2\.00 in all \(9 jobs\)\. Counted in the totals above\./);
  expect(screen.getByText("Naming the conversation")).toBeTruthy();
});

test("what was used at a price nobody knows is said to be a guess", () => {
  render(<GuessedSpend S={S({ guessed: { today: 1, week: 2, total: 3, at } })} />);
  expect(document.body.textContent).toContain("$1.00 today, $2.00 in the last 7 days, $3.00 in all. That's a guess at $10 in / $50 out per million tokens");
});

test("neither is there when there's nothing to say", () => {
  render(<><SmallSpend S={S({})} /><GuessedSpend S={S({})} /></>);
  expect(document.body.textContent).toBe("");
});
