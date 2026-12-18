// The Tickets page's tracker side: the tickets Jira's (and Linear's) filter pulls in as cards, following the
// camp's filter, narrowing what's on the page, and one ticket opened in full from the tracker it's in.
// (Mae's own: TicketsPage.test.tsx.)
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { JIRA_PRESETS } from "./JiraFilter.tsx";
import { imageTaker, TrackerTicket, startBrief, ticketBranch, withImages } from "./JiraPage.tsx";
import { TicketsPage as JiraPage } from "./TicketsPage.tsx";

const MINE = JIRA_PRESETS[0].jql;
// Changed a few days ago, whenever the test runs: a fixed date goes quiet as the calendar moves on.
const RECENT = new Date(Date.now() - 3 * 86_400_000).toISOString();
const card = (key: string, summary: string, group: string, status: string, more: object = {}) =>
  ({ key, summary, group, status, type: "Story", priority: "High", assignee: "Ryley", labels: ["web"], project: "MP", updated: RECENT, url: `https://team.atlassian.net/browse/${key}`, epic: null, ...more });
const CANVAS = { key: "MP-500", summary: "Reports canvas", type: "Epic" };
const TICKETS = [card("MP-544", "Open button on file citations", "doing", "In Progress", { epic: CANVAS }), card("MP-601", "Fix the nav on small screens", "todo", "To Do", { type: "Bug", assignee: null, labels: [] }),
  card("MP-590", "Tidy the report header", "done", "Done", { epic: CANVAS })];
const EPIC = { ...card("MP-500", "Reports canvas", "doing", "In Progress", { type: "Epic" }), reporter: "Sam", description: "Everything for the canvas.", comments: [], earlierComments: 0, children: [TICKETS[0], TICKETS[2]], moreChildren: false, criteria: [] };
const DETAIL = { ...TICKETS[0], children: [], moreChildren: false, criteria: ["An Open button on web reports", "It opens the cited file"], reporter: "Sam", description: "## Acceptance criteria\n\n- An **Open** button on web reports", earlierComments: 3,
  comments: [{ author: "Sam", created: "2026-11-08T09:00:00.000Z", text: "Looks good <script>alert(1)</script>" }] };
// A ticket with screenshots: two named in the text (one of them twice over), one never named.
const SHOTS = { ...DETAIL, key: "MP-700", summary: "The broken header", description: "It looks like this:\n\n[image: header.png]\n\nOn phones too.",
  comments: [{ author: "Sam", created: "2026-11-08T09:00:00.000Z", text: "Same here:\n- [image: image.png]" }],
  images: [{ id: "11", name: "header.png" }, { id: "12", name: "image.png" }, { id: "13", name: "image.png" }] };

