// Whose tickets count when nobody is watching: the list under Jira and under Linear in Settings.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";

const asked: { title: string; body?: string; more?: ReactNode }[] = [];
let yes = true;
vi.mock("./Confirm.tsx", () => ({ ask: async (q: { title: string; body?: string; more?: ReactNode }) => { asked.push(q); return yes; } }));
// What the question lists under its one line, as text: one fact to a line.
const facts = (q: { more?: ReactNode }) => renderToStaticMarkup(<>{q.more}</>).replace(/<\/li>/g, "\n").replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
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
  expect(asked[0].body).toMatch(/added by Jira's own id for them, not by name: a name is the account's own to choose/);
  expect(facts(asked[0])).toMatch(/Jira says of this account: Sam, no email shown, id sam-2\./); // beside the name, what he didn't choose
  expect(screen.getByRole("group", { name: "Whose tickets count" }).textContent).toMatch(/goes by who Jira says created it\. One made in your name or a listed person's by something else \(a mail handler, an automation rule.*If this connection uses a bot's token, the bot is "you"\./);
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
  expect(kept.textContent).toBe("Sam · id sam-2"); // with what the account didn't choose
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
  expect(list.textContent).toBe("Dana Smith (APP-2) · id dana-9");
  fireEvent.click(screen.getByRole("button", { name: /Dana Smith/ }));
  await waitFor(() => expect(calls.at(-1)).toEqual({ url: "/api/jira/people", body: { add: { id: "dana-9", name: "Dana Smith" } } }));
  // Jira was asked who that id is first; it couldn't say, and the question says what that leaves you with.
  expect(calls.at(-2)!.url).toBe("/api/jira/people?id=dana-9");
  expect(facts(asked[0])).toMatch(/Jira couldn't be asked about this account\. All that's known is the name the ticket showed \(Dana Smith\), which the account chose, and Jira's id for it: dana-9\. Check that id against their profile in Jira before adding\./);
  expect(facts(asked[0])).toMatch(/APP-2 was left alone and stays that way: adding them doesn't start it\. Ask for it yourself if you want the work\./);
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

test("someone who took a colleague's name is shown for who they are before they're added", async () => {
  // Sam is listed. A customer's account calling itself Sam files a ticket that's left alone.
  const imposter = { id: "cust-66", name: "Sam", email: "sam@elsewhere.example", kind: "customer" };
  const bot = { id: "bot-7", name: "Ryley", kind: "app" };
  answer = (url, body) => (body ? { json: { people: [] } }
    : url.includes("id=cust-66") ? { json: { person: imposter } }
    : { json: { people: [], me: ME, found: [bot, { id: "sam-3", name: "sam", email: "sam.b@acme.co" }] } });
  const left = { name: "tickets", kind: "jira", outside: [{ id: "APP-9", on: "APP-9", what: "ticket", who: "Sam", whoId: "cust-66", why: "Sam created it", url: "https://x.atlassian.net/browse/APP-9" }] };
  render(<TicketPeople S={S({ triggers: [left], ticketPeople: { jira: [{ ...SAM, email: "sam@acme.co" }], linear: [] } })} tracker="jira" refresh={() => {}} />);
  // On the list and among those offered, each name has beside it what the account didn't choose.
  expect(screen.getByRole("list", { name: "People whose tickets count" }).textContent).toBe("Sam · sam@acme.co");
  expect(screen.getByRole("list", { name: "People behind what was left alone" }).textContent).toBe("Sam (APP-9) · id cust-66");
  expect((await screen.findByRole("list", { name: "People in Jira to add" })).textContent).toBe("Ryley · app, id bot-7sam · sam.b@acme.co");

  yes = false;
  fireEvent.click(screen.getByRole("button", { name: /Sam \(APP-9\)/ }));
  await waitFor(() => expect(asked.length).toBe(1));
  const said = facts(asked[0]);
  expect(said).toMatch(/Jira says of this account: Sam, sam@elsewhere\.example, id cust-66\./);
  expect(said).toMatch(/This is not the Sam already on your list \(sam@acme\.co\): it's another account with the same name\./);
  expect(said).toMatch(/Jira has another account called sam \(sam\.b@acme\.co\)\. Be sure which one this is\./);
  expect(said).toMatch(/It's a customer account, from outside your organisation\./);
  expect(said).toMatch(/APP-9 was left alone and stays that way/);
  expect(calls.some((c) => c.body)).toBe(false); // turned down: nothing added

  // An app's account using your own name says both.
  fireEvent.click(screen.getByRole("button", { name: /Ryley · app/ }));
  await waitFor(() => expect(asked.length).toBe(2));
  expect(facts(asked[1])).toMatch(/This is not you: it's another account using your name\./);
  expect(facts(asked[1])).toMatch(/It's an app or automation account\. It passes on whatever it's fed/);
  // Added, it's kept with what the tracker said of it.
  yes = true;
  fireEvent.click(screen.getByRole("button", { name: /Ryley · app/ }));
  await waitFor(() => expect(calls.at(-1)).toEqual({ url: "/api/jira/people", body: { add: bot } }));
});
