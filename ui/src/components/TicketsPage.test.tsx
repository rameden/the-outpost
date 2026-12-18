// The Tickets page: Mae's own tickets and Jira's as one set of cards, Mae's carrying Mae's mark,
// narrowed to one kind or the other with the Outpost / Jira chips. (Jira's side in full: JiraPage.test.tsx.)
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadTickets, ticketsNow } from "../stores/tickets.store.ts";
import { TicketsPage } from "./TicketsPage.tsx";
import { ConfirmHost } from "./Confirm.tsx";
import { JIRA, MAE, S, calls, jira, mae, setUp, tearDown } from "./tickets.fixtures.ts";

beforeEach(setUp);
afterEach(tearDown);

const show = (connected = true) => render(<TicketsPage S={S(connected)} onAttach={() => {}} refresh={() => {}} onStart={() => {}} />);
// Each ticket is a Plate; its key is the start of its title button's name.
const keyOf = (c: Element) => c.querySelector("[data-key]")!.getAttribute("aria-label")!.split(":")[0];
const cards = () => [...document.querySelectorAll(".ticket-plate")].map((c) => `${c.querySelector(".outpost-mark") ? "◉ " : ""}${keyOf(c)}`);
const plate = (name: string | RegExp) => screen.getByRole("button", { name }).closest(".pc-plate")!;

test("Mae's tickets and Jira's are one set of cards, what's being worked on first, Mae's marked as hers", async () => {
  show();
  await waitFor(() => expect(cards()).toEqual(["◉ MAE-1", "MP-544", "◉ MAE-2", "MP-601"]));
  const card = plate("MAE-2: Tidy the settings page");
  expect(card.querySelector(".outpost-mark")!.getAttribute("aria-label")).toBe("Outpost ticket");
  expect(card.textContent).toContain("To do");
  expect(card.querySelector(".pc-ticket__state")!.textContent).toMatch(/^To do · (.+ · )?changed /);
  expect(card.querySelector(".pc-ticket__foot")!.textContent).toBe("Web app · 1 criterion");
  expect(screen.getByText("4 tickets")).toBeTruthy();
});

test("a ticket that isn't done and hasn't changed in a month or more says how long it's been quiet, not just a date", async () => {
  const old = { ...jira("MP-12", "Old one", "doing", "In Progress"), updated: "2026-06-02T10:00:00.000Z" };
  const doneOld = { ...jira("MP-13", "Shipped long ago", "done", "Done"), updated: "2026-01-02T10:00:00.000Z" };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url === "/api/tickets"
    ? { tickets: [mae("MAE-9", "Forgotten", "todo", { updated: "2025-10-01T09:00:00.000Z" })] }
    : { jql: "", saved: "", tickets: [...JIRA, old, doneOld], more: false }))));
  await loadTickets();
  show();
  await waitFor(() => expect(screen.getByRole("button", { name: "MP-12: Old one" })).toBeTruthy());
  expect(plate("MP-12: Old one").querySelector(".pc-ticket__state")!.textContent).toBe("In Progress · High · quiet for 5 months");
  expect(plate("MAE-9: Forgotten").textContent).toMatch(/quiet for a year$/);
  expect(plate("MP-544: Open button on file citations").textContent).toMatch(/changed /); // four days back: just the date
  expect(plate("MP-544: Open button on file citations").textContent).not.toMatch(/quiet/);
  expect(plate("MP-13: Shipped long ago").textContent).not.toMatch(/quiet/); // done: nothing to move
});

test("the Outpost / Jira chips narrow the page to one kind, and the choice is kept", async () => {
  show();
  await waitFor(() => expect(cards().length).toBe(4));
  fireEvent.click(screen.getByRole("button", { name: /^Outpost/ }));
  expect(cards()).toEqual(["◉ MAE-1", "◉ MAE-2"]);
  expect(screen.getByText("2 of 4")).toBeTruthy();
  expect(document.querySelector(".jira-using")).toBeNull(); // Jira's filter has nothing to do with these
  expect(localStorage.getItem("camp-tickets-source")).toBe("outpost");
  fireEvent.click(screen.getByRole("button", { name: /^Jira/ }));
  expect(cards()).toEqual(["MP-544", "MP-601"]);
  expect(screen.queryByLabelText("Project")).toBeNull(); // Jira's tickets are in no camp project
  fireEvent.click(screen.getByRole("button", { name: /^Jira/ })); // again: both
  expect(cards().length).toBe(4);
  // A project is Mae's to have: choosing one leaves Jira's out.
  fireEvent.change(screen.getByLabelText("Project"), { target: { value: "p1" } });
  expect(cards()).toEqual(["◉ MAE-2"]);
});