const calls: { url: string; body?: any }[] = [];
let saved = MINE;
beforeEach(() => {
  calls.length = 0; saved = MINE;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const u = new URL(url, "http://camp");
    if (u.pathname === "/api/tickets") return new Response(JSON.stringify({ tickets: [] })); // no Mae tickets here
    if (u.pathname === "/api/jira/ticket") return new Response(JSON.stringify(({ "MP-500": EPIC, "MP-700": SHOTS } as Record<string, object>)[u.searchParams.get("key") ?? ""] ?? DETAIL));
    const jql = body?.jql ?? u.searchParams.get("jql") ?? saved;
    if (jql.includes("BROKEN")) return new Response(JSON.stringify({ error: "Jira refused the request. Error in the JQL Query." }), { status: 400 });
    if (u.pathname === "/api/jira/filter") saved = jql;
    return new Response(JSON.stringify({ jql, saved, tickets: jql.includes("nav") ? [TICKETS[1]] : TICKETS, more: false }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const state = (filter = MINE) => ({ jira: { connected: true, siteUrl: "https://team.atlassian.net", displayName: "Ryley A", email: "me@team.com", source: "saved", filter },
  history: { projects: [{ id: "general", name: "General" }, { id: "p1", name: "Web app", links: ["web"] }, { id: "p2", name: "Docs", links: ["docs"] }], conversations: [] },
  links: [{ name: "web", path: "/code/web", access: "write" }, { name: "docs", path: "/code/docs", access: "read" }] }) as unknown as CampState;
const S = state();
const show = () => { const onAttach = vi.fn(), refresh = vi.fn(), onStart = vi.fn(); const r = render(<JiraPage S={S} onAttach={onAttach} refresh={refresh} onStart={onStart} />); return { onAttach, refresh, onStart, ...r }; };
// Each ticket is a Plate; its key is the start of its title button's name.
const keyOf = (c: Element) => c.querySelector("[data-key]")!.getAttribute("aria-label")!.split(":")[0];
const cards = () => [...document.querySelectorAll(".ticket-plate")].map(keyOf);
const plate = (name: string | RegExp) => screen.getByRole("button", { name }).closest(".pc-plate")!;

test("the tickets the filter pulls in are cards, each with what you need at a glance", async () => {
  show();
  await waitFor(() => expect(cards()).toEqual(["MP-544", "MP-601", "MP-590"]));
  expect(calls.filter((c) => c.url.startsWith("/api/jira")).map((c) => c.url)).toEqual(["/api/jira/tickets"]);
  const first = plate("MP-544: Open button on file citations");
  expect(first.textContent).toContain("Story");
  expect(first.textContent).toContain("In Progress");
  expect(first.querySelector(".pc-ticket__state")!.textContent).toMatch(/^In Progress · High · changed /);
  expect(first.querySelector(".pc-ticket__foot")!.textContent).toBe("Story · Ryley");
  expect(first.querySelector(".pc-tag")?.textContent).toBe("web");
  expect(first.querySelector(".pc-ticket__state .pc-dot")?.className).toBe("pc-dot pc-dot--busy"); // under way
  expect(first.querySelector(".pc-ticket__link")?.getAttribute("aria-label")).toBe("Open MP-544 in Jira");
  expect(plate(/^MP-601/).textContent).toContain("Unassigned");
  expect(screen.getByText("3 tickets")).toBeTruthy();
  expect(screen.getByText(/Jira: team\.atlassian\.net · Ryley A · read-only/)).toBeTruthy();
  expect(first.querySelector(".outpost-mark")).toBeNull(); // Mae's mark is for Mae's tickets
});

test("what's on the page can be narrowed by words, status and type, without asking Jira again", async () => {
  show();
  await waitFor(() => expect(cards().length).toBe(3));
  const asked = calls.length;
  fireEvent.change(screen.getByLabelText("Narrow by words"), { target: { value: "nav" } });
  expect(cards()).toEqual(["MP-601"]);
  expect(screen.getByText("1 of 3")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Narrow by words"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: /^Done/ }));
  expect(cards()).toEqual(["MP-590"]);
  fireEvent.click(screen.getByRole("button", { name: /^Done/ })); // again: off
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "Bug" } });
  expect(cards()).toEqual(["MP-601"]);
  fireEvent.click(screen.getByRole("button", { name: /^In progress/ }));
  expect(cards()).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Show them all" }));
  expect(cards().length).toBe(3);
  expect(calls.length).toBe(asked);
});

test("which tickets are pulled in is the camp's one filter: the page says which, changes it in place, and follows a change", async () => {
  const { refresh, rerender } = show();
  await waitFor(() => expect(cards().length).toBe(3));
  expect(document.querySelector(".jira-using")!.textContent).toContain("Jira shows Assigned to me, not done");
  expect(screen.queryByLabelText("Filter (JQL)")).toBeNull(); // folded away until asked for
  fireEvent.click(screen.getByRole("button", { name: "Change the filter" }));
  expect((screen.getByLabelText("Filter (JQL)") as HTMLInputElement).value).toBe(state(saved).jira!.filter);
  fireEvent.click(screen.getByRole("button", { name: "Hide the filter" }));
  expect(screen.queryByLabelText("Filter (JQL)")).toBeNull();

  // Changed in Settings: the page asks Jira again, and shows a filter of your own as it's written.
  saved = 'summary ~ "nav"';
  const asked = calls.length;
  rerender(<JiraPage S={state(saved)} onAttach={() => {}} refresh={refresh} onStart={() => {}} />);
  await waitFor(() => expect(cards()).toEqual(["MP-601"]));
  expect(calls.length).toBe(asked + 1);
  expect(document.querySelector(".jira-using code")!.textContent).toBe('summary ~ "nav"');
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(calls.length).toBe(asked + 2));
  expect(calls.at(-1)!.url).toBe("/api/jira/tickets");
});

test("a card opens the whole ticket: its facts, description and comments, to attach or open in Jira", async () => {
  const { onAttach } = show();
  fireEvent.click(await screen.findByRole("button", { name: "MP-544: Open button on file citations" }));
  const dialog = await screen.findByRole("dialog", { name: "Open button on file citations" });
  await waitFor(() => expect(within(dialog).getByText("Reporter")).toBeTruthy());
  expect(calls.filter((c) => c.url.startsWith("/api/jira/")).at(-1)!.url).toBe("/api/jira/ticket?key=MP-544");
  expect([...dialog.querySelectorAll(".pc-facts dd")].map((d) => d.textContent).slice(0, 6)).toEqual(["In Progress", "Story", "High", "Ryley", "Sam", "MP"]);
  expect(within(dialog).getByRole("heading", { name: "Acceptance criteria" })).toBeTruthy(); // the description, formatted
  expect(dialog.querySelector("strong")?.textContent).toBe("Open");
  expect(within(dialog).getByText("Comments (4)")).toBeTruthy();
  expect(within(dialog).getByText(/The latest 1; 3 earlier ones are in Jira/)).toBeTruthy();
  expect(dialog.querySelector("script")).toBeNull(); // what a ticket says is only ever text
  expect(dialog.textContent).toContain("Looks good <script>alert(1)</script>");
  expect((within(dialog).getByRole("link", { name: /Open in Jira/ }) as HTMLAnchorElement).href).toBe("https://team.atlassian.net/browse/MP-544");
  fireEvent.click(within(dialog).getByRole("button", { name: "Attach to message" }));
  expect(onAttach).toHaveBeenCalledWith(expect.objectContaining({ key: "MP-544", summary: "Open button on file citations" }), "jira");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("epics: a card says which epic it's in, and the cards can be grouped under their epics or narrowed to one", async () => {
  show();
  await waitFor(() => expect(cards().length).toBe(3));
  expect(plate(/^MP-544/).querySelector(".jira-epic")!.textContent).toBe("MP-500 · Reports canvas");
  expect(plate(/^MP-601/).querySelector(".jira-epic")).toBeNull();

  expect(screen.getByLabelText("Epic").previousElementSibling).toBe(screen.getByLabelText("Type")); // side by side, in one group
  fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "jira:MP-500" } });
  expect(cards()).toEqual(["MP-544", "MP-590"]);
  fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "none" } });
  expect(cards()).toEqual(["MP-601"]);
  fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "" } });

  fireEvent.click(screen.getByRole("button", { name: "Group by epic" }));
  const sections = () => [...document.querySelectorAll(".jira-section")].map((sec) => `${sec.getAttribute("aria-label")} → ${[...sec.querySelectorAll(".ticket-plate")].map(keyOf).join(",")}`);
  expect(sections()).toEqual(["MP-500: Reports canvas → MP-544,MP-590", "In no epic → MP-601"]);
  expect(document.querySelector(".ticket-plate .jira-epic")).toBeNull(); // it's the heading now: the cards don't repeat it
  expect(localStorage.getItem("camp-jira-by-epic")).toBe("1");
  fireEvent.click(screen.getByRole("button", { name: /^Done/ }));
  expect(sections()).toEqual(["MP-500: Reports canvas → MP-590"]); // a group with nothing left in it goes
});

