// One Outpost ticket over the page: a new one started from a note or a plan, and a done one's debrief.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { loadTickets, newTicket, roughTicket, showTicket, ticketsNow } from "../stores/tickets.store.ts";
import { act } from "react";
import { OutpostTicketDialog } from "./OutpostTicketDialog.tsx";
import { ConfirmHost } from "./Confirm.tsx";
import { MAE, S, mae, setUp, tearDown } from "./tickets.fixtures.ts";

beforeEach(setUp);
afterEach(tearDown);

test("a ticket open: its facts, its status moved in one press, edited and saved, and deleted only after saying yes", async () => {
  const sent: any[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (body) sent.push(body);
    const t = { ...MAE[0], ...(body?.action === "update" ? body.patch ?? body : {}) };
    return new Response(JSON.stringify({ tickets: body?.action === "remove" ? MAE.slice(1) : [t, MAE[1]] }));
  }));
  const onStart = vi.fn();
  render(<><OutpostTicketDialog S={S(false)} onStart={onStart} onOpenConversation={() => {}} /><ConfirmHost /></>);
  act(() => showTicket("MAE-2"));
  const dialog = screen.getByRole("dialog", { name: "Tidy the settings page" });
  expect(dialog.querySelector(".pc-no")!.textContent).toBe("MAE-2"); // the key, quiet, before the title
  expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Start work…" }));
  const facts = [...dialog.querySelectorAll(".pc-facts dt")].map((d) => `${d.textContent}: ${d.nextElementSibling!.textContent}`);
  expect(facts.slice(0, 3)).toEqual(["Status: To do", "Priority: High", "Project: Web app"]);
  expect([...dialog.querySelectorAll(".pc-crit li")].map((l) => l.textContent)).toEqual(["Every page has a heading"]);
  // The status, one press under the head.
  fireEvent.click(within(within(dialog).getByRole("group", { name: "Status" })).getByRole("button", { name: "In progress" }));
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ key: "MAE-2", status: "doing" }));
  // Edit: the same dialog as a form. Filing it with no title says so in the foot, and nothing is sent.
  fireEvent.click(within(dialog).getByRole("button", { name: "Edit" }));
  const form = screen.getByRole("dialog", { name: "Edit MAE-2" });
  expect((within(form).getByLabelText("Criterion 1") as HTMLInputElement).value).toBe("Every page has a heading");
  fireEvent.change(within(form).getByLabelText("Title"), { target: { value: " " } });
  const before = sent.length;
  fireEvent.click(within(form).getByRole("button", { name: "Save" }));
  expect(within(form).getByRole("alert").textContent).toBe("Give the ticket a title.");
  expect(sent.length).toBe(before);
  fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "Tidy every settings page" } });
  expect(within(form).queryByRole("alert")).toBeNull();
  fireEvent.click(within(form).getByLabelText("Include: Every page has a heading")); // unticked: kept in the form, not filed
  fireEvent.click(within(form).getByRole("button", { name: "Add one" }));
  fireEvent.change(within(form).getByLabelText("Criterion 2"), { target: { value: "Every page has a search" } });
  fireEvent.submit(form);
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ key: "MAE-2", title: "Tidy every settings page", criteria: ["Every page has a search"] }));
  // Delete asks first; No keeps it.
  const open = await screen.findByRole("dialog", { name: /^Tidy/ });
  fireEvent.click(within(open).getByRole("button", { name: "Delete this ticket" }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByText("Delete MAE-2?")).toBeNull());
  expect(sent.some((b) => b.action === "remove")).toBe(false);
  fireEvent.click(within(open).getByRole("button", { name: "Delete this ticket" }));
  fireEvent.click(await screen.findByRole("button", { name: "Delete ticket" }));
  await waitFor(() => expect(sent.some((b) => b.action === "remove" && b.key === "MAE-2")).toBe(true));
  await waitFor(() => expect(ticketsNow().showing).toBeNull());
});

