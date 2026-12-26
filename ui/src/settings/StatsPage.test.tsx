// Stats: the week in numbers.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { StatsPage, shownWeek } from "./StatsPage.tsx";
import { S, camp, page, week } from "./drive.fixtures.ts";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("the week whose numbers are shown is this one once it has anything in it, otherwise the last that had", () => {
  const quiet = week({ week: "2026-11-16", requests: 0, byMae: 0 });
  expect(shownWeek([week(), quiet])?.week.week).toBe("2026-11-09"); // Monday morning: last week's
  expect(shownWeek([quiet])).toBeNull();
});

test("Stats: the week in headline numbers, ranked bars, and every week as a table; one project's on request", async () => {
  const asked = camp({ "/api/home": page() });
  render(<StatsPage S={S()} />);
  expect(await screen.findByText("The week of 11/09 to 11/15/2026")).toBeTruthy();
  const tile = (label: string) => screen.getAllByText(label)[0].parentElement!.textContent; // the figure, what it counts, then the line under it (the table below names some of the same things)
  expect(tile("Requests you typed")).toBe("12Requests you typeddown from 20 the week before");
  expect(tile("Spent operating")).toBe("58%Spent operatingdown from 70% the week before");
  expect(tile("Pull requests merged")).toBe("1Pull requests merged2 rounds of review, 72 h open");
  expect(tile("Crew time")).toBe("1.5 hCrew time$12.50 at API prices");
  const asks = within(screen.getByText("What you asked for").parentElement!).getAllByRole("listitem").map((r) => r.textContent);
  expect(asks).toEqual(["Building and changing5", "Bringing in review feedback3", "Asking for a write-up3", "Saying “go ahead”1"]); // largest first; a kind with none isn't listed
  expect(within(screen.getByText("Who did the work").parentElement!).getAllByRole("listitem")[0].textContent).toBe("Quartermaster9");
  const rows = within(screen.getByRole("table")).getAllByRole("row").map((r) => r.textContent);
  expect(rows).toEqual(["Week ofYou typedOperatingStarted by Tosche StationMergedCrew timeUsed", "11/09 to 11/151258%111.5 h$12.50", "11/02 to 11/082070%011.5 h$12.50"]); // newest first
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "p1" } });
  await waitFor(() => expect(asked).toContain("GET /api/home?project=p1"));
  cleanup();

  camp({ "/api/home": page({ board: { weeks: [week({ requests: 0, byMae: 0 })] } }) });
  render(<StatsPage S={S()} />);
  expect(await screen.findByText(/there's nothing to count yet/)).toBeTruthy();
});
