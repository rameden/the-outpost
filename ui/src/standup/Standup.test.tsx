// Standup view: moving between people, spoken state, parking lot, People manager,
// Open work assigning + Undo + Jira failure rollback, the four empty/failing states, and focus trap.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "../services/api.service.ts";
import * as standupService from "../services/standup.service.ts";
import type { Standup as StandupData, StandupAssignResult } from "../types/camp.ts";
import {
  clearStandupDay,
  clearStandupGroups,
  clearStandupNotes,
  createStandupGroup,
  createStandupNote,
  emptyStandupGroups,
  loadStandupGroups,
  loadStandupNotes,
  saveStandupGroups,
  saveStandupNotes,
  setPersonGroup,
} from "../stores/standup.store.ts";
import { newNote as newSidebarNote, notesNow, resetNotes as resetSidebarNotes } from "../stores/notes.store.ts";
import { Opener, expectTabWraps } from "../components/modal.fixtures.tsx";
import { STANDUP_NOW, makeStandup, makeStandupCamp, makeTicket } from "./standup.fixtures.ts";
import { OPEN_WORK_PATH, OPEN_WORK_READY } from "./popout.ts";
import { STANDUP_GROUP_DRAG, STANDUP_MEMBER_DRAG } from "./PeoplePanel.tsx";
import { Standup } from "./Standup.tsx";

vi.mock("../services/standup.service.ts", async (importOriginal) => ({
  fetchStandup: vi.fn(),
  searchStandupPeople: vi.fn(),
  saveStandupSettings: vi.fn(),
  assignStandupTicket: vi.fn(),
  undoStandupAssign: vi.fn(),
  // Pure reading of a refusal: the real one.
  undoConflictOf: (await importOriginal<typeof standupService>()).undoConflictOf,
}));

const mockedFetch = vi.mocked(standupService.fetchStandup);
const mockedSearch = vi.mocked(standupService.searchStandupPeople);
const mockedSave = vi.mocked(standupService.saveStandupSettings);
const mockedAssign = vi.mocked(standupService.assignStandupTicket);
const mockedUndo = vi.mocked(standupService.undoStandupAssign);

// The Open work row a ticket's Assign button sits in.
const rowOf = (button: HTMLElement) => button.closest(".su-ow") as HTMLElement;

