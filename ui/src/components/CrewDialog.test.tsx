// Adding to the crew from the crew bar: the + card at the end opens the dialog, the dialog sends
// what you filled in, and a crew member you added can be edited or removed.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createFeedStore } from "../feed/store.ts";
import { cClass, setCrewColors } from "../utils/format.ts";
import type { CampState, Character } from "../types/camp.ts";
import { ConfirmHost } from "./Confirm.tsx";
import { Crew } from "./Crew.tsx";
import { CrewDialog } from "./CrewDialog.tsx";
import { setWords } from "../utils/words.ts";

const base = { model: "claude-sonnet-5-5", effort: "medium", maxTurns: 20, defaultMaxTurns: 20, defaultModel: "claude-sonnet-5-5", defaultEffort: "medium", overridden: false, helpers: false, personality: "" };
const SCOUT = { ...base, id: "scout", name: "Scout", emoji: "🏹", role: "Research.", custom: false, color: null } as unknown as Character;
const PILOT = { ...base, id: "testpilot", name: "Test Pilot", emoji: "🧪", role: "Testing.", custom: true, color: "rose", handles: "tests", notFor: "prose",
  persona: "Reproduce first.", abilities: { write: "project", shell: true }, aliases: [] } as unknown as Character;
const S = { characters: [SCOUT, PILOT], xp: {} } as unknown as CampState;

