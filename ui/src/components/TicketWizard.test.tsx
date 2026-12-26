// Picking up a ticket step by step: each step comes filled in, anything can be changed, and
// nothing is sent until Start on the last one.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { TicketWizard, kickoff } from "./TicketWizard.tsx";
import { startBrief } from "./JiraPage.tsx";
import { isTicketBrief } from "../../../src/shared/forecast.ts";
import { loadTickets } from "../stores/tickets.store.ts";

const ISSUES = [{ key: "MP-544", summary: "Open button on file citations", type: "Story", status: "To Do" }, { key: "MP-601", summary: "Fix the nav on small screens", type: "Bug", status: "To Do" }];
const DETAIL = { key: "MP-544", summary: "Open button on file citations", type: "Story", status: "To Do", priority: "High", assignee: "Ryley", epic: null,
  description: "Add an **Open** button.", criteria: ["An Open button on web reports", "Closing returns to the chat"] };
// Mae's own: one waiting, one done (which isn't offered).
const mae = (key: string, title: string, status: string, more: object = {}) => ({ key, title, status, criteria: [], labels: [], description: "", created: "2026-11-10T09:00:00.000Z", updated: "2026-11-10T09:00:00.000Z", ...more });
const MAE = [mae("MAE-3", "Tidy the settings page", "todo", { priority: "high", criteria: ["Every page has a heading"], description: "The pages drifted." }), mae("MAE-1", "Old work", "done")];
const calls: { url: string; body?: any }[] = [];
let refuse = false, noRepos = false;
// What the camp says one of the Artificer's quests usually takes: nothing (too little history), an estimate, or no answer at all.
let usual: unknown = null, noForecast = false;
beforeEach(() => {
  calls.length = 0; refuse = false; noRepos = false; usual = null; noForecast = false;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    // An upload's body is the file itself, its name and batch in headers: read here as the { name, batch } the rest of this file asks about.
    const said = (init?.headers ?? {}) as Record<string, string>;
    const body = url === "/api/upload" ? { name: decodeURIComponent(said["x-upload-name"]), batch: said["x-upload-batch"] } : init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const u = new URL(url, "http://camp");
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    if (u.pathname === "/api/jira/issues") return json({ issues: ISSUES.filter((i) => !u.searchParams.get("q") || i.summary.toLowerCase().includes(u.searchParams.get("q")!)) });
    if (u.pathname === "/api/jira/ticket") return json({ ...DETAIL, key: u.searchParams.get("key") });
    if (u.pathname === "/api/repos" && noRepos) return json({ error: "git didn't answer" }, 503);
    if (u.pathname === "/api/repos") return json({ repos: [{ link: "web", access: "write", branch: "main", worktrees: [], branches: [] }, { link: "docs", access: "read", branch: "main", worktrees: [], branches: [] }] });
    if (u.pathname === "/api/upload") return body.name === "huge.bin" ? json({ error: "That file couldn't be saved." }, 400) : json({ name: body.name, path: `camp/uploads/b7/${body.name}`, batch: "b7" });
    if (u.pathname === "/api/tickets") return json({ tickets: MAE });
    if (u.pathname === "/api/tickets/attach") return json({ name: "MAE-3.md", path: "camp/uploads/b2/MAE-3.md", batch: "b2", key: "MAE-3", summary: MAE[0].title });
    if (u.pathname === "/api/linear/issues") return json({ issues: [{ key: "ENG-12", summary: "Linear thing", type: null, status: "Todo" }] });
    if (u.pathname === "/api/linear/ticket") return json({ ...DETAIL, key: u.searchParams.get("key"), summary: "Linear thing", criteria: [] });
    if (u.pathname === "/api/linear/attach") return json({ name: "ENG-12.md", path: "camp/uploads/b3/ENG-12.md", batch: "b3" });
    if (u.pathname === "/api/jira/attach") return json({ name: "MP-544.md", path: "camp/uploads/b1/MP-544.md", batch: "b1" });
    if (u.pathname === "/api/forecast") return noForecast ? json({ error: "The log couldn't be read." }, 500) : json({ who: u.searchParams.get("who"), estimate: usual });
    if (u.pathname === "/api/send") return refuse ? json({ error: "links/web isn't a git repository, so it can't have a worktree." }, 400) : json({ ok: true, id: "run1", thread: "run1", position: 0, attached: 1 });
    return json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const S = {
  links: [{ name: "web", path: "/w/web", access: "write" }, { name: "docs", path: "/w/docs", access: "read" }],
  characters: [{ id: "quartermaster", name: "Quartermaster", emoji: "🎒", role: "Plans" }, { id: "scout", name: "Scout", emoji: "🔭", role: "Researches." }, { id: "artificer", name: "Artificer", emoji: "🔧", role: "Builds." }],
  history: { projects: [{ id: "general", name: "General" }, { id: "p1", name: "Web app", links: ["web"] }, { id: "p2", name: "Docs", links: ["docs"], settings: { review: "on" } }, { id: "p3", name: "Both", links: ["web", "docs"] }], conversations: [] },
  settings: { reviewChanges: false, jiraWrite: { on: true, startStatus: "In Progress", prStatus: "" } },
  jira: { connected: true },
} as unknown as CampState;
const next = (name: string) => fireEvent.click(screen.getByRole("button", { name: `Next: ${name}` }));
// What each chip under "Extra context" reads. One still on its way up reads "name · uploading…", so a bare name means it's attached.
const chipsIn = (dialog: HTMLElement) => [...within(dialog).getByLabelText("Attached for context").querySelectorAll(".pc-chip__name")].map((c) => c.textContent!);

test("Next, Next, Next, Start: every step is filled in, and what's sent is what the last step shows", async () => {
  const onStarted = vi.fn();
  render(<TicketWizard S={S} onClose={() => {}} onStarted={onStarted} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket" });
  const stepList = () => within(dialog).getByRole("list", { name: "Steps" });
  const steps = () => within(stepList()).getAllByRole("listitem");
  const stepButtons = () => within(stepList()).queryAllByRole("button").map((b) => b.textContent);
  expect(steps().map((li) => li.textContent)).toEqual(["1Ticket, current", "2Details, not started", "3Where, not started", "4Who, not started", "5Start, not started"]);
  expect(stepButtons()).toEqual([]); // the step you're on isn't a button, and nothing past it has been reached
  expect(document.activeElement).toBe(within(dialog).getByLabelText("Find a ticket")); // first focus is the search, not the stepper

  // 1: the tickets your filter pulls in; picking one moves on.
  fireEvent.click(await within(dialog).findByRole("option", { name: /MP-544/ }));
  // 2: its acceptance criteria, ticked.
  await within(dialog).findByLabelText("Criterion 1");
  expect((within(dialog).getByLabelText("Criterion 2") as HTMLInputElement).value).toBe("Closing returns to the chat");
  expect(steps()[1].getAttribute("aria-current")).toBe("step");
  expect(within(dialog).getByRole("heading", { name: "Start a ticket: MP-544" })).toBeTruthy(); // the key in the title, the summary beside it
  expect(dialog.querySelector(".pc-dialog__sub")!.textContent).toBe("Open button on file citations");
  next("Where");
  // Back by the stepper, and forward again to a step already reached.
  expect(stepButtons()).toEqual(["Ticket, done", "Details, done"]);
  fireEvent.click(within(stepList()).getByRole("button", { name: /Details/ }));
  expect(steps()[1].getAttribute("aria-current")).toBe("step");
  expect(stepButtons()).toEqual(["Ticket, done", "3Where, not started"]);
  fireEvent.click(within(stepList()).getByRole("button", { name: /Where/ }));
  // 3: the first project with a folder, in a new worktree named after the ticket.
  expect(within(dialog).getByRole("button", { name: /^Web app/ }).getAttribute("aria-expanded")).toBe("false");
  expect(within(dialog).getByRole("radio", { name: "New worktree on" }).getAttribute("aria-checked")).toBe("true");
  await waitFor(() => expect((within(dialog).getByLabelText("Branch") as HTMLInputElement).placeholder).toBe("MP-544-open-button-on-file-citations"));
  next("Who");
  // 4: the Quartermaster, with review as the project and camp have it.
  expect((within(dialog).getByRole("radio", { name: /Quartermaster/ }) as HTMLInputElement).checked).toBe(true);
  expect(within(dialog).getByText(/Have the Warden review the changes before it reports \(off for this project\)/)).toBeTruthy();
  next("Start");
  // 5: what will happen, and the brief word for word.
  const summary = dialog.querySelector(".pc-facts")!.textContent!;
  expect(summary).toContain("2 criteria");
  expect(summary).toContain("Web app · a new worktree on MP-544-open-button-on-file-citations");
  expect(summary).toContain("Quartermaster · no review before it reports");
  expect(summary).toContain("a comment says work has started, and the ticket moves to In Progress");
  const brief = (within(dialog).getByLabelText("The brief") as HTMLTextAreaElement).value;
  expect(brief).toContain("Work on MP-544: Open button on file citations");
  expect(brief).toContain("- [ ] An Open button on web reports\n- [ ] Closing returns to the chat");
  expect(calls.some((c) => c.url === "/api/send")).toBe(false); // nothing sent yet
  fireEvent.click(within(dialog).getByRole("button", { name: "Start the work" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("run1"));
  expect(calls.find((c) => c.url === "/api/jira/attach")!.body).toEqual({ key: "MP-544" });
  expect(calls.find((c) => c.url === "/api/send")!.body).toEqual({
    text: brief, attachments: [{ kind: "file", name: "MP-544.md", path: "camp/uploads/b1/MP-544.md" }], jira: "MP-544", project: "p1",
    workspaces: { web: { mode: "new", branch: "MP-544-open-button-on-file-citations" } },
  });
  expect(localStorage.getItem("camp-jira-project")).toBe("p1"); // where you started the last one
});

test("anything can be changed on the way: the criteria, the notes, where, who, and the brief itself", async () => {
  const onStarted = vi.fn();
  render(<TicketWizard S={S} start={{ key: "MP-544", summary: "Open button on file citations" }} onClose={() => {}} onStarted={onStarted} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket: MP-544" });
  // Opened on a ticket: it starts at its details.
  fireEvent.click(await within(dialog).findByLabelText("Include: Closing returns to the chat")); // untick one
  fireEvent.change(within(dialog).getByLabelText("Criterion 1"), { target: { value: "An Open button on every report" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add one" }));
  fireEvent.change(within(dialog).getByLabelText("Criterion 3"), { target: { value: "It works from the keyboard" } });
  fireEvent.change(within(dialog).getByLabelText("Anything else the crew should know"), { target: { value: "Leave the old nav alone." } });
  next("Where");
  // A project whose folder is read-only has no branch to make.
  fireEvent.click(within(dialog).getByRole("button", { name: /^Web app/ }));
  fireEvent.click(within(dialog).getByRole("radio", { name: "Docs" }));
  await waitFor(() => expect(within(dialog).queryByLabelText("Branch")).toBeNull());
  expect(within(dialog).getByText(/git repository the crew may edit/)).toBeTruthy();
  expect(within(dialog).getByText("read-only")).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: /^Docs/ }));
  fireEvent.click(within(dialog).getByRole("radio", { name: "Web app" }));
  fireEvent.change(await within(dialog).findByLabelText("Branch"), { target: { value: "feat/open-button" } });
  next("Who");
  fireEvent.click(within(dialog).getByText(/Have the Warden review the changes before it reports/)); // ask for a review, this once
  next("Start");
  const box = within(dialog).getByLabelText("The brief") as HTMLTextAreaElement;
  expect(box.value).toContain("- [ ] An Open button on every report\n- [ ] It works from the keyboard\n\nAlso, from me:\nLeave the old nav alone.");
  expect(box.value).not.toContain("Closing returns to the chat");
  expect(dialog.querySelector(".pc-facts")!.textContent).toContain("the Warden reviews the changes before it reports");
  // Your own words in the brief are kept, even if you go back and forward.
  fireEvent.change(box, { target: { value: `${box.value}\n\nPS: small commits, please.` } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
  fireEvent.click(within(dialog).getByRole("radio", { name: /Artificer/ })); // straight to one crew member instead
  expect(within(dialog).getByText(/A review isn't part of a direct chat/)).toBeTruthy();
  next("Start");
  expect((within(dialog).getByLabelText("The brief") as HTMLTextAreaElement).value).toMatch(/PS: small commits, please\.$/);

  // The camp refuses: the reason is shown and the stepper stays, with everything as it was.
  refuse = true;
  fireEvent.click(within(dialog).getByRole("button", { name: "Start the work" }));
  expect((await within(dialog).findByRole("alert")).textContent).toMatch(/isn't a git repository/);
  expect(onStarted).not.toHaveBeenCalled();
  refuse = false;
  fireEvent.click(within(dialog).getByRole("button", { name: "Start the work" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("run1"));
  // The second press attaches the ticket to the place the first did, so what's sent is the same thing again to the camp.
  expect(calls.filter((c) => c.url === "/api/jira/attach").map((c) => c.body.batch)).toEqual([undefined, "b1"]);
  const sent = calls.filter((c) => c.url === "/api/send").at(-1)!.body;
  expect(sent.text).toMatch(/^@artificer Work on MP-544: /);
  expect(sent.workspaces).toEqual({ web: { mode: "new", branch: "feat/open-button" } });
  expect("review" in sent).toBe(false); // a review is the Quartermaster's to arrange
});

test("what's sent, from what was chosen", () => {
  const attachment = { name: "MP-1.md", path: "camp/uploads/b/MP-1.md" };
  const base = { key: "MP-1", brief: " Do it. ", project: "general", repos: [], branch: "MP-1-x", attachment };
  expect(kickoff({ ...base, who: "quartermaster", review: null })).toEqual({ text: "Do it.", attachments: [{ kind: "file", ...attachment }], jira: "MP-1" });
  expect(kickoff({ ...base, who: "quartermaster", review: true }).review).toBe(true);
  expect(kickoff({ ...base, who: "quartermaster", review: false }).review).toBe(false);
  expect(kickoff({ ...base, who: "scout", review: true })).toEqual({ text: "@scout Do it.", attachments: [{ kind: "file", ...attachment }], jira: "MP-1" });
  expect(kickoff({ ...base, key: "MAE-2", who: "quartermaster", review: null })).toEqual({ text: "Do it.", attachments: [{ kind: "file", ...attachment }], ticket: "MAE-2" }); // Mae's own: no Jira
  expect(kickoff({ ...base, who: "quartermaster", review: null, project: "p1", repos: ["web", "api"] }).workspaces).toEqual({ web: { mode: "new", branch: "MP-1-x" }, api: { mode: "new", branch: "MP-1-x" } });
  expect(kickoff({ ...base, who: "quartermaster", review: null, project: "p1", without: ["docs"] }).without).toEqual(["docs"]);
  expect("without" in kickoff({ ...base, who: "quartermaster", review: null, without: [] })).toBe(false);
});

test("where: each of the project's folders is a card that can be switched off, and your own checkout is a choice", async () => {
  const onStarted = vi.fn();
  render(<TicketWizard S={S} start={{ key: "MP-544", summary: "Open button on file citations" }} onClose={() => {}} onStarted={onStarted} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket: MP-544" });
  await within(dialog).findByLabelText("Criterion 1");
  next("Where");
  fireEvent.click(within(dialog).getByRole("button", { name: /^Web app/ }));
  fireEvent.click(within(dialog).getByRole("radio", { name: "Both" }));
  // A card for each folder: web on the new branch, docs (read-only) on its own branch.
  const web = await within(dialog).findByRole("group", { name: "web" });
  await waitFor(() => expect(web.textContent).toContain("MP-544-open-button-on-file-citations"));
  expect(within(dialog).getByRole("group", { name: "docs" }).textContent).toContain("main");
  // Use none, then all: with every folder off there's no branch to make.
  fireEvent.click(within(dialog).getByRole("button", { name: "Use none" }));
  expect(within(dialog).queryByLabelText("Branch")).toBeNull();
  expect(within(dialog).getByText(/Every folder is switched off/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Use all" }));
  // Leave docs out, and work in your own checkout of web.
  fireEvent.click(within(dialog).getByRole("switch", { name: "Use docs" }));
  expect(within(dialog).getByRole("group", { name: "docs" }).textContent).toContain("not used");
  fireEvent.click(within(dialog).getByRole("radio", { name: "Your checkout, as it stands" }));
  expect(within(dialog).getByRole("group", { name: "web" }).textContent).toContain("main");
  next("Who"); next("Start");
  expect(dialog.querySelector(".pc-facts")!.textContent).toContain("Both · your own checkout · without docs");
  fireEvent.click(within(dialog).getByRole("button", { name: "Start the work" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("run1"));
  const sent = calls.find((c) => c.url === "/api/send")!.body;
  expect(sent.project).toBe("p3");
  expect(sent.without).toEqual(["docs"]);
  expect(sent.workspaces).toBeUndefined();
});

test("what's sent for a Linear issue carries `linear` in place of `jira`", () => {
  const attachment = { name: "ENG-1.md", path: "camp/uploads/b/ENG-1.md" };
  expect(kickoff({ key: "ENG-1", tracker: "linear", brief: "Do it.", project: "general", repos: [], branch: "x", attachment, who: "quartermaster", review: null }))
    .toEqual({ text: "Do it.", attachments: [{ kind: "file", ...attachment }], linear: "ENG-1" });
});

test("searching narrows the tickets; a project that reviews by default says so", async () => {
  localStorage.setItem("camp-jira-project", "p2");
  render(<TicketWizard S={S} onClose={() => {}} onStarted={() => {}} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket" });
  await within(dialog).findByRole("option", { name: /MP-601/ });
  fireEvent.change(within(dialog).getByLabelText("Find a ticket"), { target: { value: "nav" } });
  await waitFor(() => expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual(["MP-601Fix the nav on small screensBug · To Do"]));
  expect((within(dialog).getByRole("button", { name: "Next: Details" }) as HTMLButtonElement).disabled).toBe(true); // nothing picked yet
  fireEvent.click(within(dialog).getByRole("option", { name: /MP-601/ }));
  await within(dialog).findByLabelText("Criterion 1");
  next("Where");
  expect(within(dialog).getByRole("button", { name: /^Docs/ })).toBeTruthy(); // the one you used last
  next("Who");
  expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
  expect(within(dialog).getByText(/\(on for this project\)/)).toBeTruthy();
});

test("extra context: files, images and links added on the details step go with the ticket, and the brief says to look at them", async () => {
  const onStarted = vi.fn();
  render(<TicketWizard S={S} start={{ key: "MP-544", summary: "Open button on file citations" }} onClose={() => {}} onStarted={onStarted} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket: MP-544" });
  await within(dialog).findByLabelText("Criterion 1");
  expect(within(dialog).getByRole("heading", { name: "Extra context" })).toBeTruthy();

  // A design and a spec, picked from disk: uploaded straight away, into one batch.
  const design = new File(["png"], "open-button.png", { type: "image/png" }), spec = new File(["# Spec"], "spec.md", { type: "text/markdown" });
  fireEvent.change(dialog.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [design, spec] } });
  await waitFor(() => expect(calls.filter((c) => c.url === "/api/upload").map((c) => [c.body.name, c.body.batch])).toEqual([["open-button.png", undefined], ["spec.md", "b7"]]));
  const chips = () => chipsIn(dialog);
  await waitFor(() => expect(chips()).toEqual(["open-button.png", "spec.md"]));
  // A link: https:// is assumed; something that isn't a link is refused; the same one isn't added twice.
  const link = within(dialog).getByLabelText("A link to attach") as HTMLInputElement;
  fireEvent.change(link, { target: { value: "not a link" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add link" }));
  expect(within(dialog).getByRole("alert").textContent).toBe("That doesn't look like a link.");
  fireEvent.change(link, { target: { value: "figma.com/file/abc/MP-544" } });
  fireEvent.keyDown(link, { key: "Enter" });
  expect(link.value).toBe("");
  expect(within(dialog).queryByRole("alert")).toBeNull();
  fireEvent.change(link, { target: { value: "https://figma.com/file/abc/MP-544" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add link" }));
  expect(chips()).toEqual(["open-button.png", "spec.md", "figma.com/file/abc/MP-544"]);
  expect(within(dialog).getByRole("heading", { name: "Extra context" })).toBeTruthy(); // Enter in the link box didn't move on a step
  // One that fails says so and isn't sent; one you remove isn't either.
  fireEvent.change(dialog.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [new File(["x"], "huge.bin")] } });
  await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe("That file couldn't be saved."));
  expect(chips().at(-1)).toBe("huge.bin");
  expect(within(dialog).getByRole("img", { name: "Upload failed" })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove spec.md" }));

  next("Where"); next("Who"); next("Start");
  expect(dialog.querySelector(".pc-facts")!.textContent).toContain("Also attachedopen-button.png, figma.com/file/abc/MP-544");
  const brief = (within(dialog).getByLabelText("The brief") as HTMLTextAreaElement).value;
  expect(brief).toContain("I've also attached these for context (designs, references): open-button.png, figma.com/file/abc/MP-544. Look at them before you plan, and say so if any of them disagree with the ticket.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Start the work" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalled());
  expect(calls.find((c) => c.url === "/api/jira/attach")!.body).toEqual({ key: "MP-544", batch: "b7" }); // the ticket joins the same batch
  expect(calls.find((c) => c.url === "/api/send")!.body.attachments).toEqual([
    { kind: "file", name: "MP-544.md", path: "camp/uploads/b1/MP-544.md" },
    { kind: "file", name: "open-button.png", path: "camp/uploads/b7/open-button.png" },
    { kind: "url", name: "figma.com/file/abc/MP-544", url: "https://figma.com/file/abc/MP-544" },
  ]);
});

test("dropping files on the details step, or pasting an image there, attaches them", async () => {
  render(<TicketWizard S={S} start={{ key: "MP-544", summary: "Open button on file citations" }} onClose={() => {}} onStarted={() => {}} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket: MP-544" });
  await within(dialog).findByLabelText("Criterion 1");
  const shot = new File(["png"], "screenshot.png", { type: "image/png" });
  // Wait for each upload to finish, not just for its chip: the chip is there (as "uploading…") from the
  // moment of the drop, and the brief only speaks of what has arrived.
  const form = within(dialog).getByRole("region", { name: "The ticket's details" }); // the step, which fills the body and takes the drop and the paste
  fireEvent.drop(form, { dataTransfer: { files: [shot], types: ["Files"] } });
  await waitFor(() => expect(chipsIn(dialog)).toEqual(["screenshot.png"]));
  fireEvent.paste(form, { clipboardData: { files: [new File(["png"], "pasted.png", { type: "image/png" })] } });
  await waitFor(() => expect(chipsIn(dialog)).toEqual(["screenshot.png", "pasted.png"]));
  // One attached: the brief speaks of "this", not "these".
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove pasted.png" }));
  next("Where"); next("Who"); next("Start");
  expect((within(dialog).getByLabelText("The brief") as HTMLTextAreaElement).value).toContain("I've also attached this for context (designs, references): screenshot.png. Look at it before you plan, and say so if it disagrees with the ticket.");
});

// Last, as the tickets store it loads is the page's for the rest of the file.
test("a Linear issue: listed under Linear, read and attached there, and sent as `linear`", async () => {
  const onStarted = vi.fn();
  const L = { ...S, linear: { connected: true }, settings: { ...S.settings, linearWrite: { on: true, startStatus: "In Progress" } } } as unknown as CampState;
  render(<TicketWizard S={L} onClose={() => {}} onStarted={onStarted} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket" });
  expect(within(dialog).getByText("Linear", { selector: ".pc-picklist__label" })).toBeTruthy();
  fireEvent.click(await within(dialog).findByRole("option", { name: /ENG-12/ }));
  await within(dialog).findByText("What the ticket says");
  expect(calls.some((c) => c.url === "/api/linear/ticket?key=ENG-12")).toBe(true);
  next("Where"); next("Who"); next("Start");
  const summary = dialog.querySelector(".pc-facts")!.textContent!;
  expect(summary).toContain("Lineara comment says work has started, and the ticket moves to In Progress");
  fireEvent.click(within(dialog).getByRole("button", { name: "Start the work" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("run1"));
  expect(calls.find((c) => c.url === "/api/linear/attach")!.body).toEqual({ key: "ENG-12", batch: undefined });
  expect(calls.some((c) => c.url === "/api/jira/attach")).toBe(false);
  const sent = calls.find((c) => c.url === "/api/send")!.body;
  expect(sent.linear).toBe("ENG-12");
  expect("jira" in sent).toBe(false);
});

test("a Mae ticket is picked up the same way: its own details, and it moves along without Jira", async () => {
  await loadTickets();
  const onStarted = vi.fn();
  render(<TicketWizard S={{ ...S, jira: undefined } as unknown as CampState} onClose={() => {}} onStarted={onStarted} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket" });
  expect(within(dialog).getAllByRole("option").map((o) => o.textContent)).toEqual(["MAE-3Tidy the settings pageTo do · high"]); // not Done's, and no Jira to ask
  expect(calls.some((c) => c.url.startsWith("/api/jira"))).toBe(false);
  fireEvent.click(within(dialog).getByRole("option", { name: /MAE-3/ }));
  expect((within(dialog).getByLabelText("Criterion 1") as HTMLInputElement).value).toBe("Every page has a heading");
  expect(dialog.textContent).toContain("Your ticket · To do · high");
  next("Where");
  await within(dialog).findByLabelText("Branch"); // the folders have been read
  next("Who"); next("Start");
  const summary = dialog.querySelector(".pc-facts")!.textContent!;
  expect(summary).toContain("moves to In progress as the work starts, and to Done when its pull request merges");
  expect(summary).not.toContain("a comment says");
  fireEvent.click(within(dialog).getByRole("button", { name: "Start the work" }));
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("run1"));
  expect(calls.find((c) => c.url === "/api/tickets/attach")!.body).toEqual({ key: "MAE-3" });
  const sent = calls.find((c) => c.url === "/api/send")!.body;
  expect(sent.ticket).toBe("MAE-3");
  expect("jira" in sent).toBe(false);
  expect(sent.text).toContain("Work on MAE-3: Tidy the settings page");
});

test("folders that couldn't be read: it says so and goes no further until they are, then the branch is there", async () => {
  noRepos = true;
  render(<TicketWizard S={S} start={{ key: "MP-544", summary: "Open button on file citations" }} onClose={() => {}} onStarted={() => {}} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket: MP-544" });
  await within(dialog).findByLabelText("Criterion 1");
  next("Where");
  expect(await within(dialog).findByText(/The list of your folders couldn't be read/)).toBeTruthy();
  expect(dialog.textContent).not.toContain("is a git repository");
  expect((within(dialog).getByRole("button", { name: "Next: Who" }) as HTMLButtonElement).disabled).toBe(true);
  noRepos = false;
  fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
  expect(await within(dialog).findByLabelText("Branch")).toBeTruthy();
  next("Who"); next("Start");
  fireEvent.click(within(dialog).getByRole("button", { name: "Start the work" }));
  await waitFor(() => expect(calls.find((c) => c.url === "/api/send")?.body.workspaces).toEqual({ web: { mode: "new", branch: "MP-544-open-button-on-file-citations" } }));
});

// The last step's "Time per quest": what one of the Artificer's quests usually takes, by the quest log.
const ESTIMATE = { seconds: { mid: 252, low: 90, high: 540 }, quests: 12, from: "project" };
// The wizard opened on MP-544's details and taken to its last step, with whoever is picked on the way.
async function toStart(who?: RegExp) {
  render(<TicketWizard S={S} start={{ key: "MP-544", summary: "Open button on file citations" }} onClose={() => {}} onStarted={() => {}} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket: MP-544" });
  await within(dialog).findByLabelText("Criterion 1");
  next("Where");
  await waitFor(() => expect((within(dialog).getByLabelText("Branch") as HTMLInputElement).placeholder).toBe("MP-544-open-button-on-file-citations"));
  next("Who");
  if (who) fireEvent.click(within(dialog).getByRole("radio", { name: who }));
  next("Start");
  return dialog;
}
const facts = (dialog: HTMLElement) => dialog.querySelector(".pc-facts")!.textContent!;
const asked = () => calls.filter((c) => c.url.startsWith("/api/forecast")).map((c) => c.url);

test("the last step says what one of the Artificer's quests usually takes: as that when they do it, and as no total when the lead plans it", async () => {
  usual = ESTIMATE;
  const dialog = await toStart(); // the Quartermaster, as it comes
  await waitFor(() => expect(facts(dialog)).toContain("Time per quest"));
  expect(facts(dialog)).toContain("Time per questabout 4.2 min (usually 1.5 min to 9.0 min) for each of the Artificer's · not a time for the whole ticket: Quartermaster plans it first, and a plan can send several quests");
  expect(asked()).toEqual(["/api/forecast?who=artificer&project=p1"]); // the Artificer's, in the project the work is filed under

  // Straight to the Artificer: the same number, said as theirs.
  fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
  fireEvent.click(within(dialog).getByRole("radio", { name: /Artificer/ }));
  next("Start");
  await waitFor(() => expect(facts(dialog)).toContain("going by their last 12"));
  expect(facts(dialog)).toContain("Time per questabout 4.2 min (usually 1.5 min to 9.0 min) · what the Artificer's quests usually take in this project, going by their last 12");
  expect(facts(dialog)).not.toContain("whole ticket");

  // Anyone else: nothing is shown, and nothing more is asked.
  const before = asked().length;
  fireEvent.click(within(dialog).getByRole("button", { name: "Back" }));
  fireEvent.click(within(dialog).getByRole("radio", { name: /Scout/ }));
  next("Start");
  expect(facts(dialog)).not.toContain("Time per quest");
  expect(asked().length).toBe(before);
});

test("no time is shown for someone else, for too little history, or for an answer that doesn't read as one", async () => {
  usual = ESTIMATE;
  const scout = await toStart(/Scout/);
  expect(facts(scout)).toContain("WhoScout");
  expect(facts(scout)).not.toContain("Time per quest");
  expect(asked()).toEqual([]);
  cleanup();

  usual = null; // too little history
  const short = await toStart(/Artificer/);
  await waitFor(() => expect(asked().length).toBe(1));
  expect(facts(short)).not.toContain("Time per quest");
  cleanup();

  usual = { seconds: { mid: "soon", low: 1, high: 2 }, quests: 12, from: "project" };
  const odd = await toStart(/Artificer/);
  await waitFor(() => expect(asked().length).toBe(2));
  expect(facts(odd)).not.toContain("Time per quest");
});

test("the camp not answering about the time doesn't hold up Start", async () => {
  noForecast = true;
  const onStarted = vi.fn();
  render(<TicketWizard S={S} start={{ key: "MP-544", summary: "Open button on file citations" }} onClose={() => {}} onStarted={onStarted} />);
  const dialog = screen.getByRole("dialog", { name: "Start a ticket: MP-544" });
  await within(dialog).findByLabelText("Criterion 1");
  next("Where");
  await waitFor(() => expect((within(dialog).getByLabelText("Branch") as HTMLInputElement).placeholder).toBe("MP-544-open-button-on-file-citations"));
  next("Who"); next("Start");
  await waitFor(() => expect(asked().length).toBe(1));
  expect(facts(dialog)).not.toContain("Time per quest");
  expect(within(dialog).queryByRole("alert")).toBeNull(); // and no error is shown for it
  const start = within(dialog).getByRole("button", { name: "Start the work" }) as HTMLButtonElement;
  expect(start.disabled).toBe(false);
  fireEvent.click(start);
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("run1"));
});

test("the brief the last step drafts is what the forecast's backtest tells a ticket's start by", () => {
  const drafted = startBrief({ key: "OP-3", summary: "Tidy the settings page", criteria: ["Every page has a heading"] }, "Small commits.", ["design.png"]);
  expect(isTicketBrief(drafted)).toBe(true);
  expect(isTicketBrief(kickoff({ key: "OP-3", brief: drafted, who: "artificer", project: "general", repos: [], branch: "", review: null, attachment: { name: "OP-3.md", path: "p" } }).text)).toBe(true);
  expect(isTicketBrief(startBrief({ key: "ENG-12", summary: "Linear thing", criteria: [] }))).toBe(true);
});