test("an epic opens like any ticket, listing what's in it; a ticket leads to its epic and back", async () => {
  localStorage.setItem("camp-jira-by-epic", "1");
  show();
  await waitFor(() => expect(cards().length).toBe(3));
  fireEvent.click(screen.getByTitle("Open this epic"));
  const epic = await screen.findByRole("dialog", { name: "Reports canvas" });
  await waitFor(() => expect(within(epic).getByText("In this epic (2)")).toBeTruthy());
  expect([...epic.querySelectorAll(".jira-children li")].map((li) => li.textContent)).toEqual(["MP-544Open button on file citationsIn Progress", "MP-590Tidy the report headerDone"]);
  fireEvent.click(within(epic).getByTitle("Open MP-544"));
  const story = await screen.findByRole("dialog", { name: "Open button on file citations" });
  await waitFor(() => expect(within(story).getByTitle("Open MP-500")).toBeTruthy());
  expect(within(story).getByTitle("Open MP-500").textContent).toContain("Epic MP-500 Reports canvas");
  expect(within(story).queryByText(/In this epic|Under this ticket/)).toBeNull(); // nothing sits under it
  fireEvent.click(within(story).getByTitle("Open MP-500"));
  expect(await screen.findByRole("dialog", { name: "Reports canvas" })).toBeTruthy();
});

