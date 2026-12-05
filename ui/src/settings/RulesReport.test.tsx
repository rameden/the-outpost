// The weekly Rules report's fold above everyone's rules, with the routes mocked.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RulesReport, mondayOf } from "./RulesReport.tsx";

const asked: string[] = [];
let reports: { week: string; label: string }[] = [];
const texts: Record<string, string> = {
  "2026-11-30": "# Rules, 11/30 to 12/06/2026\n\n## Added\n- (Everyone) Say what changed first\n",
  "2026-11-23": "# Rules, 11/23 to 11/29/2026\n\nNothing changed in the rules this week, and none keep breaking.\n",
};
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string) => {
    asked.push(path);
    if (path === "/api/rules-reports") return new Response(JSON.stringify({ reports }));
    const week = new URL(path, "http://x").searchParams.get("week") ?? "";
    return texts[week] ? new Response(JSON.stringify({ week, label: week, text: texts[week] })) : new Response(JSON.stringify({ error: "There's no Rules report for that week." }), { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const friday = new Date(2026, 11, 4, 17);

test("no report yet: nothing shows", async () => {
  reports = [];
  const { container } = render(<RulesReport now={friday} />);
  await vi.waitFor(() => expect(asked).toEqual(["/api/rules-reports"]));
  expect(container.innerHTML).toBe("");
});

test("this week's report opens rendered, and an older week is picked from the list", async () => {
  reports = [{ week: "2026-11-30", label: "11/30 to 12/06/2026" }, { week: "2026-11-23", label: "11/23 to 11/29/2026" }];
  render(<RulesReport now={friday} />);
  const fold = await screen.findByRole("button", { name: "This week's report" });
  expect(fold.getAttribute("aria-expanded")).toBe("false");
  expect(asked).toEqual(["/api/rules-reports"]);
  fireEvent.click(fold);
  expect(await screen.findByRole("heading", { name: "Added" })).toBeTruthy();
  expect(screen.getByText("(Everyone) Say what changed first")).toBeTruthy();
  expect(screen.queryByRole("heading", { name: /^Rules, / })).toBeNull();
  const pick = screen.getByRole("combobox", { name: "Which week's Rules report" }) as HTMLSelectElement;
  expect([...pick.options].map((o) => o.text)).toEqual(["11/30 to 12/06/2026", "11/23 to 11/29/2026"]);
  fireEvent.change(pick, { target: { value: "2026-11-23" } });
  expect(await screen.findByText(/Nothing changed in the rules this week/)).toBeTruthy();
  expect(asked).toEqual(["/api/rules-reports", "/api/rules-report?week=2026-11-30", "/api/rules-report?week=2026-11-23"]);
});

test("a report from an earlier week is named by its week, with no picker when it's the only one", async () => {
  reports = [{ week: "2026-11-23", label: "11/23 to 11/29/2026" }];
  render(<RulesReport now={friday} />);
  fireEvent.click(await screen.findByRole("button", { name: "Rules report, 11/23 to 11/29/2026" }));
  expect(await screen.findByText(/Nothing changed/)).toBeTruthy();
  expect(screen.queryByRole("combobox")).toBeNull();
});

test("a report that can't be read says so", async () => {
  reports = [{ week: "2026-11-16", label: "11/16 to 11/22/2026" }];
  render(<RulesReport now={friday} />);
  fireEvent.click(await screen.findByRole("button", { name: /Rules report/ }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/no Rules report/);
});

test("weeks are named by their Monday", () => {
  expect(mondayOf(friday)).toBe("2026-11-30");
  expect(mondayOf(new Date(2026, 10, 30, 9))).toBe("2026-11-30");
  expect(mondayOf(new Date(2026, 11, 6, 23))).toBe("2026-11-30");
});
