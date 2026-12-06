// One Outpost ticket over the page: a new one started from a note or a plan, and a done one's debrief.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { loadTickets, newTicket, roughTicket, showTicket, ticketsNow } from "../stores/tickets.store.ts";
import { OutpostTicketDialog } from "./OutpostTicketDialog.tsx";
import { MAE, S, mae, setUp, tearDown } from "./tickets.fixtures.ts";

beforeEach(setUp);
afterEach(tearDown);

// New ticket, started from a note or a plan.
const NOTE = { id: "n1", title: "Dark mode", text: "People keep asking for it.\n- [ ] Follows the system\n- [ ] Can be forced on in Settings", created: "2026-11-10T09:00:00.000Z", updated: "2026-11-12T09:00:00.000Z" };
const PLAN = { id: "a3", body: "1. Move the nav into its own file\n2. Add a test", time: "2026-11-11T09:00:00.000Z", conversation: "c1", conversationTitle: "Fix the nav", project: "p1" };
function startFrom(draft: Promise<object>) {
  const sent: { url: string; body: any }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    sent.push({ url, body });
    if (url === "/api/notes") return new Response(JSON.stringify({ notes: [NOTE] }));
    if (url === "/api/tickets/plans") return new Response(JSON.stringify({ plans: [PLAN] }));
    if (url === "/api/tickets/draft") return new Response(JSON.stringify({ ok: true, drafts: [await draft] }));
    if (url === "/api/tickets" && body?.action === "create") return new Response(JSON.stringify({ tickets: MAE, ticket: { ...MAE[0], key: "MAE-3" } }));
    return new Response(JSON.stringify({ tickets: MAE }));
  }));
  render(<OutpostTicketDialog S={S(false)} onOpenConversation={() => {}} />);
  newTicket();
  return sent;
}
const value = (label: string) => (screen.getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement).value;

test("a note fills the new ticket at once, and Mae's write-up then changes only what you haven't", async () => {
  let done!: (d: object) => void;
  const sent = startFrom(new Promise((r) => { done = r; }));
  const pick = await screen.findByLabelText(/^Start from/);
  await waitFor(() => expect(pick.querySelectorAll("option").length).toBe(3)); // nothing, the note, the plan
  fireEvent.change(pick, { target: { value: "note:n1" } });
  expect(value("Title")).toBe("Dark mode");
  expect(value("Acceptance criteria")).toBe("Follows the system\nCan be forced on in Settings");
  expect(screen.getByRole("status").textContent).toMatch(/writing the rest/);
  fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Dark theme" } }); // yours now
  done({ title: "Add dark mode", criteria: ["Follows the system setting", "Can be forced on"], description: "Asked for often.", priority: "medium", labels: ["ui"] });
  await waitFor(() => expect(value("Acceptance criteria")).toBe("Follows the system setting\nCan be forced on"));
  expect(value("Title")).toBe("Dark theme");
  expect(value("Priority")).toBe("medium");
  expect(value("Labels")).toBe("ui");
  expect(value("Description")).toBe("Asked for often.");
  expect(sent.find((c) => c.url === "/api/tickets/draft")!.body).toMatchObject({ kind: "note", title: "Dark mode", one: true });
  fireEvent.click(screen.getByRole("button", { name: "File the ticket" }));
  await waitFor(() => expect(sent.some((c) => c.body?.action === "create")).toBe(true));
  expect(sent.find((c) => c.body?.action === "create")!.body).toMatchObject({ title: "Dark theme", priority: "medium", from: { kind: "note", id: "n1", title: "Dark mode" } });
});

test("a plan fills it from its conversation, in its project, and can be split into several instead", async () => {
  const failing = Promise.reject(new Error("no model here"));
  failing.catch(() => {}); // (it's the page that hears of it)
  startFrom(failing);
  const pick = await screen.findByLabelText(/^Start from/);
  await waitFor(() => expect(pick.querySelectorAll("option").length).toBe(3));
  fireEvent.change(pick, { target: { value: "plan:a3" } });
  expect(value("Title")).toBe("Fix the nav");
  expect(value("Project")).toBe("p1");
  expect(value("Acceptance criteria")).toBe("Move the nav into its own file\nAdd a test");
  await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/text only/)); // the model failed: what's there stays
  expect(value("Title")).toBe("Fix the nav");
  fireEvent.click(screen.getByRole("button", { name: "Make several tickets of it instead" }));
  expect(ticketsNow().showing).toBeNull();
  expect(ticketsNow().drafting).toMatchObject({ kind: "plan", project: "p1", from: { kind: "plan", id: "c1", title: "Fix the nav" } });
});

test("a done ticket the crew worked on shows how they did, and can be debriefed on the spot", async () => {
  const done = mae("MAE-4", "Add an Open button", "done", { done: "2026-11-12T09:00:00.000Z" });
  const debrief = { key: "MAE-4", written: "2026-11-12T09:02:00.000Z", conversations: 1, runs: 3, asks: 2, quests: 2, cost: 1,
    well: ["The button landed in the first quest."], better: ["The test was left out until the review."], proposed: [{ where: "agent:quartermaster", name: "Quartermaster's memory", text: "Brief a test as its own step." }] };
  const posted: string[] = [];
  let written: object | null = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/debrief" && init?.body) { posted.push(String(init.body)); written = debrief; return new Response(JSON.stringify({ debrief })); }
    if (url.startsWith("/api/debrief?key=MAE-4")) return new Response(JSON.stringify({ debrief: written }));
    return new Response(JSON.stringify({ tickets: [done, ...MAE] }));
  }));
  await loadTickets();
  const worked = { ...S(false), history: { ...S(false).history, conversations: [{ id: "c1", title: "Open button", ticket: "MAE-4", updated: "2026-11-12T08:00:00.000Z" }] } } as unknown as CampState;
  render(<OutpostTicketDialog S={worked} onOpenConversation={() => {}} />);
  showTicket("MAE-4");
  expect(await screen.findByText(/Not debriefed yet/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Debrief now" }));
  expect(await screen.findByText("The test was left out until the review.")).toBeTruthy();
  expect(posted).toEqual(['{"key":"MAE-4"}']);
  expect(screen.getByText(/3 expeditions \(2 typed by you\) and 2 quests, costing \$1\.00/)).toBeTruthy();
  expect(screen.getByText("Brief a test as its own step.", { exact: false }).textContent).toBe("Quartermaster's memory: Brief a test as its own step.");
  expect(screen.getByRole("button", { name: "Debrief again" })).toBeTruthy();
});

test("the quick fill: a title, the checklist or list as the criteria, and the rest as the description", () => {
  expect(roughTicket("# Dark mode\n\nWanted.\n- [x] One\n- Two", "Dark mode")).toEqual({ title: "Dark mode", criteria: ["One"], description: "Wanted.\n- [x] One\n- Two" });
  expect(roughTicket("Tidy up\n1. **First**\n2. Second\n   - nested")).toEqual({ title: "Tidy up", criteria: ["First", "Second"], description: "1. **First**\n2. Second\n   - nested" });
  // A plan's own heading says more than its conversation's name.
  expect(roughTicket("Plan: Banner toggle\n\n1. Add it", "lets write up a plan").title).toBe("Banner toggle");
  expect(roughTicket("## Banner toggle\n- Add it", "lets write up a plan")).toEqual({ title: "Banner toggle", criteria: ["Add it"], description: "- Add it" });
});