test("Start work hands the ticket to the kickoff stepper; the page's own button opens it from the first step", async () => {
  const onKickoff = vi.fn(), onStart = vi.fn();
  render(<JiraPage S={S} onAttach={() => {}} refresh={() => {}} onStart={onStart} onKickoff={onKickoff} />);
  await waitFor(() => expect(cards().length).toBe(3));
  fireEvent.click(screen.getByRole("button", { name: "Start a ticket…" }));
  expect(onKickoff).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: /MP-544: Open button/ }));
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByText("Acceptance criteria (2)");
  fireEvent.click(within(dialog).getByRole("button", { name: "Start work…" }));
  expect(onStart).toHaveBeenCalledWith({ key: "MP-544", summary: "Open button on file citations" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the brief lists the ticket's acceptance criteria as a checklist, or asks what done means when it has none", () => {
  const brief = startBrief({ key: "MP-544", summary: "Open button", criteria: ["An Open button", "It opens the file"] });
  expect(brief).toContain("Work on MP-544: Open button");
  expect(brief).toContain("- [ ] An Open button\n- [ ] It opens the file");
  expect(startBrief({ key: "MP-1", summary: "x", criteria: [] })).toContain("lists no acceptance criteria");
  // What you add for the crew goes in under your own name, after the criteria.
  expect(startBrief({ key: "MP-1", summary: "x", criteria: ["One"] }, "  Leave the old nav alone.\n")).toContain("- [ ] One\n\nAlso, from me:\nLeave the old nav alone.\n\nWhen you're done");
  expect(ticketBranch("MP-9", "Fix: the nav / on small screens!!")).toBe("MP-9-fix-the-nav-on-small-screens");
});

test("an open ticket asks Jira once, however often the page behind it is redrawn (a new onClose each time)", async () => {
  const ticket = (onClose = () => {}) => <TrackerTicket id="MP-544" summary="Open button on file citations" onClose={onClose} onOpen={() => {}} />;
  const { rerender } = render(ticket());
  const dialog = await screen.findByRole("dialog", { name: "Open button on file citations" });
  await waitFor(() => expect(within(dialog).getByText("Reporter")).toBeTruthy());
  const asked = () => calls.filter((c) => c.url.startsWith("/api/jira/ticket")).length;
  expect(asked()).toBe(1);
  for (let i = 0; i < 5; i++) rerender(ticket());
  expect(asked()).toBe(1);
  const onClose = vi.fn();
  rerender(ticket(onClose));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a Jira ticket the crew worked on shows how they did; one they never touched shows nothing", async () => {
  const debrief = { key: "MP-544", written: "2026-11-12T09:02:00.000Z", conversations: 1, runs: 2, asks: 1, quests: 3, cost: 1.5,
    well: ["The button landed in one quest."], better: [], proposed: [] };
  const base = fetch;
  let answer: object = { debrief: null, worked: false };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (url.startsWith("/api/debrief") ? new Response(JSON.stringify(answer)) : base(url, init))));
  const ticket = <TrackerTicket id="MP-544" summary="Open button on file citations" onClose={() => {}} onOpen={() => {}} />;
  const first = render(ticket);
  await screen.findByText("Reporter");
  await waitFor(() => expect(calls.length).toBeGreaterThan(0));
  expect(screen.queryByText("How the crew did")).toBeNull();
  first.unmount();
  answer = { debrief: null, worked: true };
  const second = render(ticket);
  expect(await screen.findByText(/within a couple of minutes of the ticket's pull request merging/)).toBeTruthy();
  second.unmount();
  answer = { debrief, worked: true };
  render(ticket);
  expect(await screen.findByText("The button landed in one quest.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Debrief again" })).toBeTruthy();
});

