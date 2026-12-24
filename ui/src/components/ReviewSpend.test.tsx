// What Usage says of the money that isn't the crew's runs: the outpost's own small jobs, and what was
// counted at a guessed price before 12/23/2026.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { CampState } from "../types/camp.ts";
import { GuessedSpend, SmallSpend } from "./ReviewSpend.tsx";

afterEach(cleanup);
const S = (o: object) => ({ spend: { today: 5, week: 9, total: 20,
  small: { today: 0, week: 0, total: 0, count: 0, jobs: [] }, guessed: { today: 0, week: 0, total: 0 }, ...o } }) as unknown as CampState;

test("small jobs are named with their times and cost, and said to be in the totals", () => {
  render(<SmallSpend S={S({ small: { today: 0.25, week: 0.75, total: 2, count: 9, jobs: [{ what: "Naming the conversation", count: 3, cost: 0.5 }] } })} />);
  expect(document.body.textContent).toMatch(/Small jobs: \$0\.25 today, \$0\.75 in the last 7 days, \$2\.00 in all \(9 jobs\)\. Counted in the totals above\./);
  expect(screen.getByText("Naming the conversation")).toBeTruthy();
});

test("what was counted at a guess, back when it was, is said to be one", () => {
  render(<GuessedSpend S={S({ guessed: { today: 1, week: 2, total: 3 } })} />);
  expect(document.body.textContent).toContain("$1.00 today, $2.00 in the last 7 days, $3.00 in all. That's a guess, from when such models were counted at the dearest price listed, and is still in the totals above.");
});

test("neither is there when there's nothing to say", () => {
  render(<><SmallSpend S={S({})} /><GuessedSpend S={S({})} /></>);
  expect(document.body.textContent).toBe("");
});
