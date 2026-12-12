// Standup view: moving between people, spoken state, parking lot, clocks, People manager,
// Open work assigning + Undo + Jira failure rollback, the four empty/failing states, and focus trap.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "../services/api.service.ts";
import * as standupService from "../services/standup.service.ts";
import type { Standup as StandupData, StandupAssignResult } from "../types/camp.ts";
import { clearStandupDay, clearStandupNotes, loadStandupNotes, saveStandupNotes, createStandupNote } from "../stores/standup.store.ts";
import { newNote as newSidebarNote, notesNow, resetNotes as resetSidebarNotes } from "../stores/notes.store.ts";
import { Opener, expectTabWraps } from "../components/modal.fixtures.tsx";
import { STANDUP_NOW, makeStandup, makeStandupCamp, makeTicket } from "./standup.fixtures.ts";
import { OPEN_WORK_PATH, OPEN_WORK_READY } from "./popout.ts";
import { Standup } from "./Standup.tsx";

vi.mock("../services/standup.service.ts", () => ({
  fetchStandup: vi.fn(),
  searchStandupPeople: vi.fn(),
  saveStandupSettings: vi.fn(),
  assignStandupTicket: vi.fn(),
}));

const mockedFetch = vi.mocked(standupService.fetchStandup);
const mockedSearch = vi.mocked(standupService.searchStandupPeople);
const mockedSave = vi.mocked(standupService.saveStandupSettings);
const mockedAssign = vi.mocked(standupService.assignStandupTicket);