const posts: { path: string; body: any }[] = [];
let reply: { status: number; body: object } = { status: 200, body: { ok: true } };
beforeEach(() => {
  posts.length = 0;
  reply = { status: 200, body: { ok: true } };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    posts.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("the crew bar has a + in its corner that opens the dialog; added crew members can be edited", () => {
  const onAdd = vi.fn(), onEdit = vi.fn(), onOpenAgent = vi.fn();
  render(<Crew S={S} store={createFeedStore()} pickerFor={null} onOpenAgent={onOpenAgent} onOpenPicker={() => {}} onAdd={onAdd} onEdit={onEdit} />);
  const bar = screen.getByRole("region", { name: "The crew" });
  // The roster: the crew, then the + in the corner.
  expect([...bar.parentElement!.children]).toEqual([bar, screen.getByRole("button", { name: "Add a crew member" })]);
  // Under the roster area, the "Crew" rail: it opens the bar up, or folds it down.
  const rail = screen.getByRole("button", { name: "Show more about the crew" });
  expect(rail.textContent).toBe("Crew");
  expect(rail.className).toBe("pc-crewbar__rail");
  expect(rail.getAttribute("aria-expanded")).toBe("false");
  expect(rail.previousElementSibling?.className).toBe("pc-crewbar__area");
  expect(rail.parentElement!.lastElementChild).toBe(rail);
  expect(bar.querySelector("button.pc-crewbar__add, .pc-crewbar__rail")).toBeNull(); // nothing but the crew inside the bar itself
  fireEvent.click(screen.getByRole("button", { name: "Add a crew member" }));
  expect(onAdd).toHaveBeenCalled();
  fireEvent.click(rail); // the pencil is on the cards, opened up
  fireEvent.click(screen.getByRole("button", { name: "Edit Test Pilot" }));
  expect(onEdit).toHaveBeenCalledWith(PILOT);
  expect(onOpenAgent).not.toHaveBeenCalled(); // the pencil doesn't also open their page
  expect(screen.queryByRole("button", { name: "Edit Scout" })).toBeNull();
  setCrewColors(S.characters);
  expect([cClass("Scout"), cClass("Test Pilot"), cClass("Stranger")]).toEqual(["c-scout", "c-x-rose", ""]);
});

test("a new crew member: the handle follows the name, and what you fill in is sent", async () => {
  const onSaved = vi.fn();
  render(<CrewDialog member={null} onClose={() => {}} onSaved={onSaved} />);
  const d = screen.getByRole("dialog", { name: "New crew member" });
  fireEvent.click(within(d).getByRole("button", { name: "Add to the crew" }));
  // What's missing is said in the foot, beside the buttons, and its box is marked.
  expect(within(d).getByRole("alert").textContent).toBe("Give the crew member a name.");
  expect(within(d).getByRole("alert").closest(".pc-dialog__foot")).toBeTruthy();
  expect(within(d).getByLabelText(/^Name/).getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(within(d).getByLabelText(/^Name/)); // and focus started there
  fireEvent.change(within(d).getByLabelText(/^Name/), { target: { value: "Map Maker" } });
  expect(within(d).queryByRole("alert")).toBeNull();
  expect((within(d).getByLabelText(/^Handle/) as HTMLInputElement).value).toBe("mapmaker");
  expect(within(d).getByText("You'll message them with @mapmaker.")).toBeTruthy();
  fireEvent.change(within(d).getByLabelText("Icon (an emoji)"), { target: { value: "🗺️" } });
  fireEvent.click(within(d).getByRole("radio", { name: "Green" }));
  // Who you're making is in view beside their name: the ring, in the colour picked.
  expect((d.querySelector(".pc-identity > .pc-avatar") as HTMLElement).style.getPropertyValue("--c")).toBe("var(--c-x-green)");
  fireEvent.change(within(d).getByLabelText(/^What they're for/), { target: { value: "Diagrams: draws maps of codebases." } });
  fireEvent.change(within(d).getByLabelText(/^How they work/), { target: { value: "Start from the entry points." } });
  // Reading the web and being able to change things: allowed, with a warning.
  const abilities = within(d).getByRole("group", { name: "What they can do" });
  expect(within(abilities).queryByRole("note")).toBeNull();
  fireEvent.click(within(abilities).getByLabelText(/Search the web/));
  fireEvent.change(within(abilities).getByLabelText("Write files"), { target: { value: "project" } });
  expect(within(abilities).getByRole("note").textContent).toMatch(/read the web and can also change things/);
  fireEvent.change(within(abilities).getByLabelText("Write files"), { target: { value: "outputs" } });
  expect(within(abilities).queryByRole("note")).toBeNull();
  fireEvent.click(within(d).getByRole("button", { name: "Add to the crew" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(posts).toEqual([{ path: "/api/crew", body: { action: "add", member: {
    id: "mapmaker", name: "Map Maker", emoji: "🗺️", color: "green", role: "Diagrams: draws maps of codebases.", personality: "", handles: "", notFor: "",
    persona: "Start from the entry points.", abilities: { web: true, write: "outputs", shell: false, wiki: true, images: false, browser: false, design: false },
  } } }]);
});

test("the camp's objection is shown; editing keeps the handle; removing asks first", async () => {
  reply = { status: 400, body: { error: 'There\'s already a crew member called "Scout" or answering to @scout. Pick another name or handle.' } };
  const onSaved = vi.fn();
  const { unmount } = render(<CrewDialog member={null} onClose={() => {}} onSaved={onSaved} />);
  fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Scout" } });
  fireEvent.change(screen.getByLabelText(/^What they're for/), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: "Add to the crew" }));
  await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/already a crew member/));
  expect(onSaved).not.toHaveBeenCalled();
  unmount();

  reply = { status: 200, body: { ok: true } };
  posts.length = 0;
  render(<CrewDialog member={PILOT} onClose={() => {}} onSaved={onSaved} />);
  const d = screen.getByRole("dialog", { name: "Edit Test Pilot" });
  expect((within(d).getByLabelText(/^Handle/) as HTMLInputElement).disabled).toBe(true);
  expect(within(d).getByText("You message them with @testpilot. The handle can't change: their memory and history are filed under it.")).toBeTruthy();
  expect((within(d).getByLabelText(/Run shell commands/) as HTMLInputElement).checked).toBe(true);
  fireEvent.change(within(d).getByLabelText(/^What they're for/), { target: { value: "Testing, with flight checks." } });
  fireEvent.click(within(d).getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(posts[0].body).toMatchObject({ action: "update", id: "testpilot", member: { name: "Test Pilot", role: "Testing, with flight checks.", abilities: { write: "project", shell: true } } });
  cleanup();

  render(<><CrewDialog member={PILOT} onClose={() => {}} onSaved={onSaved} /><ConfirmHost /></>);
  fireEvent.click(screen.getByRole("button", { name: "Remove from the crew" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
  expect(posts.at(-1)!.body).toEqual({ action: "remove", id: "testpilot" });
});

test("matching the theme: a name for the pack that's on is sent, and names for other packs are kept", async () => {
  setWords("starship", [{ id: "starship", name: "Starship" }] as any);
  const onSaved = vi.fn();
  const DESIGNER = { ...PILOT, id: "designer", name: "Designer", ownName: "Designer", emoji: "🎨", themed: { pirate: { name: "Figurehead Carver", emoji: "🪵" } } } as unknown as Character;
  render(<CrewDialog member={DESIGNER} onClose={() => {}} onSaved={onSaved} />);
  expect(screen.queryByRole("group", { name: "Under the Starship pack" })).toBeNull();
  fireEvent.click(screen.getByLabelText("Go by a Starship name while that theme pack is on"));
  const themed = within(screen.getByRole("group", { name: "Under the Starship pack" }));
  fireEvent.change(themed.getByLabelText("Name for Starship name"), { target: { value: "Design Officer" } });
  fireEvent.change(themed.getByLabelText("Icon for Starship name"), { target: { value: "🌌" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(posts[0].body.member).toMatchObject({ name: "Designer", matchTheme: true, themed: {
    pirate: { name: "Figurehead Carver", emoji: "🪵" }, starship: { name: "Design Officer", emoji: "🌌" },
  } });
  setWords(undefined);
});

const DRAFT = {
  name: "Changelog Clerk", emoji: "📜", color: "violet", role: "Release notes: reads what merged and drafts the changelog.",
  persona: "Read the merged pull requests first.", personality: "Brief.", handles: "changelogs", notFor: "code (the Artificer)",
  abilities: { write: "outputs", wiki: true }, mark: [{ rect: [6, 4, 12, 16, 1.5] }, { line: [9, 9, 15, 9] }],
};

test("someone new from a line about them: the draft fills the dialog, drawing and all, and nobody is added until you say", async () => {
  const onSaved = vi.fn();
  render(<CrewDialog member={null} onClose={() => {}} onSaved={onSaved} />);
  const d = screen.getByRole("dialog", { name: "New crew member" });
  const fill = within(d).getByRole("button", { name: "Fill in the rest" }) as HTMLButtonElement;
  expect(fill.disabled).toBe(true); // nothing to go on yet
  fireEvent.change(within(d).getByLabelText("A line about them"), { target: { value: "Reads our release notes and drafts the changelog" } });
  reply = { status: 200, body: { draft: DRAFT } };
  fireEvent.click(fill);
  await vi.waitFor(() => expect((within(d).getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Changelog Clerk"));
  expect(posts).toEqual([{ path: "/api/crew/draft", body: { about: "Reads our release notes and drafts the changelog" } }]);
  expect((within(d).getByLabelText(/^Handle/) as HTMLInputElement).value).toBe("changelogclerk");
  expect((within(d).getByLabelText(/^What they're for/) as HTMLInputElement).value).toBe(DRAFT.role);
  expect((within(d).getByLabelText(/^How they work/) as HTMLTextAreaElement).value).toBe(DRAFT.persona);
  expect((within(d).getByLabelText("Write files") as HTMLSelectElement).value).toBe("outputs");
  expect((within(d).getByLabelText(/Search the web/) as HTMLInputElement).checked).toBe(false);
  // Their ring has the drawing, in the colour the draft chose.
  const ring = d.querySelector(".pc-identity > .pc-avatar") as HTMLElement;
  expect(ring.style.getPropertyValue("--c")).toBe("var(--c-x-violet)");
  expect(ring.querySelector("svg rect")?.getAttribute("width")).toBe("12");
  expect(ring.querySelector("svg line")).toBeTruthy();
  expect(within(d).getByRole("button", { name: "Draft again" })).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();

  reply = { status: 200, body: { ok: true } };
  fireEvent.click(within(d).getByRole("button", { name: "Add to the crew" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(posts[1].path).toBe("/api/crew");
  expect(posts[1].body.member).toMatchObject({ id: "changelogclerk", name: "Changelog Clerk", color: "violet", mark: DRAFT.mark, abilities: { web: false, write: "outputs", shell: false, wiki: true } });
});

test("a draft that fails says so and leaves what you typed", async () => {
  render(<CrewDialog member={null} onClose={() => {}} onSaved={() => {}} />);
  const d = screen.getByRole("dialog", { name: "New crew member" });
  fireEvent.change(within(d).getByLabelText(/^Name/), { target: { value: "Mine" } });
  fireEvent.change(within(d).getByLabelText("A line about them"), { target: { value: "writes the changelog" } });
  reply = { status: 502, body: { error: "They couldn't be drafted: the small model's answer couldn't be read. Try once more." } };
  fireEvent.keyDown(within(d).getByLabelText("A line about them"), { key: "Enter" }); // Enter in the line drafts; it doesn't add anyone
  expect((await within(d).findByRole("alert")).textContent).toMatch(/couldn't be drafted/);
  expect(posts.map((p) => p.path)).toEqual(["/api/crew/draft"]);
  expect((within(d).getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Mine");
  expect(within(d).getByRole("button", { name: "Fill in the rest" })).toBeTruthy();
});

test("the icon alone: drawn from their name and what they're for, and taken off again for the emoji", async () => {
  const onSaved = vi.fn();
  render(<CrewDialog member={PILOT} onClose={() => {}} onSaved={onSaved} />);
  const d = screen.getByRole("dialog", { name: "Edit Test Pilot" });
  expect(within(d).queryByLabelText("A line about them")).toBeNull(); // the draft is for someone new
  reply = { status: 200, body: { mark: [{ circle: [12, 12, 7] }], emoji: "🧫" } };
  fireEvent.click(within(d).getByRole("button", { name: "Draw an icon" }));
  await within(d).findByRole("button", { name: "Draw another icon" });
  expect(posts).toEqual([{ path: "/api/crew/draft", body: { about: "Test Pilot: Testing.", icon: true } }]);
  expect(d.querySelector(".pc-identity > .pc-avatar svg circle")?.getAttribute("r")).toBe("7");
  expect((within(d).getByLabelText("Icon (an emoji)") as HTMLInputElement).value).toBe("🧪"); // their own emoji stays

  // Taken off, their emoji is back in the ring; drawn again, the drawing is what's saved.
  fireEvent.click(within(d).getByRole("button", { name: "Use the emoji instead" }));
  expect(d.querySelector(".pc-identity > .pc-avatar svg circle")).toBeNull();
  fireEvent.click(within(d).getByRole("button", { name: "Draw an icon" }));
  await within(d).findByRole("button", { name: "Draw another icon" });

  reply = { status: 200, body: { ok: true } };
  fireEvent.click(within(d).getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(posts.at(-1)!.path).toBe("/api/crew");
  expect(posts.at(-1)!.body.member.mark).toEqual([{ circle: [12, 12, 7] }]);
});
