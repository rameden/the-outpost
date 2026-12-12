// Standup view: moving between people, spoken state, parking lot, clocks, People manager,
// read-only Open work, the four empty/failing states, and modal focus trap.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "../services/api.service.ts";
import * as standupService from "../services/standup.service.ts";
import { clearStandupDay } from "../stores/standup.store.ts";
import { Opener, expectTabWraps } from "../components/modal.fixtures.tsx";
import { STANDUP_NOW, makeStandup, makeStandupCamp, makeTicket } from "./standup.fixtures.ts";
import { Standup } from "./Standup.tsx";

vi.mock("../services/standup.service.ts", () => ({
  fetchStandup: vi.fn(),
  searchStandupPeople: vi.fn(),
  saveStandupSettings: vi.fn(),
}));

const mockedFetch = vi.mocked(standupService.fetchStandup);
const mockedSearch = vi.mocked(standupService.searchStandupPeople);
const mockedSave = vi.mocked(standupService.saveStandupSettings);

beforeEach(() => {
  localStorage.clear();
  clearStandupDay();
  mockedFetch.mockReset();
  mockedSearch.mockReset();
  mockedSave.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe("moving between people, spoken tracking, and parking lot", () => {
  test("navigates via buttons, route clicks, and arrow keys; moving forward marks spoken, moving back does not", async () => {
    mockedFetch.mockResolvedValue(makeStandup());
    const onClose = vi.fn();
    render(<Standup S={makeStandupCamp()} onClose={onClose} now={STANDUP_NOW} />);

    // First person (Ryley Ameden) loads on screen with month-first date and counts.
    expect(await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();
    expect(screen.getByText(/Mira Platform – 20261210 · Fri 12\/11\/2026 · 0 of 11 have spoken/)).toBeTruthy();
    expect(screen.getByText("2 done earlier this sprint")).toBeTruthy();
    expect(screen.getByText("⚑ Flagged: Waiting on final copy from marketing")).toBeTruthy();

    // Moving forward via Next marks Ryley as spoken and shows Dana.
    fireEvent.click(screen.getByRole("button", { name: "Next · Dana →" }));
    expect(screen.getByRole("heading", { level: 3, name: "Dana Alvarez" })).toBeTruthy();
    expect(screen.getByText(/1 of 11 have spoken/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ryley Ameden:.*spoken/ }).textContent).toContain("✓");

    // Moving forward with ArrowRight marks Dana as spoken and moves to Kira.
    const dialog = screen.getByRole("dialog", { name: /^Standup:/ });
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(screen.getByRole("heading", { level: 3, name: "Kira Wu" })).toBeTruthy();
    expect(screen.getByText(/2 of 11 have spoken/)).toBeTruthy();

    // Moving backward with ArrowLeft does NOT mark Kira as spoken.
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(screen.getByRole("heading", { level: 3, name: "Dana Alvarez" })).toBeTruthy();
    expect(screen.getByText(/2 of 11 have spoken/)).toBeTruthy();

    // Jumping to Parking lot disables Open work buttons and shows End standup.
    fireEvent.click(screen.getByRole("button", { name: /^Parking lot:/ }));
    expect(screen.getByRole("heading", { level: 3, name: "Parking lot" })).toBeTruthy();
    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    expect(within(openPanel).getByText("Pick someone to hand work to")).toBeTruthy();
    const firstOpenBtn = within(openPanel).getAllByRole("button").find((b) => b.textContent?.includes("MP-862")) as HTMLButtonElement;
    expect(firstOpenBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "End standup" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("parks a topic without leaving the current person, ignores keys while typing, and removes topics", async () => {
    mockedFetch.mockResolvedValue(makeStandup());
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    const parkInput = screen.getByLabelText("Park a topic for the parking lot") as HTMLInputElement;
    parkInput.focus();
    fireEvent.change(parkInput, { target: { value: "Release train schedule" } });
    // ArrowRight / R while typing in the box must not navigate or refresh.
    fireEvent.keyDown(parkInput, { key: "ArrowRight" });
    fireEvent.keyDown(parkInput, { key: "r" });
    expect(screen.getByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();
    expect(mockedFetch).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(parkInput, { key: "Enter" });
    expect(parkInput.value).toBe("");
    // Still on Ryley Ameden; route parking lot count updated to 1.
    expect(screen.getByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Parking lot: 1 topic" })).toBeTruthy();

    // Visit Parking lot, check attribution, and remove it.
    fireEvent.click(screen.getByRole("button", { name: "Parking lot: 1 topic" }));
    expect(screen.getByText("Release train schedule")).toBeTruthy();
    expect(screen.getByText("raised by Ryley Ameden")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Release train schedule" }));
    expect(screen.queryByText("Release train schedule")).toBeNull();
    expect(screen.getByText("Nothing parked yet.")).toBeTruthy();
  });

  test("filters Open work by epic and keeps Open work buttons read-only in Part 2", async () => {
    mockedFetch.mockResolvedValue(makeStandup());
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    expect(within(openPanel).getByText("9 unassigned in this sprint")).toBeTruthy();

    fireEvent.click(within(openPanel).getByRole("button", { name: "Skills Library" }));
    expect(within(openPanel).getByText("MP-863")).toBeTruthy();
    expect(within(openPanel).queryByText("MP-862")).toBeNull();

    // Clicking an Open work button does not move the ticket out of Open work (Part 3 assigns).
    const card = within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ });
    expect(card.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(card);
    expect(within(openPanel).getByText("MP-863")).toBeTruthy();
  });

  test("groups sub-tasks as indented rows under their parent in Open work and hints orphan sub-tasks", async () => {
    const epicStudio = { key: "MP-10", name: "Mira Studio" };
    const epicDesign = { key: "MP-11", name: "Design Compliance" };
    const standup = makeStandup({
      tickets: [
        // Assigned parent Story (not in Open work)
        makeTicket({ key: "MP-810", summary: "Update Landing Page", column: 1, status: "In Progress", assignee: "acc-ra", epic: epicStudio }),
        // Unassigned parent Story in Open work
        makeTicket({ key: "MP-866", summary: "Studio: keyboard shortcuts sheet", column: 0, status: "To Do", assignee: null, points: 3, epic: epicStudio }),
        // Unassigned top-level Story
        makeTicket({ key: "MP-862", summary: "Library: kebab menu", column: 0, status: "To Do", assignee: null, points: 2, epic: epicDesign }),
        // Two unassigned sub-tasks of MP-866 (one in progress and flagged)
        makeTicket({ key: "MP-871", type: "Sub-task", summary: "Wire Escape and arrow keys", column: 0, status: "To Do", assignee: null, points: 1, epic: null, parent: "MP-866" }),
        makeTicket({ key: "MP-872", type: "Sub-task", summary: "Document shortcuts in footer", column: 1, status: "In Progress", assignee: null, points: 0.5, epic: null, parent: "MP-866", flagged: true, flagNote: "Needs copy review" }),
        // Orphan sub-task whose parent MP-810 is assigned (not in Open work)
        makeTicket({ key: "MP-873", type: "Sub-task", summary: "Swap hero illustration", column: 0, status: "To Do", assignee: null, points: 1, epic: null, parent: "MP-810" }),
      ],
    });
    mockedFetch.mockResolvedValue(standup);
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const list = within(openPanel).getByRole("list");
    const items = within(list).getAllByRole("listitem");
    const buttons = items.map((li) => within(li).getByRole("button"));

    // Visual and DOM/keyboard focus order: MP-866 followed directly by its two sub-tasks, then MP-862, then orphan MP-873.
    expect(buttons.map((b) => b.querySelector(".su-key")?.textContent)).toEqual([
      "MP-866",
      "MP-871",
      "MP-872",
      "MP-862",
      "MP-873",
    ]);

    // Indented sub-tasks have sub-item styling, keep their own status/flag info, and do not show parent's epic chip.
    expect(items[0].className).not.toContain("su-ow-sub-item");
    expect(items[1].className).toContain("su-ow-sub-item");
    expect(items[2].className).toContain("su-ow-sub-item");
    expect(buttons[1].className).toContain("su-ow-sub");
    expect(buttons[1].textContent).not.toContain("Mira Studio");
    expect(buttons[1].textContent).toContain("To Do");
    expect(buttons[2].className).toContain("su-ow-sub");
    expect(buttons[2].className).toContain("su-ow-blk");
    expect(buttons[2].textContent).toContain("In Progress");
    expect(buttons[2].textContent).toContain("⚑ Flagged");
    expect(buttons[2].textContent).not.toContain("Mira Studio");

    // Orphan sub-task stays top-level (not indented) and shows "↳ MP-810" instead of an epic chip.
    expect(items[4].className).not.toContain("su-ow-sub-item");
    expect(buttons[4].className).not.toContain("su-ow-sub");
    expect(buttons[4].textContent).toContain("↳ MP-810");
    expect(buttons[4].textContent).not.toContain("Mira Studio");

    // Filtering by parent's epic keeps the parent and its indented sub-tasks together.
    fireEvent.click(within(openPanel).getByRole("button", { name: "Mira Studio" }));
    const filteredKeys = within(list).getAllByRole("button").map((b) => b.querySelector(".su-key")?.textContent);
    expect(filteredKeys).toEqual(["MP-866", "MP-871", "MP-872"]);
  });

  test("ticks total and per-person clocks once a second while open", async () => {
    vi.useFakeTimers();
    mockedFetch.mockResolvedValue(makeStandup());
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);

    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();
    expect(screen.getByLabelText("Total standup time").textContent).toBe("00:00");
    expect(screen.getByLabelText("Ryley Ameden's time").textContent).toBe("00:00");

    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(screen.getByLabelText("Total standup time").textContent).toBe("00:03");
    expect(screen.getByLabelText("Ryley Ameden's time").textContent).toBe("00:03");
  });
});

describe("People management (add, order, hide)", () => {
  test("reorders, hides, unhides, and adds people via the standup settings route", async () => {
    const small = makeStandup({
      people: [
        { id: "acc-ra", name: "Ryley Ameden", initials: "RA" },
        { id: "acc-da", name: "Dana Alvarez", initials: "DA" },
      ],
    });
    mockedFetch.mockResolvedValue(small);
    mockedSearch.mockResolvedValue([
      { id: "acc-ra", name: "Ryley Ameden", initials: "RA" },
      { id: "acc-new", name: "Sam Rivera", initials: "SR" },
    ]);
    mockedSave.mockImplementation(async (patch) => ({
      boardId: 10,
      people: patch.people ?? [],
      hidden: patch.hidden ?? [],
    }));

    const onRefreshCamp = vi.fn();
    render(<Standup S={makeStandupCamp()} onClose={() => {}} onRefreshCamp={onRefreshCamp} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    fireEvent.click(screen.getByRole("button", { name: "People" }));
    const panel = await screen.findByRole("dialog", { name: "People on the route" });
    expect(await within(panel).findByText("Sam Rivera")).toBeTruthy();

    // Move Dana up (reorders Dana ahead of Ryley).
    fireEvent.click(within(panel).getByRole("button", { name: "Move Dana Alvarez up" }));
    await waitFor(() => expect(mockedSave).toHaveBeenCalledWith({
      people: [
        { id: "acc-da", name: "Dana Alvarez" },
        { id: "acc-ra", name: "Ryley Ameden" },
      ],
      hidden: [],
    }));
    expect(onRefreshCamp).toHaveBeenCalled();

    // Add Sam Rivera.
    fireEvent.click(within(panel).getByRole("button", { name: "Add Sam Rivera" }));
    await waitFor(() => expect(mockedSave).toHaveBeenLastCalledWith({
      people: [
        { id: "acc-da", name: "Dana Alvarez" },
        { id: "acc-ra", name: "Ryley Ameden" },
        { id: "acc-new", name: "Sam Rivera" },
      ],
      hidden: [],
    }));

    // Hide Dana Alvarez, then restore via Show.
    fireEvent.click(within(panel).getByRole("button", { name: "Hide Dana Alvarez" }));
    await waitFor(() => expect(mockedSave).toHaveBeenLastCalledWith({
      people: [
        { id: "acc-ra", name: "Ryley Ameden" },
        { id: "acc-new", name: "Sam Rivera" },
      ],
      hidden: ["acc-da"],
    }));
    expect(await within(panel).findByRole("button", { name: "Show Dana Alvarez" })).toBeTruthy();

    // Esc closes the People panel without closing Standup.
    fireEvent.keyDown(screen.getByRole("dialog", { name: /^Standup:/ }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "People on the route" })).toBeNull();
    expect(screen.getByRole("dialog", { name: /^Standup:/ })).toBeTruthy();
  });
});

describe("the four empty and failing states", () => {
  test("1a. Jira isn't linked: says so and offers Settings → Connectors", () => {
    const onOpenConnectors = vi.fn();
    render(<Standup S={makeStandupCamp({ jiraConnected: false })} onClose={() => {}} onOpenConnectors={onOpenConnectors} now={STANDUP_NOW} />);
    expect(screen.getByText("Jira isn't linked yet")).toBeTruthy();
    expect(mockedFetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open Settings → Connectors" }));
    expect(onOpenConnectors).toHaveBeenCalledTimes(1);
  });

  test("1b. No board picked: says so and offers Settings → Connectors", () => {
    const onOpenConnectors = vi.fn();
    render(<Standup S={makeStandupCamp({ jiraConnected: true, boardId: null })} onClose={() => {}} onOpenConnectors={onOpenConnectors} now={STANDUP_NOW} />);
    expect(screen.getByText("No standup board picked")).toBeTruthy();
    expect(mockedFetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open Settings → Connectors" }));
    expect(onOpenConnectors).toHaveBeenCalledTimes(1);
  });

  test("2. Board has no active sprint: says so", async () => {
    mockedFetch.mockRejectedValue(new ApiError("This board has no active sprint right now.", 404));
    render(<Standup S={makeStandupCamp()} onClose={() => {}} onOpenConnectors={() => {}} now={STANDUP_NOW} />);
    expect(await screen.findByText("No active sprint on this board")).toBeTruthy();
    expect(screen.getByText("This board has no active sprint right now.")).toBeTruthy();
  });

  test("3. Person with no tickets: stop stays on the route with 'needs work' and an empty table", async () => {
    const standup = makeStandup({
      people: [
        { id: "acc-empty", name: "Pat Zero", initials: "PZ" },
        { id: "acc-ra", name: "Ryley Ameden", initials: "RA" },
      ],
      tickets: [
        makeTicket({ key: "MP-1", summary: "Ryley's work", column: 0, assignee: "acc-ra" }),
      ],
      doneEarlier: {},
    });
    mockedFetch.mockResolvedValue(standup);
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);

    expect(await screen.findByRole("heading", { level: 3, name: "Pat Zero" })).toBeTruthy();
    expect(screen.getByText("No tickets in this sprint.")).toBeTruthy();
    expect(screen.getByText("Needs work. Pick from Open work →")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pat Zero:/ }).textContent).toContain("needs work");
  });

  test("4. Jira fails while the view is open: keeps what is on screen and says the last read failed", async () => {
    mockedFetch
      .mockResolvedValueOnce(makeStandup())
      .mockRejectedValueOnce(new ApiError("Jira returned 503 Service Unavailable", 502));
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    // Trigger refresh via keyboard 'R'.
    fireEvent.keyDown(screen.getByRole("dialog", { name: /^Standup:/ }), { key: "r" });
    expect(await screen.findByText(/Last read from Jira failed: Jira returned 503/)).toBeTruthy();
    // Existing person and tickets remain on screen.
    expect(screen.getByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();
    expect(screen.getByText("Update Landing Page")).toBeTruthy();
  });
});

describe("modal focus trap and Escape", () => {
  test("traps Tab/Shift-Tab inside the dialog and returns focus to opener on Escape", async () => {
    mockedFetch.mockResolvedValue(makeStandup());
    render(
      <Opener>
        {(close) => <Standup S={makeStandupCamp()} onClose={close} now={STANDUP_NOW} />}
      </Opener>,
    );

    const opener = screen.getByRole("button", { name: "Open it" });
    opener.focus();
    fireEvent.click(opener);

    const dialog = await screen.findByRole("dialog", { name: /^Standup:/ });
    await within(dialog).findByRole("heading", { level: 3, name: "Ryley Ameden" });
    expectTabWraps(dialog);

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: /^Standup:/ })).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