beforeEach(() => {
  localStorage.clear();
  clearStandupDay();
  clearStandupNotes(10);
  clearStandupNotes(20);
  resetSidebarNotes();
  mockedFetch.mockReset();
  mockedSearch.mockReset();
  mockedSave.mockReset();
  mockedAssign.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetSidebarNotes();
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

    // Start over clears who has spoken and goes back to the first person.
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(screen.getByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();
    expect(screen.getByText(/0 of 11 have spoken/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start over" }) as HTMLButtonElement).disabled).toBe(true);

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

  test("filters Open work by epic and shows active assign footer", async () => {
    mockedFetch.mockResolvedValue(makeStandup());
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    expect(within(openPanel).getByText("9 unassigned in this sprint")).toBeTruthy();
    expect(within(openPanel).getByText((_, el) => el?.tagName === "FOOTER" && el.textContent === "One click gives a ticket to Ryley Ameden")).toBeTruthy();

    fireEvent.click(within(openPanel).getByRole("button", { name: "Skills Library" }));
    expect(within(openPanel).getByText("MP-863")).toBeTruthy();
    expect(within(openPanel).queryByText("MP-862")).toBeNull();

    const card = within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ });
    expect(card.getAttribute("aria-disabled")).toBeNull();
  });

  test("assigning moves the ticket at once, highlights it, shows Undo, and clears Undo on next assignment or moving person", async () => {
    const fixture = makeStandup();
    mockedFetch.mockResolvedValue(fixture);
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    const mp862 = fixture.tickets.find((t) => t.key === "MP-862")!;
    let resolveAssign!: (val: StandupAssignResult) => void;
    mockedAssign
      .mockImplementationOnce(() => new Promise((resolve) => { resolveAssign = resolve; }))
      .mockResolvedValueOnce({ ticket: { ...mp862, assignee: "acc-ra" }, previousAssignee: null });

    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const whoSection = screen.getByRole("region", { name: "Ryley Ameden" });

    // Click MP-863 in Open work: moves optimistically before the server answers.
    fireEvent.click(within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ }));
    expect(within(openPanel).queryByText("MP-863")).toBeNull();
    expect(within(openPanel).getByText("8 unassigned in this sprint")).toBeTruthy();
    const movedSummary = within(whoSection).getByText("Skill builder: preview pane");
    expect(movedSummary.closest(".su-wrow")?.className).toContain("su-fresh");
    expect(screen.getByText((_, el) => el?.className === "su-told" && (el.textContent?.includes("MP-863 assigned to Ryley Ameden") ?? false))).toBeTruthy();
    expect(mockedAssign).toHaveBeenCalledWith("MP-863", "acc-ra");

    // Undo button is enabled once Jira confirms.
    const undoBtn = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(true);
    await act(async () => {
      resolveAssign({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: null });
    });
    expect(undoBtn.disabled).toBe(false);

    // Next assignment replaces the previous Undo line.
    fireEvent.click(within(openPanel).getByRole("button", { name: /Library: move prompt card actions into a kebab menu/ }));
    await waitFor(() => expect(mockedAssign).toHaveBeenCalledWith("MP-862", "acc-ra"));
    expect(screen.queryByText(/MP-863 assigned to/)).toBeNull();
    expect(screen.getByText((_, el) => el?.className === "su-told" && (el.textContent?.includes("MP-862 assigned to Ryley Ameden") ?? false))).toBeTruthy();

    // Moving to another person clears Undo and fresh highlight.
    fireEvent.click(screen.getByRole("button", { name: "Next · Dana →" }));
    expect(screen.getByRole("heading", { level: 3, name: "Dana Alvarez" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  test("Jira refusal puts the ticket back in Open work and shows the reason", async () => {
    mockedFetch.mockResolvedValue(makeStandup());
    let rejectAssign!: (err: unknown) => void;
    mockedAssign.mockImplementationOnce(() => new Promise((_, reject) => { rejectAssign = reject; }));

    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const whoSection = screen.getByRole("region", { name: "Ryley Ameden" });

    fireEvent.click(within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ }));
    expect(within(openPanel).queryByText("MP-863")).toBeNull();
    expect(within(whoSection).getByText("Skill builder: preview pane")).toBeTruthy();

    await act(async () => {
      rejectAssign(new ApiError("Jira refused the request. User cannot be assigned.", 400));
    });

    // Ticket is back in Open work, gone from Ryley's rows, and the alert states the reason.
    expect(within(openPanel).getByText("MP-863")).toBeTruthy();
    expect(within(whoSection).queryByText("Skill builder: preview pane")).toBeNull();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("MP-863");
    expect(alert.textContent).toContain("Jira refused the request. User cannot be assigned.");
  });

  test("Undo sends the previous assignee (null returns to Open work; non-null restores previous owner)", async () => {
    const fixture = makeStandup();
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    const mp864 = fixture.tickets.find((t) => t.key === "MP-864")!;
    mockedFetch.mockResolvedValue(fixture);
    mockedAssign
      // 1st assign: unassigned -> Ryley
      .mockResolvedValueOnce({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: null })
      // 1st undo: sends null
      .mockResolvedValueOnce({ ticket: { ...mp863, assignee: null }, previousAssignee: "acc-ra" })
      // 2nd assign: Jira reports Dana actually owned MP-864 before our click
      .mockResolvedValueOnce({ ticket: { ...mp864, assignee: "acc-ra" }, previousAssignee: "acc-da" })
      // 2nd undo: sends "acc-da"
      .mockResolvedValueOnce({ ticket: { ...mp864, assignee: "acc-da" }, previousAssignee: "acc-ra" });

    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const whoSection = screen.getByRole("region", { name: "Ryley Ameden" });

    // Assign MP-863 then click Undo (previousAssignee: null).
    fireEvent.click(within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ }));
    const undoBtn = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoBtn.disabled).toBe(false));
    fireEvent.click(undoBtn);

    await waitFor(() => expect(mockedAssign).toHaveBeenNthCalledWith(2, "MP-863", null));
    expect(within(openPanel).getByText("MP-863")).toBeTruthy();
    expect(within(whoSection).queryByText("Skill builder: preview pane")).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();

    // Assign MP-864 where server reports previousAssignee "acc-da", then click Undo.
    fireEvent.click(within(openPanel).getByRole("button", { name: /Artifact link expires a day early/ }));
    const undoBtn2 = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoBtn2.disabled).toBe(false));
    fireEvent.click(undoBtn2);

    await waitFor(() => expect(mockedAssign).toHaveBeenNthCalledWith(4, "MP-864", "acc-da"));
    expect(within(openPanel).queryByText("MP-864")).toBeNull();
    expect(within(whoSection).queryByText("Artifact link expires a day early")).toBeNull();
    // Moving to Dana shows MP-864 back on Dana's rows.
    fireEvent.click(screen.getByRole("button", { name: "Next · Dana →" }));
    expect(screen.getByText("Artifact link expires a day early")).toBeTruthy();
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

  test("assigning and Undoing indented sub-tasks and their parent updates grouping cleanly", async () => {
    const epicStudio = { key: "MP-10", name: "Mira Studio" };
    const parent = makeTicket({ key: "MP-866", summary: "Studio: keyboard shortcuts sheet", column: 0, status: "To Do", assignee: null, points: 3, epic: epicStudio });
    const child = makeTicket({ key: "MP-871", type: "Sub-task", summary: "Wire Escape and arrow keys", column: 0, status: "To Do", assignee: null, points: 1, epic: null, parent: "MP-866" });
    mockedFetch.mockResolvedValue(makeStandup({ tickets: [parent, child] }));
    mockedAssign
      // 1st assign: indented sub-task MP-871 -> Ryley
      .mockResolvedValueOnce({ ticket: { ...child, assignee: "acc-ra" }, previousAssignee: null })
      // 1st undo: MP-871 -> null
      .mockResolvedValueOnce({ ticket: { ...child, assignee: null }, previousAssignee: "acc-ra" })
      // 2nd assign: parent MP-866 -> Ryley
      .mockResolvedValueOnce({ ticket: { ...parent, assignee: "acc-ra" }, previousAssignee: null })
      // 2nd undo: MP-866 -> null
      .mockResolvedValueOnce({ ticket: { ...parent, assignee: null }, previousAssignee: "acc-ra" });

    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const whoSection = screen.getByRole("region", { name: "Ryley Ameden" });

    // Assign indented sub-task MP-871, then Undo back into indented position under MP-866.
    fireEvent.click(within(openPanel).getByRole("button", { name: /Wire Escape and arrow keys/ }));
    expect(within(whoSection).getByText("Wire Escape and arrow keys")).toBeTruthy();
    expect(within(openPanel).queryByText("MP-871")).toBeNull();
    const undoSub = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoSub.disabled).toBe(false));
    fireEvent.click(undoSub);
    await waitFor(() => expect(mockedAssign).toHaveBeenNthCalledWith(2, "MP-871", null));
    const childBtnRestored = within(openPanel).getByRole("button", { name: /Wire Escape and arrow keys/ });
    expect(childBtnRestored.className).toContain("su-ow-sub");

    // Assign parent MP-866: remaining sub-task MP-871 promotes to top-level with "↳ MP-866" hint.
    fireEvent.click(within(openPanel).getByRole("button", { name: /Studio: keyboard shortcuts sheet/ }));
    const promotedBtn = within(openPanel).getByRole("button", { name: /Wire Escape and arrow keys/ });
    expect(promotedBtn.className).not.toContain("su-ow-sub");
    expect(promotedBtn.textContent).toContain("↳ MP-866");

    // Undo parent MP-866: MP-871 regroups as an indented row beneath MP-866.
    const undoParent = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoParent.disabled).toBe(false));
    fireEvent.click(undoParent);
    await waitFor(() => expect(mockedAssign).toHaveBeenNthCalledWith(4, "MP-866", null));
    const regroupedBtn = within(openPanel).getByRole("button", { name: /Wire Escape and arrow keys/ });
    expect(regroupedBtn.className).toContain("su-ow-sub");
    expect(regroupedBtn.textContent).not.toContain("↳ MP-866");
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