test("a ticket's images sit where its text names them, each once, and the rest come after the description", async () => {
  const { take, left } = imageTaker([{ id: "1", name: "a.png" }, { id: "2", name: "a.png" }]);
  expect(withImages("Before\n[image: A.PNG]\nmiddle\n1. [image: a.png]\n[image: a.png]\n[file: spec.pdf]", take)).toEqual([
    { text: "Before" }, { image: { id: "1", name: "a.png" } }, { text: "middle" }, { image: { id: "2", name: "a.png" } }, { text: "[image: a.png]\n[file: spec.pdf]" }]);
  expect(left).toEqual([]);
  render(<TrackerTicket id="MP-700" summary="The broken header" onClose={() => {}} onOpen={() => {}} />);
  const dialog = await screen.findByRole("dialog", { name: "The broken header" });
  await waitFor(() => expect(dialog.querySelectorAll("img").length).toBe(3));
  const ids = [...dialog.querySelectorAll("img")].map((i) => new URL(i.getAttribute("src")!, "http://camp").searchParams.get("id"));
  const where = [...dialog.querySelectorAll("img")].map((i) => i.closest(".jira-comment") ? "comment" : i.closest(".jira-images") ? "attachments" : "description");
  expect(where).toEqual(["description", "attachments", "comment"]);
  expect(ids).toEqual(["11", "13", "12"]);
  expect(within(dialog).getByText("Attachments (1)")).toBeTruthy();
  expect(within(dialog).queryByText(/\[image:/)).toBeNull();
});

test("a ticket loading says so; when Jira doesn't answer it says that, and one read before shows as it was, saying when", async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); // only the clock: waitFor keeps its timers
  let answer: () => Response = () => new Response(JSON.stringify({ error: "Jira took too long." }), { status: 504 });
  let hold: Promise<void> | null = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push({ url });
    if (url.startsWith("/api/debrief")) return new Response(JSON.stringify({ debrief: null, worked: false }));
    if (hold) await hold;
    return answer();
  }));
  let let_go!: () => void;
  hold = new Promise((r) => { let_go = r; });
  const first = render(<TrackerTicket id="MP-9" summary="" onClose={() => {}} onOpen={() => {}} onStart={() => {}} />);
  const dialog = screen.getByRole("dialog", { name: "Asking Jira…" });
  expect(within(dialog).getByRole("status", { name: "Asking Jira…" })).toBeTruthy();
  expect((within(dialog).getByRole("button", { name: "Start work…" }) as HTMLButtonElement).disabled).toBe(true); // nothing to start until it's read
  expect((within(dialog).getByRole("button", { name: "Open in Jira" }) as HTMLButtonElement).disabled).toBe(true);
  let_go(); hold = null;
  expect((await within(dialog).findByRole("alert")).textContent).toContain("Jira didn't answer. Jira took too long.");
  expect(screen.getByRole("dialog", { name: "Jira didn't answer" })).toBe(dialog); // no longer "Asking"
  first.unmount();
  // Read once, then Jira goes quiet: what was read stays, with a line saying when it was read.
  answer = () => new Response(JSON.stringify({ ...DETAIL, key: "MP-9", summary: "Kept ticket" }));
  const second = render(<TrackerTicket id="MP-9" summary="Kept ticket" onClose={() => {}} onOpen={() => {}} />);
  await screen.findByText("Reporter");
  second.unmount();
  answer = () => new Response(JSON.stringify({ error: "Jira took too long." }), { status: 504 });
  vi.setSystemTime(Date.now() + 60 * 60_000); // an hour on: asked again
  render(<TrackerTicket id="MP-9" summary="Kept ticket" onClose={() => {}} onOpen={() => {}} />);
  expect((await screen.findByText(/couldn't refresh/)).textContent).toMatch(/^As of \d+\/\d+\/\d{4}, .*couldn't refresh\. Jira took too long\.$/);
  expect(screen.getByText("Reporter")).toBeTruthy();
  vi.useRealTimers();
});

// ---------- Linear beside Jira ----------
const LINEAR_WORDS = "assigned to me, in every team, not done";
const lcard = (key: string, summary: string, group: string, status: string, more: object = {}) =>
  card(key, summary, group, status, { type: null, project: "ENG", url: `https://linear.app/acme/issue/${key}`, ...more });
// MP-601 is in Linear too: a Linear key can be just like a Jira one, and the two are different tickets.
const ISSUES = [lcard("ENG-4", "Dark mode flickers", "doing", "In Progress", { epic: { key: "ENG-1", summary: "Theme work", type: null } }), lcard("MP-601", "A Linear twin of a Jira key", "todo", "Todo")];
const LDETAIL = { ...ISSUES[0], reporter: "Sam", description: "It flickers on load.\n\n[image: shot.png]\n\n## Acceptance criteria\n- No flicker", criteria: ["No flicker"],
  comments: [{ author: "Sam", created: "2026-11-08T09:00:00.000Z", text: "Seen on Safari." }], earlierComments: 0, children: [], moreChildren: false, images: [{ id: "0123456789abcdef", name: "shot.png" }] };
const both = { ...state(), linear: { connected: true, source: "saved", who: { id: "u1", name: "Ryley A", organization: "Acme", connected: "" }, filter: { team: "", state: "", assignee: "me", label: "" } } } as unknown as CampState;
function linearToo() {
  const base = fetch;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url, "http://camp");
    if (!u.pathname.startsWith("/api/linear/")) return base(url, init);
    calls.push({ url });
    if (u.pathname === "/api/linear/ticket") return new Response(JSON.stringify(LDETAIL));
    return new Response(JSON.stringify({ filter: both.linear!.filter, saved: both.linear!.filter, words: LINEAR_WORDS, tickets: ISSUES, more: false }));
  }));
}

