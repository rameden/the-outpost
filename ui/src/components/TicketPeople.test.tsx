// Whose tickets count when nobody is watching: the list under Jira and under Linear in Settings.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";

const asked: { title: string; body?: string }[] = [];
let yes = true;
vi.mock("./Confirm.tsx", () => ({ ask: async (q: { title: string; body?: string }) => { asked.push(q); return yes; } }));
const { TicketPeople } = await import("./TicketPeople.tsx");

const calls: { url: string; body?: any }[] = [];
let answer: (url: string, body?: any) => { status?: number; json: unknown } = () => ({ json: {} });
beforeEach(() => {
  calls.length = 0; asked.length = 0; yes = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const a = answer(url, body);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ME = { id: "me-1", name: "Ryley" }, SAM = { id: "sam-2", name: "Sam" }, ANA = { id: "ana-3", name: "Ana" };
const S = (more: Record<string, unknown> = {}) => ({ triggers: [], ticketPeople: { jira: [], linear: [] }, ...more }) as unknown as CampState;
const offer = (found = [SAM, ANA]) => (url: string, body?: any) => (body ? { json: { people: [] } } : { json: { people: [], me: ME, found } });

test("with nobody listed it says only your own tickets start work, and offers Jira's own people", async () => {
  answer = offer();
  const refresh = vi.fn();
  render(<TicketPeople S={S()} tracker="jira" refresh={refresh} />);
  const group = screen.getByRole("group", { name: "Whose tickets count" });
  await screen.findByRole("list", { name: "People in Jira to add" });
  expect(group.textContent).toMatch(/You always count \(Ryley\)\. Nobody else is listed, so only your own tickets start work by themselves\./);
  expect(calls[0].url).toBe("/api/jira/people?q=");
  expect(screen.queryByRole("list", { name: "People whose tickets count" })).toBeNull();

  // Adding someone asks first, and says what it lets them do.
  yes = false;
  fireEvent.click(screen.getByRole("button", { name: /Sam/ }));
  await waitFor(() => expect(asked.length).toBe(1));
  expect(asked[0].title).toBe("Let what Sam writes in Jira start work by itself?");
  expect(asked[0].body).toMatch(/A trigger will start work on tickets Sam creates, with nobody reading them first/);
  expect(calls.length).toBe(1); // turned down: nothing sent
  yes = true;
  fireEvent.click(screen.getByRole("button", { name: /Sam/ }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(calls.at(-1)).toEqual({ url: "/api/jira/people", body: { add: SAM } }); // by Jira's id for him
});

test("the people listed can each be taken off, and aren't offered again", async () => {
  answer = offer();
  const refresh = vi.fn();
  render(<TicketPeople S={S({ ticketPeople: { jira: [], linear: [SAM] } })} tracker="linear" refresh={refresh} />);
  await screen.findByRole("list", { name: "People in Linear to add" });
  expect(screen.getByRole("group", { name: "Whose issues count" }).textContent).not.toMatch(/Nobody else is listed/);
  const kept = screen.getByRole("list", { name: "People whose issues count" });
  expect(kept.textContent).toMatch(/Sam/);
  expect(screen.getByRole("list", { name: "People in Linear to add" }).textContent).not.toMatch(/Sam/);
  fireEvent.click(kept.querySelector("button")!);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(calls.at(-1)).toEqual({ url: "/api/linear/people", body: { remove: "sam-2" } });
  expect(asked.length).toBe(0); // taking someone off narrows it: no question
});

test("whoever is behind a ticket a trigger left alone is offered first, by the id the tracker gave", async () => {
  answer = offer([]);
  const left = { name: "tickets", kind: "jira", outside: [
    { id: "APP-2", on: "APP-2", what: "ticket", who: "Dana Smith", whoId: "dana-9", why: "Dana Smith created it", url: "https://x.atlassian.net/browse/APP-2" },
    { id: "APP-3", on: "APP-3", what: "ticket", who: "", why: "it came to match with no change on record", url: "https://x.atlassian.net/browse/APP-3" }, // nobody to add
    { id: "APP-4", on: "APP-4", what: "ticket", who: "Sam", whoId: "sam-2", why: "Sam created it", url: "https://x.atlassian.net/browse/APP-4" }, // listed since
  ] };
  const other = { name: "issues", kind: "linear", outside: [{ id: "ENG-1", on: "ENG-1", what: "ticket", who: "Lee", whoId: "lee-1", why: "Lee created it", url: "" }] };
  render(<TicketPeople S={S({ triggers: [left, other], ticketPeople: { jira: [SAM], linear: [] } })} tracker="jira" refresh={() => {}} />);
  const list = screen.getByRole("list", { name: "People behind what was left alone" });
  expect(list.textContent).toBe("Dana Smith (APP-2)");
  fireEvent.click(screen.getByRole("button", { name: /Dana Smith/ }));
  await waitFor(() => expect(calls.at(-1)).toEqual({ url: "/api/jira/people", body: { add: { id: "dana-9", name: "Dana Smith" } } }));
  expect(await screen.findByRole("status")).toHaveProperty("textContent", "Jira lists nobody.");
});

test("a search by name asks the tracker, and what it can't do is said", async () => {
  answer = (url) => (url.includes("q=dan") ? { json: { people: [], me: ME, found: [], problem: "Jira isn't connected." } } : { json: { people: [], me: ME, found: [ANA] } });
  render(<TicketPeople S={S()} tracker="jira" refresh={() => {}} />);
  await screen.findByRole("button", { name: /Ana/ });
  fireEvent.change(screen.getByLabelText("Part of a name in Jira"), { target: { value: " dan " } });
  fireEvent.submit(screen.getByRole("form", { name: "Find someone in Jira" }));
  await screen.findByText("Jira couldn't list people: Jira isn't connected.");
  expect(calls.at(-1)!.url).toBe("/api/jira/people?q=dan");
  expect(screen.queryByRole("button", { name: /Ana/ })).toBeNull();

  // Adding from another machine is refused by the outpost, and its words are shown.
  answer = (url, body) => (body ? { status: 403, json: { error: "Someone is added to the people whose tickets count only on the outpost's own machine: open Settings in a browser there." } } : { json: { people: [], me: ME, found: [ANA] } });
  fireEvent.change(screen.getByLabelText("Part of a name in Jira"), { target: { value: "" } });
  fireEvent.submit(screen.getByRole("form", { name: "Find someone in Jira" }));
  fireEvent.click(await screen.findByRole("button", { name: /Ana/ }));
  await screen.findByText(/only on the outpost's own machine/);
});