describe("focus-return refresh", () => {
  test("re-reads Jira on window focus only when the last read is over a minute old", async () => {
    vi.useFakeTimers();
    const initial = makeStandup();
    const refreshed = makeStandup({
      tickets: [
        ...initial.tickets,
        makeTicket({ key: "MP-999", summary: "Freshly added in Jira", column: 1, assignee: "acc-da" }),
      ],
    });
    let resolveRefresh!: (val: StandupData) => void;
    mockedFetch
      .mockResolvedValueOnce(initial)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRefresh = resolve; }));

    const { unmount } = render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();
    expect(mockedFetch).toHaveBeenCalledTimes(1);

    // Move to Dana Alvarez so we verify refresh keeps the current stop.
    fireEvent.click(screen.getByRole("button", { name: "Next · Dana →" }));
    expect(screen.getByRole("heading", { level: 3, name: "Dana Alvarez" })).toBeTruthy();

    // Regaining focus within a minute (and right at 60s) does not re-read Jira.
    await act(async () => { vi.advanceTimersByTime(30_000); });
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(mockedFetch).toHaveBeenCalledTimes(1);

    await act(async () => { vi.advanceTimersByTime(30_000); });
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(mockedFetch).toHaveBeenCalledTimes(1);

    // Once over a minute old (61s), regaining focus triggers a refresh.
    await act(async () => { vi.advanceTimersByTime(1_000); });
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Refreshing…")).toBeTruthy();

    // Another focus event while the refresh is still in flight does not start a second request.
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(mockedFetch).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveRefresh(refreshed);
      await Promise.resolve();
    });
    expect(screen.getByRole("heading", { level: 3, name: "Dana Alvarez" })).toBeTruthy();
    expect(screen.getByText("Freshly added in Jira")).toBeTruthy();
    expect(screen.getByText("Read from Jira just now")).toBeTruthy();

    // Regaining focus right after the fresh read does not re-read Jira again.
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(mockedFetch).toHaveBeenCalledTimes(2);

    // After unmounting, focus events do not trigger reads.
    unmount();
    await act(async () => { vi.advanceTimersByTime(120_000); });
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(mockedFetch).toHaveBeenCalledTimes(2);
  });
});