test("Linear's issues are cards beside Jira's, each saying which tracker it's from, and narrow to either", async () => {
  linearToo();
  render(<JiraPage S={both} onAttach={() => {}} refresh={() => {}} onStart={() => {}} />);
  await waitFor(() => expect(cards()).toEqual(["MP-544", "ENG-4", "MP-601", "MP-601", "MP-590"]));
  expect(calls.map((c) => c.url).filter((u) => u.endsWith("/tickets"))).toEqual(["/api/jira/tickets", "/api/linear/tickets"]);
  expect(screen.getByRole("button", { name: "MP-601: A Linear twin of a Jira key, in Linear" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "MP-601: Fix the nav on small screens, in Jira" })).toBeTruthy();
  expect([...document.querySelectorAll(".jira-using")].map((x) => x.textContent?.replace(/Change the filter$/, ""))).toEqual(["Jira shows Assigned to me, not done", `Linear shows ${LINEAR_WORDS}`]);
  expect(document.querySelector(".proj-head")!.textContent).toContain("Linear: Acme · Ryley A · read-only");
  fireEvent.click(screen.getByRole("button", { name: /^Linear 2/ }));
  expect(cards()).toEqual(["ENG-4", "MP-601"]);
  expect(document.querySelectorAll(".jira-using").length).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Change the filter" }));
  expect(screen.getByRole("form", { name: "Which Linear issues are pulled in" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^Linear 2/ }));
  // A Linear issue's parent is its epic, kept apart from Jira's.
  expect([...(screen.getByLabelText("Epic") as HTMLSelectElement).options].map((o) => o.value)).toEqual(["", "jira:MP-500", "linear:ENG-1", "none"]);
  fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "linear:ENG-1" } });
  expect(cards()).toEqual(["ENG-4"]);
});

test("a Linear card opens the whole issue from Linear, its images in place, to attach or start as a Linear issue", async () => {
  linearToo();
  const onAttach = vi.fn(), onStart = vi.fn();
  render(<JiraPage S={both} onAttach={onAttach} refresh={() => {}} onStart={onStart} />);
  fireEvent.click(await screen.findByRole("button", { name: "ENG-4: Dark mode flickers, in Linear" }));
  const dialog = await screen.findByRole("dialog", { name: "Dark mode flickers" });
  await waitFor(() => expect(within(dialog).getByText("Reporter")).toBeTruthy());
  expect(calls.filter((c) => c.url.includes("/ticket?")).map((c) => c.url)).toEqual(["/api/linear/ticket?key=ENG-4"]);
  const img = dialog.querySelector("img")!;
  expect(img.closest(".jira-comment")).toBeNull();
  expect(new URL(img.getAttribute("src")!, "http://camp").pathname).toBe("/api/linear/image");
  expect((within(dialog).getByRole("link", { name: /Open in Linear/ }) as HTMLAnchorElement).href).toBe("https://linear.app/acme/issue/ENG-4");
  fireEvent.click(within(dialog).getByRole("button", { name: "Start work…" }));
  expect(onStart).toHaveBeenCalledWith({ key: "ENG-4", summary: "Dark mode flickers", tracker: "linear" });
  fireEvent.click(await screen.findByRole("button", { name: "ENG-4: Dark mode flickers, in Linear" }));
  fireEvent.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Attach to message" }));
  expect(onAttach).toHaveBeenCalledWith(expect.objectContaining({ key: "ENG-4" }), "linear");
});

test("a Linear issue picked in the palette opens from Linear on arriving", async () => {
  linearToo();
  const onOpened = vi.fn();
  render(<JiraPage S={both} onAttach={() => {}} refresh={() => {}} onStart={() => {}} openTicket={{ key: "ENG-4", tracker: "linear" }} onOpened={onOpened} />);
  const dialog = await screen.findByRole("dialog");
  expect(dialog.querySelector(".pc-no")!.textContent).toBe("ENG-4"); // the key before the title, which is the summary once Linear answers
  expect(await screen.findByRole("dialog", { name: "Dark mode flickers" })).toBeTruthy();
  expect(onOpened).toHaveBeenCalled();
  await waitFor(() => expect(calls.some((c) => c.url === "/api/linear/ticket?key=ENG-4")).toBe(true));
});