test("New ticket: filed with no title, the foot says so; with one, it's filed and opens", async () => {
  const sent = startFrom(new Promise(() => {}));
  const form = await screen.findByRole("dialog", { name: "New ticket" });
  expect(document.activeElement).toBe(within(form).getByLabelText("Title"));
  fireEvent.click(within(form).getByRole("button", { name: "File the ticket" }));
  expect(within(form).getByRole("alert").textContent).toBe("Give the ticket a title.");
  expect(sent.some((c) => c.body?.action === "create")).toBe(false);
  fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "Dark mode" } });
  fireEvent.click(within(form).getByRole("button", { name: "File the ticket" }));
  await waitFor(() => expect(sent.find((c) => c.body?.action === "create")!.body).toMatchObject({ title: "Dark mode", criteria: [] }));
  await waitFor(() => expect(ticketsNow().showing).toEqual({ key: "MAE-3" })); // the made one, open
});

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
// The acceptance criteria, a row each, as one line apiece.
const criteria = () => screen.getAllByLabelText(/^Criterion \d/).map((i) => (i as HTMLInputElement).value).join("\n");

test("a note fills the new ticket at once, and Mae's write-up then changes only what you haven't", async () => {
  let done!: (d: object) => void;
  const sent = startFrom(new Promise((r) => { done = r; }));
  const pick = await screen.findByLabelText(/^Start from/);
  await waitFor(() => expect(pick.querySelectorAll("option").length).toBe(3)); // nothing, the note, the plan
  fireEvent.change(pick, { target: { value: "note:n1" } });
  expect(value("Title")).toBe("Dark mode");
  expect(criteria()).toBe("Follows the system\nCan be forced on in Settings");
  expect(screen.getByRole("status").textContent).toMatch(/writing the rest/);
  fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: "Dark theme" } }); // yours now
  done({ title: "Add dark mode", criteria: ["Follows the system setting", "Can be forced on"], description: "Asked for often.", priority: "medium", labels: ["ui"] });
  await waitFor(() => expect(criteria()).toBe("Follows the system setting\nCan be forced on"));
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
  expect(criteria()).toBe("Move the nav into its own file\nAdd a test");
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

test("a new ticket takes files: each is uploaded as it's added, filed with the ticket, and shown on it", async () => {
  const sent: any[] = [];
  let uploads = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/api/upload")) {
      const name = decodeURIComponent((init!.headers as Record<string, string>)["x-upload-name"]);
      uploads++;
      return new Response(JSON.stringify({ path: `camp/uploads/2026-12-23-abc123/${name}`, name, size: 3, batch: "2026-12-23-abc123", image: name.endsWith(".png") }));
    }
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    if (body?.action) sent.push(body);
    const made = { ...MAE[0], key: "OP-9", title: body?.title, files: body?.files };
    return new Response(JSON.stringify(body?.action === "create" ? { ticket: made, tickets: [made, ...MAE] } : { tickets: MAE, plans: [], notes: [] }));
  }));
  render(<OutpostTicketDialog S={S(false)} onOpenConversation={() => {}} />);
  act(() => newTicket());
  const form = screen.getByRole("dialog", { name: "New ticket" });
  fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "Match the design" } });
  const pick = form.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(pick, { target: { files: [new File(["png"], "design.png", { type: "image/png" }), new File(["# Spec"], "spec.md", { type: "text/markdown" })] } });
  const chips = () => within(within(screen.getByRole("dialog")).getByLabelText("Attached files"));
  await waitFor(() => expect(uploads).toBe(2));
  await waitFor(() => expect(chips().getByText("spec.md")).toBeTruthy());
  // One taken off before filing isn't filed.
  fireEvent.click(chips().getAllByRole("button", { name: /remove/i })[1]);
  fireEvent.submit(form);
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ action: "create", title: "Match the design", files: [{ name: "design.png", path: "camp/uploads/2026-12-23-abc123/design.png" }] }));
  // Filed: the ticket opens, with its file on it.
  const open = await screen.findByRole("dialog", { name: "Match the design" });
  expect(within(open).getByText("Files (1)")).toBeTruthy();
  expect(within(open).getByLabelText("Attached files").textContent).toContain("design.png");
});