test("without Jira it's Mae's tickets alone: no chips to choose between, no Jira to ask", async () => {
  show(false);
  await waitFor(() => expect(cards()).toEqual(["◉ MAE-1", "◉ MAE-2"]));
  expect(calls.some((u) => u.startsWith("/api/jira"))).toBe(false);
  expect(screen.queryByRole("group", { name: "Whose tickets" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "MAE-1: Write the tour" }));
  expect(ticketsNow().showing).toEqual({ key: "MAE-1" }); // it opens over the page, wherever you are
});


test("keyboard: Enter opens a card, the arrows walk the cards, Shift and an arrow move a Mae ticket along", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url === "/api/tickets") return new Response(JSON.stringify({ tickets: MAE, ticket: { ...MAE[0], status: "doing" } }));
    return new Response(JSON.stringify({ jql: "", saved: "", tickets: JIRA, more: false }));
  }));
  show();
  await waitFor(() => expect(cards().length).toBe(4));
  const first = screen.getByRole("button", { name: "MAE-1: Write the tour" });
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(document.activeElement!.getAttribute("aria-label")).toBe("MP-544: Open button on file citations");
  fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
  expect(document.activeElement).toBe(first);
  // Shift+Right moves the Mae ticket on a state (To do → In progress), and says so aloud.
  const todo = screen.getByRole("button", { name: "MAE-2: Tidy the settings page" });
  fireEvent.keyDown(todo, { key: "ArrowRight", shiftKey: true });
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("MAE-2 moved to In progress"));
  expect(calls).toContain("POST /api/tickets");
  // A Jira card isn't moved from here.
  const before = calls.length;
  fireEvent.keyDown(screen.getByRole("button", { name: "MP-601: Fix the nav" }), { key: "ArrowRight", shiftKey: true });
  expect(calls.length).toBe(before);
});

test("an Outpost ticket is deleted from its card, by its bin or the Delete key, only after saying yes; a Jira card has neither", async () => {
  let left = MAE;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push(`${init?.method ?? "GET"} ${url}${body.action ? ` ${body.action} ${body.key}` : ""}`);
    if (url === "/api/tickets") {
      if (body.action === "remove") left = left.filter((t) => t.key !== body.key);
      return new Response(JSON.stringify({ tickets: left, ok: true }));
    }
    return new Response(JSON.stringify({ jql: "", saved: "", tickets: JIRA, more: false }));
  }));
  render(<><TicketsPage S={S(true)} onAttach={() => {}} refresh={() => {}} onStart={() => {}} /><ConfirmHost /></>);
  await waitFor(() => expect(cards().length).toBe(4));
  expect(screen.queryByRole("button", { name: "Delete MP-544" })).toBeNull();
  // The bin asks first; saying no leaves the ticket be.
  fireEvent.click(screen.getByRole("button", { name: "Delete MAE-2" }));
  await screen.findByText("Delete MAE-2?");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByText("Delete MAE-2?")).toBeNull());
  expect(calls.some((c) => c.includes("remove"))).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Delete MAE-2" }));
  fireEvent.click(await screen.findByRole("button", { name: "Delete ticket" }));
  await waitFor(() => expect(cards()).toEqual(["◉ MAE-1", "MP-544", "MP-601"]));
  expect(calls).toContain("POST /api/tickets remove MAE-2");
  expect(screen.getByRole("status").textContent).toBe("MAE-2 deleted");
  // The Delete key on a focused card does the same, and focus goes on to the next card.
  const first = screen.getByRole("button", { name: "MAE-1: Write the tour" });
  first.focus();
  fireEvent.keyDown(first, { key: "Delete" });
  fireEvent.click(await screen.findByRole("button", { name: "Delete ticket" }));
  await waitFor(() => expect(cards()).toEqual(["MP-544", "MP-601"]));
  expect(document.activeElement!.getAttribute("aria-label")).toBe("MP-544: Open button on file citations");
  // On a Jira card the key does nothing.
  const before = calls.length;
  fireEvent.keyDown(screen.getByRole("button", { name: "MP-601: Fix the nav" }), { key: "Delete" });
  expect(screen.queryByText(/^Delete MP-601/)).toBeNull();
  expect(calls.length).toBe(before);
});

test("the Jira filter is changed on this page, folded away until asked for", async () => {
  show();
  await waitFor(() => expect(cards().length).toBe(4));
  expect(screen.queryByLabelText("Filter (JQL)")).toBeNull();
  const open = screen.getByRole("button", { name: "Change the filter" });
  expect(open.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(open);
  expect((screen.getByLabelText("Filter (JQL)") as HTMLInputElement).value).toBe("assignee = currentUser()");
  expect(screen.getByRole("button", { name: "Hide the filter" }).getAttribute("aria-expanded")).toBe("true");
});
