// Settings → Skills: how many proposals wait, and the way to the Inbox to answer them; and the installed
// skills, a tile each under its owner, with the skill's card (what it is, who follows it always, Edit and
// Remove) under the tiles.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Settings } from "./Settings.tsx";
import { InstalledSkills, standing } from "./SkillsPage.tsx";
import { camp, posts, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("Settings → Skills says how many proposals are waiting and sends you to the Inbox to answer them", () => {
  const skill = (name: string) => ({ owner: "scribe", name, description: "How to do it", body: "Steps." });
  const onOpenActivity = vi.fn();
  const at = (skills: unknown[], open: typeof onOpenActivity | undefined = onOpenActivity) => {
    cleanup();
    render(<Settings S={{ ...camp(), skills } as unknown as CampState} section="skills" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} onOpenActivity={open} />);
    return screen.getByText(/proposed after/).closest("p") as HTMLElement;
  };
  let note = at([skill("release-notes"), skill("changelog")]);
  expect(note.textContent).toMatch(/Nothing goes live until you approve it\. 2 proposals are waiting\. Answer them in the Inbox$/);
  // The proposals themselves aren't listed here, so there's nothing to approve twice.
  expect(screen.queryByText("How to do it")).toBeNull();
  fireEvent.click(within(note).getByRole("button", { name: "Answer them in the Inbox" }));
  expect(onOpenActivity).toHaveBeenCalledWith("inbox");
  note = at([skill("release-notes")]);
  expect(note.textContent).toMatch(/1 proposal is waiting\. Answer it in the Inbox$/);
  note = at([]);
  expect(note.textContent).toMatch(/Nothing goes live until you approve it\. None is waiting\.$/);
  expect(within(note).queryByRole("button")).toBeNull();
});

// ---------- The installed skills ----------
type Skill = CampState["installedSkills"][number];
const skill = (owner: string, name: string, more: Partial<Skill> = {}): Skill => ({
  owner, name, description: `What ${name} is for.`, path: `skills/${owner}/${name}/SKILL.md`, commands: [], alwaysFor: [],
  uses: 0, reads: 0, always: 0, suggested: 0, followed: 0, last: null, state: "active", pinned: false, createdBy: null, ...more,
} as Skill);
const crew = [{ id: "quartermaster", name: "Quartermaster" }, { id: "scout", name: "Scout" }, { id: "scribe", name: "Scribe" }, { id: "outrider", name: "Outrider" }];
const withSkills = (installedSkills: Skill[]) => ({ ...camp(), characters: crew, installedSkills }) as unknown as CampState;
// A skill's tile, and what it says under the name.
const tile = (name: string) => screen.getByText(name, { selector: ".pc-provtile__name" }).closest("button")!;
const says = (name: string) => tile(name).querySelector(".pc-pill")!.textContent;

test("a tile says how the skill stands: who follows it always, then stale, pinned, and how much it's used", () => {
  const who = [{ id: "quartermaster" }, { id: "scout" }, { id: "scribe" }];
  expect(standing(skill("shared", "s"), who)).toEqual({ status: "Not used yet" });
  expect(standing(skill("shared", "s", { uses: 1 }), who)).toEqual({ status: "Used 1 time" });
  expect(standing(skill("shared", "s", { uses: 12 }), who)).toEqual({ status: "Used 12 times" });
  // Always on says so before how much it's used, and for how many of those who can use it.
  expect(standing(skill("shared", "s", { uses: 12, alwaysFor: ["scout"] }), who)).toEqual({ status: "Always on for 1", ok: true });
  expect(standing(skill("shared", "s", { alwaysFor: ["scout", "scribe"] }), who)).toEqual({ status: "Always on for 2", ok: true });
  expect(standing(skill("shared", "s", { alwaysFor: ["scout", "scribe", "quartermaster"] }), who)).toEqual({ status: "Always on for all", ok: true });
  // A crew member's own skill has only them to follow it.
  expect(standing(skill("scout", "s", { alwaysFor: ["scout"] }), [{ id: "scout" }])).toEqual({ status: "Always on", ok: true });
  // Someone ticked once who is no longer in the crew isn't counted.
  expect(standing(skill("shared", "s", { uses: 3, alwaysFor: ["gone"] }), who)).toEqual({ status: "Used 3 times" });
  // The curator's state and a pin are said only of a skill the crew wrote: it looks at no other.
  expect(standing(skill("scout", "s", { uses: 3, createdBy: "Scout", state: "stale" }), who)).toEqual({ status: "Stale", tone: "live" });
  expect(standing(skill("scout", "s", { uses: 3, createdBy: "Scout", pinned: true }), who)).toEqual({ status: "Pinned" });
  expect(standing(skill("scout", "s", { uses: 3, state: "stale", pinned: true }), who)).toEqual({ status: "Used 3 times" });
});