describe("shuffle button next to the crew trail", () => {
  test("shuffles people order via saved-order persistence, keeps hidden people excluded, and starts at the new first speaker", async () => {
    const team = [
      { id: "acc-ra", name: "Ryley Ameden", initials: "RA" },
      { id: "acc-da", name: "Dana Alvarez", initials: "DA" },
      { id: "acc-kw", name: "Kira Wu", initials: "KW" },
    ];
    mockedFetch.mockResolvedValue(makeStandup({ people: team }));
    mockedSave.mockImplementation(async (patch) => ({
      boardId: 10,
      people: patch.people ?? [],
      hidden: patch.hidden ?? [],
    }));
    // Deterministic Fisher-Yates with random = 0: [RA, DA, KW] -> [DA, KW, RA]
    vi.spyOn(Math, "random").mockReturnValue(0);

    const onRefreshCamp = vi.fn();
    render(
      <Standup
        S={makeStandupCamp({ hidden: ["acc-hidden"] })}
        onClose={() => {}}
        onRefreshCamp={onRefreshCamp}
        now={STANDUP_NOW}
      />,
    );
    expect(await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();

    const shuffleBtn = screen.getByRole("button", { name: "Shuffle order" }) as HTMLButtonElement;
    expect(shuffleBtn.getAttribute("title")).toBe("Shuffle order");
    expect(shuffleBtn.textContent?.trim()).toBe("");
    expect(shuffleBtn.disabled).toBe(false);

    fireEvent.click(shuffleBtn);

    await waitFor(() => expect(mockedSave).toHaveBeenCalledWith({
      people: [
        { id: "acc-da", name: "Dana Alvarez" },
        { id: "acc-kw", name: "Kira Wu" },
        { id: "acc-ra", name: "Ryley Ameden" },
      ],
      hidden: ["acc-hidden"],
    }));
    expect(onRefreshCamp).toHaveBeenCalled();
    // Nobody has spoken yet, so focus moves to the new first person on the route.
    expect(await screen.findByRole("heading", { level: 3, name: "Dana Alvarez" })).toBeTruthy();
  });

  test("disables shuffle with fewer than 2 people and surfaces save errors when People panel is closed", async () => {
    mockedFetch.mockResolvedValue(makeStandup({
      people: [{ id: "acc-ra", name: "Ryley Ameden", initials: "RA" }],
    }));
    const { unmount } = render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });
    expect((screen.getByRole("button", { name: "Shuffle order" }) as HTMLButtonElement).disabled).toBe(true);
    unmount();

    mockedFetch.mockResolvedValue(makeStandup({
      people: [
        { id: "acc-ra", name: "Ryley Ameden", initials: "RA" },
        { id: "acc-da", name: "Dana Alvarez", initials: "DA" },
      ],
    }));
    mockedSave.mockRejectedValueOnce(new ApiError("Disk full", 500));
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    fireEvent.click(screen.getByRole("button", { name: "Shuffle order" }));
    expect(await screen.findByText(/Couldn't save standup order: Disk full/)).toBeTruthy();
  });
});

describe("Parking Lot board notes (separate from sidebar notes)", () => {
  test("adds, edits, previews, filters, and deletes board notes alongside parked topics without touching sidebar notes", async () => {
    // Seed a sidebar note to confirm it never leaks onto the Parking Lot board.
    newSidebarNote({ title: "Sidebar secret", text: "Only in sidebar" });
    expect(notesNow().notes.map((n) => n.title)).toEqual(["Sidebar secret"]);

    mockedFetch.mockResolvedValue(makeStandup());
    render(<Standup S={makeStandupCamp({ boardId: 10 })} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    // Park a daily topic from the top bar.
    const parkInput = screen.getByLabelText("Park a topic for the parking lot");
    fireEvent.change(parkInput, { target: { value: "Deploy freeze window" } });
    fireEvent.keyDown(parkInput, { key: "Enter" });

    // Go to Parking lot.
    fireEvent.click(screen.getByRole("button", { name: "Parking lot: 1 topic" }));
    expect(screen.getByRole("heading", { level: 3, name: "Parking lot" })).toBeTruthy();
    // Sidebar note must NOT appear on the board.
    expect(screen.queryByText("Sidebar secret")).toBeNull();

    // Existing parked topic is shown in its own section with distinct marker.
    const topicsSec = screen.getByRole("region", { name: "Parked topics" });
    expect(within(topicsSec).getByText("Deploy freeze window")).toBeTruthy();
    expect(within(topicsSec).getByText("Parked")).toBeTruthy();

    // Add a new board note in the Board notes section.
    const notesSec = screen.getByRole("region", { name: "Board notes" });
    fireEvent.click(within(notesSec).getByRole("button", { name: /New note/ }));
    const titleInput = within(notesSec).getByLabelText("Note title") as HTMLInputElement;
    const bodyBox = within(notesSec).getByLabelText("Board note") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(bodyBox);

    fireEvent.change(titleInput, { target: { value: "Release checklist" } });
    fireEvent.change(bodyBox, { target: { value: "- [ ] Cut branch\n- [ ] Tag build" } });

    // Toggle Checklist view and tick the first item.
    fireEvent.click(within(notesSec).getByRole("button", { name: "Checklist" }));
    const boxes = within(notesSec).getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    fireEvent.click(boxes[0]);
    expect(within(notesSec).getByText("1 of 2 done")).toBeTruthy();

    // Return to board notes list: card appears with title, Note marker, and checklist count.
    fireEvent.click(within(notesSec).getByRole("button", { name: "All board notes" }));
    expect(within(notesSec).getByText("Release checklist")).toBeTruthy();
    expect(within(notesSec).getByText("1/2 done")).toBeTruthy();
    expect(within(notesSec).getByText("Note")).toBeTruthy();

    // Route stop reflects both 1 topic and 1 note.
    expect(screen.getByRole("button", { name: "Parking lot: 1 topic, 1 note" })).toBeTruthy();

    // Sidebar notes store was never touched by board notes.
    expect(notesNow().notes.map((n) => n.title)).toEqual(["Sidebar secret"]);
    expect(loadStandupNotes(10).map((n) => n.title)).toEqual(["Release checklist"]);

    // Blank note created and closed immediately is discarded.
    fireEvent.click(within(notesSec).getByRole("button", { name: /New note/ }));
    fireEvent.click(within(notesSec).getByRole("button", { name: "All board notes" }));
    expect(loadStandupNotes(10)).toHaveLength(1);

    // Filter board notes by words.
    fireEvent.change(within(notesSec).getByLabelText("Narrow board notes"), { target: { value: "zzz" } });
    expect(within(notesSec).getByText(/Nothing matches/)).toBeTruthy();
    fireEvent.click(within(notesSec).getByRole("button", { name: "Show them all" }));
    expect(within(notesSec).getByText("Release checklist")).toBeTruthy();

    // Delete the board note from its card.
    fireEvent.click(within(notesSec).getByRole("button", { name: "Delete Release checklist" }));
    expect(within(notesSec).queryByText("Release checklist")).toBeNull();
    expect(loadStandupNotes(10)).toEqual([]);
    // Parked topic is still intact.
    expect(within(topicsSec).getByText("Deploy freeze window")).toBeTruthy();
  });

  test("stores Parking Lot notes separately per Jira board", async () => {
    const n10 = createStandupNote([], { title: "Board 10 note", text: "Alpha board details" }, STANDUP_NOW);
    saveStandupNotes(10, n10.notes);
    const n20 = createStandupNote([], { title: "Board 20 note", text: "Beta board details" }, STANDUP_NOW);
    saveStandupNotes(20, n20.notes);

    mockedFetch.mockResolvedValue(makeStandup());
    const { rerender } = render(
      <Standup S={makeStandupCamp({ boardId: 10 })} onClose={() => {}} initialAt={11} now={STANDUP_NOW} />,
    );
    expect(await screen.findByText("Board 10 note")).toBeTruthy();
    expect(screen.queryByText("Board 20 note")).toBeNull();

    // Switching to Jira board 20 shows only board 20's notes without clobbering board 10's.
    rerender(
      <Standup S={makeStandupCamp({ boardId: 20 })} onClose={() => {}} initialAt={11} now={STANDUP_NOW} />,
    );
    expect(await screen.findByText("Board 20 note")).toBeTruthy();
    expect(screen.queryByText("Board 10 note")).toBeNull();
    expect(loadStandupNotes(10).map((n) => n.title)).toEqual(["Board 10 note"]);
    expect(loadStandupNotes(20).map((n) => n.title)).toEqual(["Board 20 note"]);
  });
});

describe("Open work in a window of its own", () => {
  // A stand-in for the window the browser would open: a frame's, which has a document to draw into.
  function standInWindow() {
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    const win = frame.contentWindow!;
    const close = vi.fn(() => { Object.defineProperty(win, "closed", { value: true, configurable: true }); });
    Object.defineProperty(win, "close", { value: close, configurable: true });
    const ready = () => act(() => {
      window.dispatchEvent(new MessageEvent("message", { source: win, origin: location.origin, data: { type: OPEN_WORK_READY } }));
    });
    return { frame, win, close, ready };
  }

  test("pops out, widens the tickets, assigns from the window and comes back", async () => {
    const fixture = makeStandup();
    mockedFetch.mockResolvedValue(fixture);
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    mockedAssign.mockResolvedValue({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: null });
    const { frame, win, close, ready } = standInWindow();
    const open = vi.spyOn(window, "open").mockReturnValue(win);
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    // By default it's in the standup's window.
    expect(screen.getByRole("complementary", { name: "Open work" })).toBeTruthy();
    expect(document.querySelector(".su-main-wide")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Pop out ↗" }));
    expect(open).toHaveBeenCalledWith(location.origin + OPEN_WORK_PATH, expect.any(String), expect.any(String));
    // Gone from the standup at once, and the tickets take its place.
    expect(screen.queryByRole("complementary", { name: "Open work" })).toBeNull();
    expect(document.querySelector(".su-main.su-main-wide")).toBeTruthy();

    // The window says it's ready and is drawn into.
    ready();
    const away = within(win.document.body);
    const panel = away.getByRole("complementary", { name: "Open work" });
    expect(win.document.title).toBe("Open work · Standup");

    // Assigning works from there, and says so there, not in the shared window.
    fireEvent.click(within(panel).getByRole("button", { name: /MP-863/ }));
    expect(mockedAssign).toHaveBeenCalledWith("MP-863", "acc-ra");
    expect(await away.findByRole("button", { name: "Undo" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();

    // Escape in that window doesn't close the standup.
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.getByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();

    // Put back: the window closes and the panel is home.
    fireEvent.click(away.getByRole("button", { name: "Put back" }));
    expect(close).toHaveBeenCalled();
    expect(screen.getByRole("complementary", { name: "Open work" })).toBeTruthy();
    expect(document.querySelector(".su-main-wide")).toBeNull();
    frame.remove();
  });

  test("closing the window, or the standup, brings it home; a blocked pop-up says so", async () => {
    mockedFetch.mockResolvedValue(makeStandup());
    const { frame, win, close, ready } = standInWindow();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const { unmount } = render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    fireEvent.click(screen.getByRole("button", { name: "Pop out ↗" }));
    expect(screen.getByRole("alert").textContent).toMatch(/Allow pop-ups/);
    expect(screen.getByRole("complementary", { name: "Open work" })).toBeTruthy();

    open.mockReturnValue(win);
    fireEvent.click(screen.getByRole("button", { name: "Pop out ↗" }));
    expect(screen.queryByRole("alert")).toBeNull();
    ready();
    expect(within(win.document.body).getByRole("complementary", { name: "Open work" })).toBeTruthy();

    // Closed by hand: the standup notices and takes the panel back.
    Object.defineProperty(win, "closed", { value: true, configurable: true });
    await waitFor(() => expect(screen.getByRole("complementary", { name: "Open work" })).toBeTruthy());

    // Out again, then the standup closes: the window goes with it.
    Object.defineProperty(win, "closed", { value: false, configurable: true });
    fireEvent.click(screen.getByRole("button", { name: "Pop out ↗" }));
    unmount();
    expect(close).toHaveBeenCalled();
    frame.remove();
  });
});
