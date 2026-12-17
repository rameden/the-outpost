// The Settings page: moving between sections, closing it, and the ways out of it to the pages its
// lines point at. Each section's own tests sit beside its page.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Settings } from "./Settings.tsx";
import { SETTINGS_SECTIONS } from "./sections.ts";
import { hear } from "../services/bus.service.ts";
import { Opener, expectTabWraps } from "../components/modal.fixtures.tsx";
import { camp, posts, show, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("the section names the page knows without loading Settings are the ones its nav lists", () => {
  const { setSection } = show("general");
  const nav = screen.getByRole("navigation", { name: "Settings sections" });
  for (const b of nav.querySelectorAll("button")) fireEvent.click(b);
  expect(setSection.mock.calls.map(([id]) => id).sort()).toEqual([...SETTINGS_SECTIONS].sort());
});

test("the nav moves between sections and Escape closes", () => {
  const { setSection, onClose } = show("general");
  expect(screen.getByText("Outpost name")).toBeTruthy();
  // Only the group holding the open section starts open: Approvals is under Safety, which opens first.
  expect(screen.queryByRole("button", { name: /Approvals/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Safety" }));
  fireEvent.click(screen.getByRole("button", { name: /Approvals/ }));
  expect(setSection).toHaveBeenCalledWith("approvals");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).toHaveBeenCalled();
});

test("it's a modal, the catalog's SettingsFrame, that says where you are in it", () => {
  const { onClose } = show("approvals");
  const dialog = screen.getByRole("dialog", { name: "Settings" });
  expect(dialog.classList.contains("pc-settings")).toBe(true);
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(dialog.querySelector(".pc-settings__crumbs")!.textContent).toBe("Settings › Approvals");
  const nav = screen.getByRole("navigation", { name: "Settings sections" });
  expect(within(nav).getByRole("button", { name: /Approvals/ }).getAttribute("aria-current")).toBe("page");
  // A press on the dimmed page behind it goes back; one inside the panel doesn't.
  const backdrop = dialog.parentElement!;
  fireEvent.mouseDown(dialog); fireEvent.click(dialog);
  expect(onClose).not.toHaveBeenCalled();
  // A text selection that starts in the panel and ends outside isn't a click outside.
  fireEvent.mouseDown(dialog.querySelector(".pc-settings__crumbs")!); fireEvent.click(backdrop);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.mouseDown(backdrop); fireEvent.click(backdrop);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("what moved to the Activity page, and the wiki's page, aren't sections here; Memory, Skills and Connectors still are", () => {
  show("limits");
  const nav = screen.getByRole("navigation", { name: "Settings sections" });
  // The other groups are closed (their items are hidden, not gone), so look for them hidden too.
  for (const name of ["Memory", "Skills", "Connectors", "Limits & budget"]) expect(within(nav).getByRole("button", { name: new RegExp(name), hidden: true })).toBeTruthy();
  for (const name of [/^Wiki/, /Scheduled jobs/, /^Inbox/, /^Stats/, /Usage/, /unasked/i]) expect(within(nav).queryByRole("button", { name, hidden: true })).toBeNull();
});

test("Automatic work is a section under Camp, and the nav carries no counts: what's waiting is counted in the Inbox", () => {
  const waiting = { ...camp(), skills: [{ owner: "scribe", name: "release-notes", description: "", body: "" }], memoryProposals: [{ id: "m1" }], inbox: [{ heading: "h", body: "b", seen: false }] } as unknown as CampState;
  const { setSection } = show("general", waiting);
  const nav = screen.getByRole("navigation", { name: "Settings sections" });
  const group = [...nav.querySelectorAll(".pc-settings__group")].find((g) => g.querySelector(".pc-settings__group-title")?.textContent === "Camp") as HTMLElement;
  expect(within(group).getByRole("button", { name: "Automatic work" })).toBeTruthy();
  fireEvent.click(within(nav).getByRole("button", { name: "Automatic work" }));
  expect(setSection).toHaveBeenLastCalledWith("automatic");
  // Knowledge is closed while General is open: its items are there, hidden.
  expect((within(nav).getByRole("button", { name: /Skills/, hidden: true }).textContent ?? "").trim()).toBe("Skills");
  expect((within(nav).getByRole("button", { name: /Memory/, hidden: true }).textContent ?? "").trim()).toBe("Memory");
  expect(nav.querySelector(".pc-settings__count")).toBeNull();
});

test("Automatic work holds the switches; its links to what was proposed lead to the Inbox, and the one to scheduled jobs to that tab", async () => {
  const home = { name: "Ryley", today: "2026-11-13", brief: null, days: [], board: { weeks: [] }, offers: [], held: [],
    retros: [{ project: "p1", name: "web", week: "2026-11-09", label: "11/09 to 11/15/2026", written: "", requests: 12, heard: 4, proposed: ["Sign every commit."], skill: "scribe/release-notes" }],
    drive: { brief: true, briefAt: "08:00", retro: false, debrief: false }, pulls: { count: 0 } };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.body) posts.push({ path, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(String(path).startsWith("/api/home") ? home : { ok: true }), { status: 200 });
  }));
  const S = { ...camp(), history: { projects: [], conversations: [] }, triggers: [] } as unknown as CampState;
  const onOpenActivity = vi.fn();
  render(<Settings S={S} section="automatic" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} onOpenActivity={onOpenActivity} />);
  const brief = (await screen.findByText("Morning brief")).closest(".pc-setrow") as HTMLElement;
  await act(async () => { fireEvent.click(within(brief).getByRole("checkbox")); });
  expect(posts).toContainEqual({ path: "/api/drive", body: { brief: false } });
  fireEvent.click(screen.getByRole("button", { name: "Look them over" }));
  expect(onOpenActivity).toHaveBeenLastCalledWith("inbox");
  fireEvent.click(screen.getByRole("button", { name: "Review the draft" }));
  expect(onOpenActivity).toHaveBeenLastCalledWith("inbox");
  fireEvent.click(screen.getByRole("button", { name: "Scheduled jobs" }));
  expect(onOpenActivity).toHaveBeenLastCalledWith("jobs");
});

test("Settings → Memory keeps the two switches and links to the Memory page for the lines", async () => {
  const asked: unknown[] = [];
  const off = hear((a) => asked.push(a));
  show("memory", { ...camp(), memory: [], memoryProposals: [{ id: "p1" }] } as unknown as CampState);
  expect(screen.getByRole("checkbox", { name: /Offer a shorter version/ })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: /suggest what's worth keeping/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Memory page" }));
  expect(asked).toEqual([{ do: "command", name: "memory" }]);
  off();
});

test("General keeps to the camp's basics: looks, notifications and other devices each have a page of their own", () => {
  show("general");
  for (const gone of ["Theme pack", "Colours", "Decorations"]) expect(screen.queryByRole("group", { name: gone })).toBeNull();
  for (const gone of ["Browser notifications", "Uploads", "Other devices"]) expect(screen.queryByText(gone)).toBeNull();
  cleanup();
  show("devices");
  expect(screen.getByText("Other devices")).toBeTruthy();
  expect(screen.getByText("Uploads")).toBeTruthy();
  // How long bug reports are kept, and how many, is said where the other kept files are.
  expect(screen.getByText("Bug reports")).toBeTruthy();
  expect(screen.getByText(/Kept 90 days, with room for 200 reports or 1 GB\./)).toBeTruthy();
  expect(screen.getByText(/kept for 90 days from when this outpost first had it, then deleted.*what went is said in the feed.*a ticket or a conversation still refers to is kept on/)).toBeTruthy();
  cleanup();
  show("notifications");
  expect(screen.getByText("Browser notifications")).toBeTruthy();
});

test("the nav is grouped as Camp, Look & sound, Safety, Access, Knowledge, in that order", () => {
  show("general");
  const nav = screen.getByRole("navigation", { name: "Settings sections" });
  const titles = [...nav.querySelectorAll(".pc-settings__group .pc-settings__group-title")].map((e) => e.textContent);
  expect(titles).toEqual(["Camp", "Look & sound", "Safety", "Access", "Knowledge"]);
});

test("on a narrow screen the nav is one select: every section is in it, and picking one goes there", () => {
  const { setSection } = show("general");
  const pick = screen.getByRole("combobox", { name: "Settings section" }) as HTMLSelectElement;
  expect(pick.value).toBe("general");
  expect([...pick.options].map((o) => o.value).sort()).toEqual([...SETTINGS_SECTIONS].sort());
  fireEvent.change(pick, { target: { value: "limits" } });
  expect(setSection).toHaveBeenCalledWith("limits");
});

test("Tab stays inside Settings, it opens on its close button, and focus goes back to what opened it when it closes", () => {
  render(<Opener>{(close) => <Settings S={camp()} section="general" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={close} />}</Opener>);
  const opener = screen.getByRole("button", { name: "Open it" });
  opener.focus();
  fireEvent.click(opener);
  const page = screen.getByRole("dialog");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close settings" }));
  expectTabWraps(page);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});