test("installed skills are tiles under their owner, and one card is open at a time across the owners", () => {
  render(<InstalledSkills S={withSkills([
    skill("shared", "plain-words", { alwaysFor: ["scout", "scribe"] }), skill("shared", "release-notes", { uses: 4, last: new Date().toISOString(), commands: ["npm run notes", "git log"] }),
    skill("scout", "read-logs", { description: "", createdBy: "Scout", state: "stale" }),
  ])} refresh={() => {}} />);
  // A group for each owner, by the crew member's name.
  const shared = screen.getByRole("group", { name: "Shared by everyone" }), scouts = screen.getByRole("group", { name: "Scout" });
  expect(within(shared).getAllByRole("button").map((b) => b.querySelector(".pc-provtile__name")!.textContent)).toEqual(["plain-words", "release-notes"]);
  expect(within(scouts).getAllByRole("button").length).toBe(1);
  expect([says("plain-words"), says("release-notes"), says("read-logs")]).toEqual(["Always on for 2", "Used 4 times", "Stale"]);
  // Nothing is open to begin with: the page is the tiles.
  expect(screen.queryByRole("region")).toBeNull();
  expect(screen.queryByText("What release-notes is for.")).toBeNull();

  // The card holds what the skill is, where it is, what it runs, how it stands and who follows it always.
  fireEvent.click(tile("release-notes"));
  const card = within(shared).getByRole("region", { name: "release-notes" });
  expect(within(card).getByText("What release-notes is for.")).toBeTruthy();
  expect(within(card).getByText("skills/shared/release-notes/SKILL.md")).toBeTruthy();
  expect(card.querySelector(".skill-commands")!.textContent).toBe("Runs without asking: npm run notesgit log");
  expect(within(card).getByText("Used 4 times, last today")).toBeTruthy();
  // (Everyone who's sent work can follow a shared skill: not Velocity's Outrider.)
  expect(within(within(card).getByRole("group", { name: "Who always follows release-notes" })).getAllByRole("checkbox").length).toBe(3);
  expect(within(card).getByRole("button", { name: "Edit" })).toBeTruthy();
  expect(within(card).getByRole("button", { name: "Remove" })).toBeTruthy();

  // Opening one under another owner closes it.
  fireEvent.click(tile("read-logs"));
  expect(screen.getAllByRole("region").length).toBe(1);
  const theirs = within(scouts).getByRole("region", { name: "read-logs" });
  expect(within(theirs).getByText("No description.")).toBeTruthy();
  expect(within(theirs).getByText("Stale")).toBeTruthy();
  expect(theirs.querySelector(".skill-commands")).toBeNull();
  expect(within(theirs).getByRole("button", { name: "Pin" })).toBeTruthy();
  expect(tile("release-notes").getAttribute("aria-expanded")).toBe("false");
  // And pressing its own tile again closes that.
  fireEvent.click(tile("read-logs"));
  expect(screen.queryByRole("region")).toBeNull();
});

test("a skill is edited and removed from its card: Remove asks first", async () => {
  const refresh = vi.fn();
  render(<InstalledSkills S={withSkills([skill("shared", "plain-words"), skill("scout", "read-logs")])} refresh={refresh} />);
  fireEvent.click(tile("read-logs"));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  const asked = screen.getByRole("alertdialog", { name: "Remove scout/read-logs?" });
  expect(posts).toEqual([]);
  fireEvent.click(within(asked).getByRole("button", { name: "Remove the skill" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/skills/remove", body: { owner: "scout", name: "read-logs" } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());

  // Edit opens the skill's files in the editor, over the page.
  const others = fetch;
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => path.startsWith("/api/skills/files")
    ? new Response(JSON.stringify(path.includes("&path=") ? { text: "Say it plainly." } : { owner: "shared", name: "plain-words", files: [{ path: "SKILL.md", size: 15, text: true }], commands: [] }))
    : others(path, init)));
  fireEvent.click(tile("plain-words"));
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  await waitFor(() => expect((screen.getByLabelText("The text of SKILL.md") as HTMLTextAreaElement).value).toBe("Say it plainly."));
  expect(screen.getByRole("dialog", { name: /Edit the skill shared\/plain-words/ })).toBeTruthy();
});

test("a tick on a card sets the skill always on for that crew member", async () => {
  const refresh = vi.fn();
  render(<InstalledSkills S={withSkills([skill("scout", "read-logs")])} refresh={refresh} />);
  expect(says("read-logs")).toBe("Not used yet");
  fireEvent.click(tile("read-logs"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Scout" }));
  await waitFor(() => expect(posts).toContainEqual({ path: "/api/skills/always", body: { owner: "scout", name: "read-logs", agents: ["scout"] } }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
});

test("with no skills installed the page says so, under the same heading and note", () => {
  render(<InstalledSkills S={withSkills([])} refresh={() => {}} />);
  expect(screen.getByText("Installed")).toBeTruthy();
  expect(screen.getByText(/Approved skills in skills\/<owner>\//)).toBeTruthy();
  expect(screen.getByText("None yet.")).toBeTruthy();
  expect(document.querySelector(".pc-provtile")).toBeNull();
});
