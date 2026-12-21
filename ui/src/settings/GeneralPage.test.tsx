// Settings → General: the outpost's name and what it's for, and today's cost in the status menu.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { Header } from "../components/Header.tsx";
import { createFeedStore } from "../feed/store.ts";
import { camp, posts, show, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("General has neither what runs the crew nor the Anthropic key: both are on Models", () => {
  show("general", { ...camp(), anthropic: { connected: true, saved: true, environment: false, from: "camp" } });
  expect(screen.queryByRole("radiogroup", { name: "Runtime" })).toBeNull();
  expect(screen.queryByLabelText("Anthropic API key")).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove key" })).toBeNull();
});

test("files that can't be read are named at the top, each with why", () => {
  show("general", { ...camp(), unreadable: [{ path: "camp/rules.json", why: "EACCES: permission denied" }, { path: "camp/inbox.md", why: "EIO: i/o error" }] });
  const said = screen.getByRole("alert").textContent;
  expect(said).toMatch(/2 of this outpost's files can't be read/);
  expect(said).toMatch(/camp\/rules\.json \(EACCES: permission denied\); camp\/inbox\.md \(EIO/);
});

test("today's cost can be taken out of the top bar's status menu, at once, and stays out in this browser", () => {
  localStorage.clear();
  const S = { ...camp(), spend: { today: 1.5 } } as unknown as CampState;
  render(<Header S={S} store={createFeedStore()} conn="live" refresh={() => {}} />);
  show("general", S);
  // The spend is in the menu under the status chip; a click elsewhere (on the setting) shuts it, so it's opened each time.
  const spend = () => { fireEvent.click(screen.getByRole("button", { name: /^Idle/ })); const there = screen.queryByText("$1.50 today"); fireEvent.click(screen.getByRole("button", { name: /^Idle/ })); return there; };
  expect(spend()).toBeTruthy();

  fireEvent.click(screen.getByRole("checkbox", { name: /Shown/ }));
  expect(spend()).toBeNull();
  expect(screen.getByRole("checkbox", { name: /Hidden/ })).toHaveProperty("checked", false);
  expect(localStorage.getItem("camp-show-cost")).toBe("0");

  fireEvent.click(screen.getByRole("checkbox", { name: /Hidden/ }));
  expect(spend()).toBeTruthy();
  localStorage.clear();
});

test("ADHD-style replies are switched on from General, and the row says when they apply", () => {
  show("general");
  const row = screen.getByText("ADHD-style replies").closest(".pc-setrow") as HTMLElement;
  expect(within(row).getByText(/Applies from the next run/)).toBeTruthy();
  fireEvent.click(within(row).getByRole("checkbox"));
  expect(posts).toEqual([{ path: "/api/adhd-replies", body: { on: true } }]);
});

test("General renames the outpost: the name is first on the page, and Save sends it to the camp", async () => {
  show("general");
  const input = screen.getByRole("textbox", { name: "Outpost name" });
  expect(document.querySelector(".pc-setrow")).toBe(input.closest(".pc-setrow")); // the first row on the page
  expect((input as HTMLInputElement).value).toBe("Home");
  const save = within(input.closest("form")!).getByRole("button", { name: "Save" });
  expect((save as HTMLButtonElement).disabled).toBe(true); // nothing changed yet
  fireEvent.change(input, { target: { value: "Work" } });
  await act(async () => { fireEvent.click(save); });
  expect(posts).toContainEqual({ path: "/api/outpost/name", body: { name: "Work" } });
  expect(screen.getAllByRole("status").map((s) => s.textContent).join(" ")).toMatch(/Saved/);
});

test("General says what the outpost is for, right under its name, and Save sends it to the camp", async () => {
  show("general");
  const box = screen.getByRole("textbox", { name: "What this outpost is for" });
  expect(box.closest(".pc-setrow")!.previousElementSibling?.contains(screen.getByRole("textbox", { name: "Outpost name" }))).toBe(true);
  const save = within(box.closest("form")!).getByRole("button", { name: "Save" });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(box, { target: { value: "The payments team at Acme." } });
  await act(async () => { fireEvent.click(save); });
  expect(posts).toContainEqual({ path: "/api/outpost/description", body: { description: "The payments team at Acme." } });
});
