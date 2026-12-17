// Settings → Limits & budget: the limits that used to live on the Quests card.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Settings } from "./Settings.tsx";
import { camp, posts, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("limits: budget, expeditions at once, and quests at once", async () => {
  const { container } = render(<Settings S={camp()} section="limits" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Budget per expedition" }), { target: { value: "2.5" } });
  await act(async () => { fireEvent.submit(container.querySelector("form")!); });
  await act(async () => { fireEvent.change(screen.getByRole("combobox", { name: "Expeditions at once" }), { target: { value: "5" } }); });
  await act(async () => { fireEvent.change(screen.getByRole("combobox", { name: "Quests at once" }), { target: { value: "6" } }); });
  expect(posts).toEqual([
    { path: "/api/budget", body: { usd: 2.5 } },
    { path: "/api/parallel", body: { parallel: 5 } },
    { path: "/api/quests-at-once", body: { n: 6 } },
  ]);
});

test("runs a restart cut off: picked up by itself unless you say to ask first, or to leave them", async () => {
  render(<Settings S={camp()} section="limits" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  const pick = screen.getByRole("combobox", { name: "Pick up runs a restart cut off" }) as HTMLSelectElement;
  expect(pick.value).toBe("on");
  await act(async () => { fireEvent.change(pick, { target: { value: "ask" } }); });
  expect(posts.at(-1)).toEqual({ path: "/api/pick-up", body: { mode: "ask" } });
});

test("review by another provider: off until turned on, and then names who may stand in, as approved under Models", async () => {
  const off = render(<Settings S={camp({ reviewOtherProvider: false, reviewers: [{ id: "openai", name: "OpenAI", approved: false, usable: true }] } as any)} section="limits" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  const sw = within(screen.getByText("Review with a different provider").closest(".pc-setrow") as HTMLElement).getByRole("checkbox") as HTMLInputElement;
  expect(sw.checked).toBe(false);
  expect(screen.queryByText("Who may stand in as the reviewer")).toBeNull();
  await act(async () => { fireEvent.click(sw); });
  expect(posts.at(-1)).toEqual({ path: "/api/quest-checks", body: { otherProvider: true } });
  off.unmount();

  const setSection = vi.fn();
  render(<Settings S={camp({ reviewOtherProvider: true, reviewers: [{ id: "openai", name: "OpenAI", approved: true, usable: true }, { id: "groq", name: "Groq", approved: false, usable: true }] } as any)} section="limits" setSection={setSection} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  expect(screen.getByText(/OpenAI may be picked\. Each time one is, it's sent the diff and the files the Warden reads, and bills you/)).toBeTruthy();
  expect(screen.getByText(/Groq isn't approved\. Tick "approved for confidential projects" for it under/)).toBeTruthy();
  expect(screen.queryAllByRole("checkbox", { name: /may review changes/ })).toHaveLength(0);
  fireEvent.click(screen.getAllByRole("button", { name: "Settings → Models" })[0]);
  expect(setSection).toHaveBeenCalledWith("models");
});