beforeEach(() => {
  localStorage.clear();
  clearStandupDay();
  clearStandupNotes(10);
  clearStandupNotes(20);
  clearStandupGroups(10);
  clearStandupGroups(20);
  resetSidebarNotes();
  mockedFetch.mockReset();
  mockedSearch.mockReset();
  mockedSave.mockReset();
  mockedAssign.mockReset();
  mockedUndo.mockReset();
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
    const firstOpenBtn = within(openPanel).getAllByRole("button").find((b) => rowOf(b)?.textContent?.includes("MP-862")) as HTMLButtonElement;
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

  test("an assignment made while a refresh is reading Jira is kept when the read comes back, with its Undo", async () => {
    const fixture = makeStandup();
    mockedFetch.mockResolvedValueOnce(fixture);
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    let readBack!: (d: StandupData) => void;
    let jiraAnswers!: (val: StandupAssignResult) => void;
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });
    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const whoSection = screen.getByRole("region", { name: "Ryley Ameden" });

    // The refresh goes out; Jira is read before the assignment lands there.
    mockedFetch.mockImplementationOnce(() => new Promise((resolve) => { readBack = resolve; }));
    mockedAssign.mockImplementationOnce(() => new Promise((resolve) => { jiraAnswers = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));
    fireEvent.click(within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ }));
    expect(within(openPanel).queryByText("MP-863")).toBeNull();

    // The read comes back with the ticket still unassigned: it doesn't speak for a change made after it began.
    await act(async () => { readBack(makeStandup()); });
    expect(within(openPanel).queryByText("MP-863")).toBeNull();
    expect(within(whoSection).getByText("Skill builder: preview pane")).toBeTruthy();
    await act(async () => { jiraAnswers({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: null }); });
    expect(within(openPanel).queryByText("MP-863")).toBeNull();
    expect(within(whoSection).getByText("Skill builder: preview pane")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(false);

    // The next read, taken after Jira had it, speaks for it again.
    const after = makeStandup();
    mockedFetch.mockResolvedValueOnce({ ...after, tickets: after.tickets.map((t) => (t.key === "MP-863" ? { ...t, assignee: null } : t)) });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Refresh/ })); });
    await waitFor(() => expect(within(openPanel).getByText("MP-863")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  test("an assignment still waiting on Jira when a refresh starts is kept too; one Jira had answered is the read's to say", async () => {
    const fixture = makeStandup();
    mockedFetch.mockResolvedValueOnce(fixture);
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    const mp862 = fixture.tickets.find((t) => t.key === "MP-862")!;
    let readBack!: (d: StandupData) => void;
    let jiraAnswers!: (val: StandupAssignResult) => void;
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });
    const openPanel = screen.getByRole("complementary", { name: "Open work" });

    // MP-862 is assigned and answered before the refresh; MP-863 is assigned and still out when it starts.
    mockedAssign.mockResolvedValueOnce({ ticket: { ...mp862, assignee: "acc-ra" }, previousAssignee: null });
    await act(async () => { fireEvent.click(within(openPanel).getByRole("button", { name: /Library: move prompt card actions into a kebab menu/ })); });
    mockedAssign.mockImplementationOnce(() => new Promise((resolve) => { jiraAnswers = resolve; }));
    fireEvent.click(within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ }));
    mockedFetch.mockImplementationOnce(() => new Promise((resolve) => { readBack = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: /Refresh/ }));

    // The read has neither (say someone took MP-862 back in Jira): MP-862 follows the read, MP-863 stays as changed here.
    await act(async () => { readBack(makeStandup()); });
    expect(within(openPanel).getByText("MP-862")).toBeTruthy();
    expect(within(openPanel).queryByText("MP-863")).toBeNull();
    await act(async () => { jiraAnswers({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: null }); });
    expect(within(openPanel).queryByText("MP-863")).toBeNull();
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
    expect(screen.getByText((_, el) => el?.className === "pc-toaster" && (el.textContent?.includes("MP-863 assigned to Ryley Ameden") ?? false))).toBeTruthy();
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
    expect(screen.getByText((_, el) => el?.className === "pc-toaster" && (el.textContent?.includes("MP-862 assigned to Ryley Ameden") ?? false))).toBeTruthy();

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

  test("Undo sends the previous assignee and who the assign set (null returns to Open work; non-null restores previous owner)", async () => {
    const fixture = makeStandup();
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    const mp864 = fixture.tickets.find((t) => t.key === "MP-864")!;
    mockedFetch.mockResolvedValue(fixture);
    mockedAssign
      // 1st assign: unassigned -> Ryley
      .mockResolvedValueOnce({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: null })
      // 2nd assign: Jira reports Dana actually owned MP-864 before our click
      .mockResolvedValueOnce({ ticket: { ...mp864, assignee: "acc-ra" }, previousAssignee: "acc-da" });
    mockedUndo
      // 1st undo: sends null, expecting Ryley
      .mockResolvedValueOnce({ ticket: { ...mp863, assignee: null }, previousAssignee: "acc-ra" })
      // 2nd undo: sends "acc-da", expecting Ryley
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

    await waitFor(() => expect(mockedUndo).toHaveBeenNthCalledWith(1, "MP-863", null, "acc-ra"));
    expect(within(openPanel).getByText("MP-863")).toBeTruthy();
    expect(within(whoSection).queryByText("Skill builder: preview pane")).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();

    // Assign MP-864 where server reports previousAssignee "acc-da", then click Undo.
    fireEvent.click(within(openPanel).getByRole("button", { name: /Artifact link expires a day early/ }));
    const undoBtn2 = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoBtn2.disabled).toBe(false));
    fireEvent.click(undoBtn2);

    await waitFor(() => expect(mockedUndo).toHaveBeenNthCalledWith(2, "MP-864", "acc-da", "acc-ra"));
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
    // A row holds what the ticket is and one button, which assigns it.
    const buttons = items.map((li) => rowOf(within(li).getByRole("button")));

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
    const filteredKeys = within(list).getAllByRole("button").map((b) => rowOf(b).querySelector(".su-key")?.textContent);
    expect(filteredKeys).toEqual(["MP-866", "MP-871", "MP-872"]);
  });

  test("stale Undo (someone changed it in Jira since) leaves it with whoever has it now and says who", async () => {
    const fixture = makeStandup();
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    mockedFetch.mockResolvedValue(fixture);
    mockedAssign.mockResolvedValueOnce({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: null });
    // Dana took it in Jira after Ryley got it.
    mockedUndo.mockRejectedValueOnce(new ApiError("MP-863 changed in Jira since that assignment.", 409, {
      error: "MP-863 changed in Jira since that assignment.",
      current: { id: "acc-da", name: "Dana Alvarez", initials: "DA" },
      ticket: { ...mp863, assignee: "acc-da" },
    }));

    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });
    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const whoSection = screen.getByRole("region", { name: "Ryley Ameden" });

    fireEvent.click(within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ }));
    const undoBtn = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoBtn.disabled).toBe(false));
    fireEvent.click(undoBtn);

    const alert = await screen.findByRole("alert");
    expect(mockedUndo).toHaveBeenCalledWith("MP-863", null, "acc-ra");
    expect(alert.textContent).toContain("Didn't undo MP-863: it changed in Jira since you assigned it.");
    expect(alert.textContent).toContain("Dana Alvarez has it now.");
    // Not put back in Open work, not left on Ryley: it's Dana's, as in Jira.
    expect(within(openPanel).queryByText("MP-863")).toBeNull();
    expect(within(whoSection).queryByText("Skill builder: preview pane")).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next · Dana →" }));
    expect(screen.getByText("Skill builder: preview pane")).toBeTruthy();
  });

  test("Undo refused with nobody holding the ticket in Jira puts it in Open work and says so", async () => {
    const fixture = makeStandup();
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    mockedFetch.mockResolvedValue(fixture);
    mockedAssign.mockResolvedValueOnce({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: "acc-da" });
    mockedUndo.mockRejectedValueOnce(new ApiError("MP-863 changed in Jira since that assignment.", 409, {
      error: "MP-863 changed in Jira since that assignment.", current: null, ticket: { ...mp863, assignee: null },
    }));

    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });
    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const whoSection = screen.getByRole("region", { name: "Ryley Ameden" });

    fireEvent.click(within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ }));
    const undoBtn = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoBtn.disabled).toBe(false));
    fireEvent.click(undoBtn);

    const alert = await screen.findByRole("alert");
    // Would have gone back to Dana; Jira has nobody, so it shows in Open work.
    expect(mockedUndo).toHaveBeenCalledWith("MP-863", "acc-da", "acc-ra");
    expect(alert.textContent).toContain("Didn't undo MP-863");
    expect(alert.textContent).toContain("Nobody has it now.");
    expect(within(openPanel).getByText("MP-863")).toBeTruthy();
    expect(within(whoSection).queryByText("Skill builder: preview pane")).toBeNull();
  });

  test("Undo that fails for another reason puts the ticket back with the assignee and shows the reason", async () => {
    const fixture = makeStandup();
    const mp863 = fixture.tickets.find((t) => t.key === "MP-863")!;
    mockedFetch.mockResolvedValue(fixture);
    mockedAssign.mockResolvedValueOnce({ ticket: { ...mp863, assignee: "acc-ra" }, previousAssignee: null });
    mockedUndo.mockRejectedValueOnce(new ApiError("Jira returned 503 Service Unavailable", 502, { error: "Jira returned 503 Service Unavailable" }));

    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });
    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const whoSection = screen.getByRole("region", { name: "Ryley Ameden" });

    fireEvent.click(within(openPanel).getByRole("button", { name: /Skill builder: preview pane/ }));
    const undoBtn = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoBtn.disabled).toBe(false));
    fireEvent.click(undoBtn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't undo MP-863: Jira returned 503 Service Unavailable");
    expect(within(whoSection).getByText("Skill builder: preview pane")).toBeTruthy();
    expect(within(openPanel).queryByText("MP-863")).toBeNull();
  });

  test("assigning and Undoing indented sub-tasks and their parent updates grouping cleanly", async () => {
    const epicStudio = { key: "MP-10", name: "Mira Studio" };
    const parent = makeTicket({ key: "MP-866", summary: "Studio: keyboard shortcuts sheet", column: 0, status: "To Do", assignee: null, points: 3, epic: epicStudio });
    const child = makeTicket({ key: "MP-871", type: "Sub-task", summary: "Wire Escape and arrow keys", column: 0, status: "To Do", assignee: null, points: 1, epic: null, parent: "MP-866" });
    mockedFetch.mockResolvedValue(makeStandup({ tickets: [parent, child] }));
    mockedAssign
      // 1st assign: indented sub-task MP-871 -> Ryley
      .mockResolvedValueOnce({ ticket: { ...child, assignee: "acc-ra" }, previousAssignee: null })
      // 2nd assign: parent MP-866 -> Ryley
      .mockResolvedValueOnce({ ticket: { ...parent, assignee: "acc-ra" }, previousAssignee: null });
    mockedUndo
      // 1st undo: MP-871 -> null
      .mockResolvedValueOnce({ ticket: { ...child, assignee: null }, previousAssignee: "acc-ra" })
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
    await waitFor(() => expect(mockedUndo).toHaveBeenNthCalledWith(1, "MP-871", null, "acc-ra"));
    const childBtnRestored = rowOf(within(openPanel).getByRole("button", { name: /Wire Escape and arrow keys/ }));
    expect(childBtnRestored.className).toContain("su-ow-sub");

    // Assign parent MP-866: remaining sub-task MP-871 promotes to top-level with "↳ MP-866" hint.
    fireEvent.click(within(openPanel).getByRole("button", { name: /Studio: keyboard shortcuts sheet/ }));
    const promotedBtn = rowOf(within(openPanel).getByRole("button", { name: /Wire Escape and arrow keys/ }));
    expect(promotedBtn.className).not.toContain("su-ow-sub");
    expect(promotedBtn.textContent).toContain("↳ MP-866");

    // Undo parent MP-866: MP-871 regroups as an indented row beneath MP-866.
    const undoParent = screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement;
    await waitFor(() => expect(undoParent.disabled).toBe(false));
    fireEvent.click(undoParent);
    await waitFor(() => expect(mockedUndo).toHaveBeenNthCalledWith(2, "MP-866", null, "acc-ra"));
    const regroupedBtn = rowOf(within(openPanel).getByRole("button", { name: /Wire Escape and arrow keys/ }));
    expect(regroupedBtn.className).toContain("su-ow-sub");
    expect(regroupedBtn.textContent).not.toContain("↳ MP-866");
  });

  test("renders no standup timers or Reset timer button and loads legacy saved clock state safely", async () => {
    localStorage.setItem("camp-standup-day", JSON.stringify({
      day: "2026-12-11",
      spoken: ["acc-ra"],
      secs: { "acc-ra": 45, "acc-da": 12 },
      total: 57,
      lot: [{ id: "lot-legacy", text: "Legacy parked topic", by: "Ryley Ameden" }],
      seen: STANDUP_NOW.getTime(),
    }));
    mockedFetch.mockResolvedValue(makeStandup());
    render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);

    expect(await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" })).toBeTruthy();
    expect(screen.getByText(/1 of 11 have spoken/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Parking lot: 1 topic" })).toBeTruthy();
    expect(screen.queryByLabelText("Total standup time")).toBeNull();
    expect(screen.queryByLabelText("Ryley Ameden's time")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset timer" })).toBeNull();
    expect(screen.queryByText(/\/ 15:00/)).toBeNull();
  });
});

describe("Teams management (add, order, hide)", () => {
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

    fireEvent.click(screen.getByRole("button", { name: "Teams" }));
    const panel = await screen.findByRole("dialog", { name: "Teams on the route" });
    expect(await within(panel).findByText("Sam Rivera")).toBeTruthy();

    // Member rows have no ↑/↓ arrow buttons; drag Dana ahead of Ryley instead.
    expect(within(panel).queryByRole("button", { name: /^Move .* (up|down)$/ })).toBeNull();
    const memberDt = { types: [STANDUP_MEMBER_DRAG], setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const ryleyRow = within(panel).getByText("Ryley Ameden").closest("li") as HTMLElement;
    const danaRow = within(panel).getByText("Dana Alvarez").closest("li") as HTMLElement;
    fireEvent.dragStart(danaRow, { dataTransfer: memberDt });
    fireEvent.dragOver(ryleyRow, { dataTransfer: memberDt, clientY: 0 });
    fireEvent.drop(ryleyRow, { dataTransfer: memberDt, clientY: 0 });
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

    // Esc closes the Teams panel without closing Standup.
    fireEvent.keyDown(screen.getByRole("dialog", { name: /^Standup:/ }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Teams on the route" })).toBeNull();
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

  test("3. Person with no tickets: stop stays on the route with 'needs work' and the box that points to Open work", async () => {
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
    // Nothing to draw a table of: the dashed box stands in its place and points to Open work.
    expect(screen.queryByText("No tickets in this sprint.")).toBeNull();
    expect(document.querySelector(".su-wtable")).toBeNull();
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
    expect(shuffleBtn.textContent?.trim()).toBe("Shuffle");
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

describe("View All mode", () => {
  test("shows every visible person's tickets together, excludes hidden people, keeps trail state sensible, and supports assign + Undo", async () => {
    const base = makeStandup();
    // Hide Elena Brooks (excluded from `people` as the server sends it).
    const visiblePeople = base.people.slice(0, 3); // Ryley, Dana, Kira
    const fixture: StandupData = { ...base, people: visiblePeople };
    mockedFetch.mockResolvedValue(fixture);

    const mp862 = fixture.tickets.find((t) => t.key === "MP-862")!;
    mockedAssign.mockImplementation(async (_key, to) => ({
      ticket: { ...mp862, assignee: to },
      previousAssignee: null,
    }));
    mockedUndo.mockImplementation(async (_key, to, expected) => ({
      ticket: { ...mp862, assignee: to },
      previousAssignee: expected,
    }));

    render(<Standup S={makeStandupCamp({ hidden: ["acc-eb"] })} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    // Advance to Dana Alvarez so Ryley is spoken and current speaker is Dana (index 1).
    fireEvent.click(screen.getByRole("button", { name: "Next · Dana →" }));
    expect(screen.getByRole("heading", { level: 3, name: "Dana Alvarez" })).toBeTruthy();

    // Toggle View All: shows all visible people, hides Elena Brooks, doesn't mark Dana spoken.
    const allBtn = screen.getByRole("button", { name: "All team" });
    fireEvent.click(allBtn);
    expect(allBtn.getAttribute("aria-pressed")).toBe("true");
    const allSection = screen.getByRole("region", { name: "All team members" });
    expect(within(allSection).getByRole("heading", { level: 3, name: "All team" })).toBeTruthy();
    expect(within(allSection).getByRole("article", { name: "Ryley Ameden" })).toBeTruthy();
    expect(within(allSection).getByRole("article", { name: "Dana Alvarez" })).toBeTruthy();
    expect(within(allSection).getByRole("article", { name: "Kira Wu" })).toBeTruthy();
    expect(within(allSection).queryByRole("article", { name: "Elena Brooks" })).toBeNull();
    // Still only 1 of 3 spoken (Dana was NOT marked spoken by switching to All).
    expect(screen.getByText(/1 of 3 have spoken/)).toBeTruthy();
    // Tickets are rendered with the same details (flags, keys).
    expect(within(allSection).getByText("MP-810")).toBeTruthy();
    expect(within(allSection).getByText("MP-829")).toBeTruthy();
    expect(within(allSection).getByText("MP-838")).toBeTruthy();

    // Open work defaults to the active speaker (Dana), can switch target, and assign + Undo works.
    const openPanel = screen.getByRole("complementary", { name: "Open work" });
    const targetSelect = within(openPanel).getByLabelText("Assign open work to") as HTMLSelectElement;
    expect(targetSelect.value).toBe("acc-da");
    fireEvent.change(targetSelect, { target: { value: "acc-kw" } });

    const mp862Btn = within(openPanel).getAllByRole("button").find((b) => rowOf(b)?.textContent?.includes("MP-862"))!;
    fireEvent.click(mp862Btn);
    await waitFor(() => expect(mockedAssign).toHaveBeenCalledWith("MP-862", "acc-kw"));
    const kiraCard = within(allSection).getByRole("article", { name: "Kira Wu" });
    expect(within(kiraCard).getByText("MP-862")).toBeTruthy();

    // Undo rolls it back to Open work.
    const undoBtn = await screen.findByRole("button", { name: "Undo" });
    await waitFor(() => expect((undoBtn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(undoBtn);
    await waitFor(() => expect(mockedUndo).toHaveBeenLastCalledWith("MP-862", null, "acc-kw"));
    expect(within(kiraCard).queryByText("MP-862")).toBeNull();

    // Toggling All off returns straight to Dana Alvarez (spoken count still 1).
    fireEvent.click(allBtn);
    expect(allBtn.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("heading", { level: 3, name: "Dana Alvarez" })).toBeTruthy();
    expect(screen.getByText(/1 of 3 have spoken/)).toBeTruthy();

    // Toggling All on and clicking Focus on Kira exits All to Kira without marking Dana spoken.
    fireEvent.click(allBtn);
    fireEvent.click(screen.getByRole("button", { name: "Focus Kira Wu" }));
    expect(screen.getByRole("heading", { level: 3, name: "Kira Wu" })).toBeTruthy();
    expect(screen.getByText(/1 of 3 have spoken/)).toBeTruthy();
  });
});

describe("Team groups management, trail shading, grouped View All, and grouped shuffle", () => {
  test("creates groups via seed suggestions and custom input, renames, assigns members, shades the trail, groups View All, shuffles contiguously, and deletes back to Ungrouped", async () => {
    const base = makeStandup();
    const four = base.people.slice(0, 4); // Ryley, Dana, Kira, Kenji
    mockedFetch.mockResolvedValue({ ...base, people: four });
    mockedSearch.mockResolvedValue([]);
    mockedSave.mockImplementation(async (patch) => ({
      boardId: 10,
      people: patch.people ?? [],
      hidden: patch.hidden ?? [],
    }));

    render(<Standup S={makeStandupCamp({ boardId: 10 })} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    // No shaded group bands on the route before any groups are assigned.
    expect(document.querySelector(".su-group-bands")).toBeNull();

    // Open Teams panel and create Engineers & QA via one-click seed suggestions, plus a custom group.
    fireEvent.click(screen.getByRole("button", { name: "Teams" }));
    const panel = await screen.findByRole("dialog", { name: "Teams on the route" });
    fireEvent.click(within(panel).getByRole("button", { name: "+ Engineers" }));
    fireEvent.click(within(panel).getByRole("button", { name: "+ QA" }));
    // Created suggestions disappear; UX and Exec remain offered.
    expect(within(panel).queryByRole("button", { name: "+ Engineers" })).toBeNull();
    expect(within(panel).getByRole("button", { name: "+ UX" })).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "+ Exec" })).toBeTruthy();

    // Custom group creation + duplicate rejection.
    const newInput = within(panel).getByLabelText("New group name") as HTMLInputElement;
    fireEvent.change(newInput, { target: { value: "Design" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add group" }));
    const groupList = panel.querySelector(".su-group-list") as HTMLElement;
    expect(within(groupList).getByText("Design")).toBeTruthy();
    fireEvent.change(newInput, { target: { value: "design" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add group" }));
    expect(within(panel).getByRole("alert").textContent).toMatch(/already exists/i);

    // Rename "Design" -> "Product Design" via its ⋯ overflow menu.
    fireEvent.click(within(panel).getByRole("button", { name: "Options for Design" }));
    fireEvent.click(within(panel).getByRole("menuitem", { name: "Rename…" }));
    const renameInput = within(panel).getByLabelText("Rename Design") as HTMLInputElement;
    fireEvent.change(renameInput, { target: { value: "Product Design" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save" }));
    expect(within(groupList).getByText("Product Design")).toBeTruthy();

    // Assign Ryley + Kira to Engineers, Dana to QA; Kenji stays Ungrouped.
    const savedGroups = loadStandupGroups(10);
    const engId = savedGroups.groups.find((g) => g.name === "Engineers")!.id;
    const qaId = savedGroups.groups.find((g) => g.name === "QA")!.id;
    const pdId = savedGroups.groups.find((g) => g.name === "Product Design")!.id;

    fireEvent.change(within(panel).getByLabelText("Group for Ryley Ameden"), { target: { value: engId } });
    fireEvent.change(within(panel).getByLabelText("Group for Kira Wu"), { target: { value: engId } });
    fireEvent.change(within(panel).getByLabelText("Group for Dana Alvarez"), { target: { value: qaId } });

    // Persisted per Jira board in localStorage.
    expect(loadStandupGroups(10).members).toEqual({
      "acc-ra": engId,
      "acc-kw": engId,
      "acc-da": qaId,
    });
    expect(loadStandupGroups(20).groups).toEqual([]);

    // Trail now renders shaded bands with text labels for Engineers, QA, and Ungrouped (not empty Product Design).
    const route = screen.getByRole("navigation", { name: "Standup route" });
    const bands = route.querySelectorAll(".su-group-band");
    expect(bands).toHaveLength(3);
    expect([...bands].map((b) => b.textContent?.trim())).toEqual(["Engineers", "QA", "Ungrouped"]);
    expect(bands[0].className).toContain("su-g0");
    expect(bands[1].className).toContain("su-g1");
    expect(bands[2].className).toContain("su-g-none");
    // Stop aria-label includes the group name (colour is not the only cue).
    expect(within(route).getByRole("button", { name: /Ryley Ameden \(Engineers\):/ })).toBeTruthy();

    // No ↑/↓ arrow buttons on member rows and no Move up/down items in the ⋯ overflow menu; drag QA above Engineers.
    expect(within(panel).queryByRole("button", { name: /^Move .* (up|down)$/ })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Options for QA" }));
    const qaMenu = within(panel).getByRole("menu", { name: "QA options" });
    expect(within(qaMenu).queryByRole("menuitem", { name: "Move up" })).toBeNull();
    expect(within(qaMenu).queryByRole("menuitem", { name: "Move down" })).toBeNull();
    expect(within(qaMenu).getByRole("menuitemcheckbox", { name: /Lock position/ })).toBeTruthy();
    expect(within(qaMenu).getByRole("menuitem", { name: "Rename…" })).toBeTruthy();
    expect(within(qaMenu).getByRole("menuitem", { name: "Delete" })).toBeTruthy();
    fireEvent.keyDown(qaMenu, { key: "Escape" });

    mockedSave.mockClear();
    const groupDt = { types: [STANDUP_GROUP_DRAG], setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const engGroupRow = groupList.querySelector(`[data-group-id="${engId}"]`) as HTMLElement;
    const qaGroupRow = groupList.querySelector(`[data-group-id="${qaId}"]`) as HTMLElement;
    fireEvent.dragStart(qaGroupRow, { dataTransfer: groupDt });
    fireEvent.dragOver(engGroupRow, { dataTransfer: groupDt, clientY: 0 });
    fireEvent.drop(engGroupRow, { dataTransfer: groupDt, clientY: 0 });
    await waitFor(() => expect(mockedSave).toHaveBeenCalledWith({
      people: [
        { id: "acc-da", name: "Dana Alvarez" },
        { id: "acc-ra", name: "Ryley Ameden" },
        { id: "acc-kw", name: "Kira Wu" },
        { id: "acc-kg", name: "Kenji Goto" },
      ],
      hidden: [],
    }));

    // Close Teams panel and open View All: sections are grouped by team group with Ungrouped at the end.
    fireEvent.click(within(panel).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "All team" }));
    const allSection = screen.getByRole("region", { name: "All team members" });
    const groupSections = allSection.querySelectorAll(".su-all-group");
    expect([...groupSections].map((s) => s.getAttribute("aria-label"))).toEqual(["QA", "Engineers", "Ungrouped"]);
    expect(within(groupSections[0] as HTMLElement).getByRole("article", { name: "Dana Alvarez" })).toBeTruthy();
    expect(within(groupSections[1] as HTMLElement).getByRole("article", { name: "Ryley Ameden" })).toBeTruthy();
    expect(within(groupSections[1] as HTMLElement).getByRole("article", { name: "Kira Wu" })).toBeTruthy();
    expect(within(groupSections[2] as HTMLElement).getByRole("article", { name: "Kenji Goto" })).toBeTruthy();

    // Shuffle button keeps Engineers contiguous and Ungrouped at the end.
    mockedSave.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Shuffle order" }));
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    const savedOrder = mockedSave.mock.calls[0][0].people!.map((p) => p.id);
    expect(savedOrder[3]).toBe("acc-kg"); // Ungrouped stays at the end
    const engIndices = [savedOrder.indexOf("acc-ra"), savedOrder.indexOf("acc-kw")].sort((a, b) => a - b);
    expect(engIndices[1] - engIndices[0]).toBe(1); // Engineers stay contiguous

    // Deleting QA via its ⋯ menu moves Dana back to Ungrouped (and deleting unused Product Design works cleanly).
    fireEvent.click(screen.getByRole("button", { name: "Teams" }));
    const panel2 = await screen.findByRole("dialog", { name: "Teams on the route" });
    fireEvent.click(within(panel2).getByRole("button", { name: "Options for Product Design" }));
    fireEvent.click(within(panel2).getByRole("menuitem", { name: "Delete" }));
    fireEvent.click(within(panel2).getByRole("button", { name: "Options for QA" }));
    fireEvent.click(within(panel2).getByRole("menuitem", { name: "Delete" }));
    expect(loadStandupGroups(10).groups.map((g) => g.id)).toEqual([engId]);
    expect(loadStandupGroups(10).members).toEqual({ "acc-ra": engId, "acc-kw": engId });
    expect(pdId).not.toBe(engId);
    const bandsAfter = screen.getByRole("navigation", { name: "Standup route" }).querySelectorAll(".su-group-band");
    expect([...bandsAfter].map((b) => b.textContent?.trim())).toEqual(["Engineers", "Ungrouped"]);
  });

  test("reloads per-board groups cleanly when switching Jira boards", async () => {
    let g10 = createStandupGroup(emptyStandupGroups(), "Core", "g-core").state;
    g10 = setPersonGroup(g10, "acc-ra", "g-core");
    saveStandupGroups(10, g10);

    let g20 = createStandupGroup(emptyStandupGroups(), "Platform", "g-plat").state;
    g20 = setPersonGroup(g20, "acc-ra", "g-plat");
    saveStandupGroups(20, g20);

    const base = makeStandup();
    mockedFetch.mockResolvedValue({ ...base, people: base.people.slice(0, 2) });

    const { rerender } = render(<Standup S={makeStandupCamp({ boardId: 10 })} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });
    expect(screen.getByRole("navigation", { name: "Standup route" }).textContent).toContain("Core");

    rerender(<Standup S={makeStandupCamp({ boardId: 20 })} onClose={() => {}} now={STANDUP_NOW} />);
    await waitFor(() =>
      expect(screen.getByRole("navigation", { name: "Standup route" }).textContent).toContain("Platform"),
    );
    // Board 10's saved groups were not overwritten.
    expect(loadStandupGroups(10).groups[0].name).toBe("Core");
  });

  test("Exec defaults to Lock position in the ⋯ menu, shows dashed border, keeps its dragged slot on shuffle, and Escape closes only the menu", async () => {
    const base = makeStandup();
    const five = base.people.slice(0, 5); // Ryley, Dana, Kira, Kenji, Nadia
    mockedFetch.mockResolvedValue({ ...base, people: five });
    mockedSearch.mockResolvedValue([]);
    mockedSave.mockImplementation(async (patch) => ({
      boardId: 10,
      people: patch.people ?? [],
      hidden: patch.hidden ?? [],
    }));

    render(<Standup S={makeStandupCamp({ boardId: 10 })} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    // Open Teams panel and create Engineers, QA, Exec (so Exec sits at the bottom and defaults locked).
    fireEvent.click(screen.getByRole("button", { name: "Teams" }));
    const panel = await screen.findByRole("dialog", { name: "Teams on the route" });
    fireEvent.click(within(panel).getByRole("button", { name: "+ Engineers" }));
    fireEvent.click(within(panel).getByRole("button", { name: "+ QA" }));
    fireEvent.click(within(panel).getByRole("button", { name: "+ Exec" }));

    // Open Exec's ⋯ menu: Lock position is checked; Escape closes only the menu, leaving Teams dialog open.
    fireEvent.click(within(panel).getByRole("button", { name: "Options for Exec" }));
    const execLockItem = within(panel).getByRole("menuitemcheckbox", { name: /Lock position/ });
    expect(execLockItem.getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(execLockItem, { key: "Escape" });
    expect(within(panel).queryByRole("menu", { name: "Exec options" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Teams on the route" })).toBeTruthy();

    // Exec row has the locked dashed-border class while Engineers does not.
    const savedGroups = loadStandupGroups(10);
    const engId = savedGroups.groups.find((g) => g.name === "Engineers")!.id;
    const qaId = savedGroups.groups.find((g) => g.name === "QA")!.id;
    const execId = savedGroups.groups.find((g) => g.name === "Exec")!.id;
    expect(panel.querySelector(`.su-group-row[data-group-id="${execId}"]`)?.className).toContain("su-group-locked");
    expect(panel.querySelector(`.su-group-row[data-group-id="${engId}"]`)?.className).not.toContain("su-group-locked");

    // Assign Dana + Kira to Engineers, Kenji to QA, Ryley to Exec; Nadia stays Ungrouped.
    fireEvent.change(within(panel).getByLabelText("Group for Dana Alvarez"), { target: { value: engId } });
    fireEvent.change(within(panel).getByLabelText("Group for Kira Wu"), { target: { value: engId } });
    fireEvent.change(within(panel).getByLabelText("Group for Kenji Goto"), { target: { value: qaId } });
    fireEvent.change(within(panel).getByLabelText("Group for Ryley Ameden"), { target: { value: execId } });

    // Wait for assignments to settle; trail band & panel block for Exec both carry .su-group-locked.
    await waitFor(() => {
      const route = screen.getByRole("navigation", { name: "Standup route" });
      expect(route.querySelector(`.su-group-band[data-group-id="${execId}"]`)?.className).toContain("su-group-locked");
    });
    expect(panel.querySelector(`.su-people-group-block[data-group-id="${execId}"]`)?.className).toContain("su-group-locked");

    // Shuffle with Exec locked at the bottom: Exec stays last after Ungrouped.
    mockedSave.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Shuffle order" }));
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    const shuffledIds = mockedSave.mock.calls[0][0].people!.map((p) => p.id);
    expect(shuffledIds[3]).toBe("acc-ny"); // Ungrouped before Exec
    expect(shuffledIds[4]).toBe("acc-ra"); // Exec stays locked at slot 3

    // Drag-reorder locked Exec above the first group in Team groups -> Exec moves to slot 0!
    const groupDt = { types: [STANDUP_GROUP_DRAG], setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const firstGroupRow = panel.querySelectorAll(".su-group-row")[0] as HTMLElement;
    const execGroupRow = panel.querySelector(`.su-group-row[data-group-id="${execId}"]`) as HTMLElement;
    mockedSave.mockClear();
    fireEvent.dragStart(execGroupRow, { dataTransfer: groupDt });
    expect(execGroupRow.className).toContain("dragging");
    fireEvent.dragOver(firstGroupRow, { dataTransfer: groupDt, clientY: 0 });
    expect(firstGroupRow.className).toContain("drop-before");
    fireEvent.drop(firstGroupRow, { dataTransfer: groupDt, clientY: 0 });
    expect(firstGroupRow.className).not.toMatch(/drop-/);
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    expect(mockedSave.mock.calls[0][0].people![0].id).toBe("acc-ra"); // Exec now at slot 0

    // Shuffle again: because Exec is locked at slot 0, it STAYS at slot 0!
    mockedSave.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Shuffle order" }));
    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    const afterTopShuffle = mockedSave.mock.calls[0][0].people!.map((p) => p.id);
    expect(afterTopShuffle[0]).toBe("acc-ra"); // Exec stays locked at slot 0
    expect(afterTopShuffle[4]).toBe("acc-ny"); // Ungrouped at the end

    // Toggle Lock position OFF on Exec via ⋯ menu; persisted state updates and dashed class clears.
    fireEvent.click(within(panel).getByRole("button", { name: "Options for Exec" }));
    fireEvent.click(within(panel).getByRole("menuitemcheckbox", { name: /Lock position/ }));
    expect(loadStandupGroups(10).groups.find((g) => g.id === execId)?.pinLast).toBe(false);
    expect(panel.querySelector(`.su-group-row[data-group-id="${execId}"]`)?.className).not.toContain("su-group-locked");
  });

  test("drag and drop moves members between teams, between specific members, and to/from Ungrouped", async () => {
    const base = makeStandup();
    const four = base.people.slice(0, 4); // Ryley, Dana, Kira, Kenji
    let st = emptyStandupGroups();
    st = createStandupGroup(st, "Engineers", "g-eng").state;
    st = createStandupGroup(st, "QA", "g-qa").state;
    st = setPersonGroup(st, "acc-ra", "g-eng");
    st = setPersonGroup(st, "acc-da", "g-eng");
    st = setPersonGroup(st, "acc-kw", "g-qa");
    st = setPersonGroup(st, "acc-kg", "g-qa");
    saveStandupGroups(10, st);

    mockedFetch.mockResolvedValue({ ...base, people: four });
    mockedSearch.mockResolvedValue([]);
    mockedSave.mockImplementation(async (patch) => ({
      boardId: 10,
      people: patch.people ?? [],
      hidden: patch.hidden ?? [],
    }));

    render(<Standup S={makeStandupCamp({ boardId: 10 })} onClose={() => {}} now={STANDUP_NOW} />);
    await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

    fireEvent.click(screen.getByRole("button", { name: "Teams" }));
    const panel = await screen.findByRole("dialog", { name: "Teams on the route" });

    const memberDt = { types: [STANDUP_MEMBER_DRAG], setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    const memberRow = (name: string) =>
      within(panel).getByText(name, { selector: ".su-people-name" }).closest("li") as HTMLElement;

    // 1. Drag Ryley (Engineers) before Kenji (second member of QA) -> moves into QA between Kira and Kenji!
    const ryleyRow = memberRow("Ryley Ameden");
    const kenjiRow = memberRow("Kenji Goto");
    const qaBlock = panel.querySelector('.su-people-group-block[data-group-id="g-qa"]') as HTMLElement;
    expect(ryleyRow.getAttribute("draggable")).toBe("true");
    fireEvent.dragStart(ryleyRow, { dataTransfer: memberDt });
    expect(ryleyRow.className).toContain("dragging");
    fireEvent.dragOver(kenjiRow, { dataTransfer: memberDt, clientY: 0 });
    expect(kenjiRow.className).toContain("drop-before");
    expect(qaBlock.className).toContain("drop-into");
    fireEvent.drop(kenjiRow, { dataTransfer: memberDt, clientY: 0 });
    expect(kenjiRow.className).not.toMatch(/drop-/);
    expect(qaBlock.className).not.toContain("drop-into");

    expect(loadStandupGroups(10).members["acc-ra"]).toBe("g-qa");
    await waitFor(() => expect(mockedSave).toHaveBeenLastCalledWith({
      people: [
        { id: "acc-da", name: "Dana Alvarez" },
        { id: "acc-kw", name: "Kira Wu" },
        { id: "acc-ra", name: "Ryley Ameden" },
        { id: "acc-kg", name: "Kenji Goto" },
      ],
      hidden: [],
    }));

    // 2. Everyone is grouped, so the empty Ungrouped drop zone is shown; drag Dana into Ungrouped.
    const ungroupedZone = panel.querySelector('.su-people-group-block[data-group-id="ungrouped"]') as HTMLElement;
    expect(ungroupedZone).toBeTruthy();
    mockedSave.mockClear();
    const danaRow = memberRow("Dana Alvarez");
    fireEvent.dragStart(danaRow, { dataTransfer: memberDt });
    fireEvent.dragOver(ungroupedZone, { dataTransfer: memberDt });
    expect(ungroupedZone.className).toContain("drop-into");
    fireEvent.drop(ungroupedZone, { dataTransfer: memberDt });
    expect(loadStandupGroups(10).members["acc-da"]).toBeUndefined();
    await waitFor(() => expect(mockedSave).toHaveBeenCalledWith({
      people: [
        { id: "acc-kw", name: "Kira Wu" },
        { id: "acc-ra", name: "Ryley Ameden" },
        { id: "acc-kg", name: "Kenji Goto" },
        { id: "acc-da", name: "Dana Alvarez" },
      ],
      hidden: [],
    }));

    // 3. Drag Ungrouped Dana onto the empty Engineers row in Team groups to move her back into Engineers.
    mockedSave.mockClear();
    const engTeamRow = panel.querySelector('.su-group-row[data-group-id="g-eng"]') as HTMLElement;
    const danaRow2 = memberRow("Dana Alvarez");
    fireEvent.dragStart(danaRow2, { dataTransfer: memberDt });
    fireEvent.dragOver(engTeamRow, { dataTransfer: memberDt });
    expect(engTeamRow.className).toContain("drop-into");
    fireEvent.drop(engTeamRow, { dataTransfer: memberDt });
    expect(loadStandupGroups(10).members["acc-da"]).toBe("g-eng");
    await waitFor(() => expect(mockedSave).toHaveBeenCalledWith({
      people: [
        { id: "acc-da", name: "Dana Alvarez" },
        { id: "acc-kw", name: "Kira Wu" },
        { id: "acc-ra", name: "Ryley Ameden" },
        { id: "acc-kg", name: "Kenji Goto" },
      ],
      hidden: [],
    }));
  });

  test("the Teams panel hangs from the top right and constrains list rows without horizontal overflow", async () => {
    const stylesDir = join(__dirname, "..", "styles");
    const sheet = (file: string) => readFileSync(join(stylesDir, file), "utf8");
    const style = document.createElement("style");
    style.textContent = [sheet("attachments.css"), sheet("motion.css"), sheet("standup-view.css")].join("\n");
    document.head.appendChild(style);
    try {
      mockedFetch.mockResolvedValue(makeStandup());
      mockedSearch.mockResolvedValue([
        { id: "acc-long", name: "Maximiliano Bartholomew-Fitzgerald", initials: "MB" },
      ]);
      render(<Standup S={makeStandupCamp()} onClose={() => {}} now={STANDUP_NOW} />);
      await screen.findByRole("heading", { level: 3, name: "Ryley Ameden" });

      fireEvent.click(screen.getByRole("button", { name: "Teams" }));
      const panel = await screen.findByRole("dialog", { name: "Teams on the route" });
      await within(panel).findByText("Maximiliano Bartholomew-Fitzgerald");
      const computed = getComputedStyle(panel);

      expect(computed.position).toBe("absolute");
      expect(computed.bottom).toBe("auto");
      expect(computed.left).toBe("auto");
      expect(computed.top).toBe("72px");
      expect(computed.right).toBe("22px");
      expect(computed.boxSizing).toBe("border-box");
      expect(computed.overflowX).toBe("hidden");
      expect(computed.overflowY).toBe("auto");
      expect(computed.maxHeight).toContain("calc(");

      const lists = panel.querySelectorAll(".su-people-list");
      expect(lists.length).toBeGreaterThanOrEqual(2);
      for (const list of lists) {
        const listStyle = getComputedStyle(list);
        expect(listStyle.gridTemplateColumns).toMatch(/^minmax\(0(px)?, 1fr\)$/);
      }

      const row = panel.querySelector(".su-people-list li")!;
      const rowStyle = getComputedStyle(row);
      expect(rowStyle.minWidth).toMatch(/^0(px)?$/);
      expect(rowStyle.flexWrap).toBe("wrap");
      expect(rowStyle.boxSizing).toBe("border-box");

      const name = row.querySelector(".su-people-name")!;
      const nameStyle = getComputedStyle(name);
      expect(nameStyle.minWidth).toMatch(/^0(px)?$/);
      expect(nameStyle.overflow).toBe("hidden");
      expect(nameStyle.textOverflow).toBe("ellipsis");
    } finally {
      style.remove();
    }
  });
});
