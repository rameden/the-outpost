// Settings → Limits & budget: the limits that used to live on the Quests card.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Settings } from "./Settings.tsx";
import { camp, posts, stubPosts } from "./settings.fixtures.tsx";

beforeEach(stubPosts);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("limits: budget, expeditions at once, and quests at once", async () => {
  const { container } = render(<Settings S={camp()} section="limits" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText("Budget per expedition"), { target: { value: "2.5" } });
  await act(async () => { fireEvent.submit(container.querySelector(".inline-form")!); });
  await act(async () => { fireEvent.change(screen.getByLabelText("Expeditions at once"), { target: { value: "5" } }); });
  await act(async () => { fireEvent.change(screen.getByLabelText("Quests at once"), { target: { value: "6" } }); });
  expect(posts).toEqual([
    { path: "/api/budget", body: { usd: 2.5 } },
    { path: "/api/parallel", body: { parallel: 5 } },
    { path: "/api/quests-at-once", body: { n: 6 } },
  ]);
});

test("review by another provider: off until turned on, and then only the providers approved here", async () => {
  const off = render(<Settings S={camp({ reviewOtherProvider: false, reviewers: [{ id: "openai", name: "OpenAI", approved: false, usable: true }] } as any)} section="limits" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  const sw = within(screen.getByText("Review with a different provider").closest(".set-row") as HTMLElement).getByRole("checkbox") as HTMLInputElement;
  expect(sw.checked).toBe(false);
  expect(screen.queryByText(/may review changes/)).toBeNull();
  await act(async () => { fireEvent.click(sw); });
  expect(posts.at(-1)).toEqual({ path: "/api/quest-checks", body: { otherProvider: true } });
  off.unmount();

  render(<Settings S={camp({ reviewOtherProvider: true, reviewers: [{ id: "openai", name: "OpenAI", approved: false, usable: true }, { id: "copilot", name: "GitHub Copilot", approved: true, usable: false }] } as any)} section="limits" setSection={() => {}} refresh={() => {}} onAttachLink={() => {}} onClose={() => {}} />);
  const openai = screen.getByRole("checkbox", { name: /OpenAI may review changes/ }) as HTMLInputElement;
  expect(openai.checked).toBe(false);
  expect(screen.getByText(/Until you tick this, OpenAI is never picked to stand in as the reviewer\. Ticked, it may be, and each time it's sent the diff and the files the Warden reads, and bills you for it\. \(A Warden on Auto, or on one of its models, runs there either way\.\)/)).toBeTruthy();
  expect(screen.getByText(/GitHub Copilot may be picked to stand in as the reviewer\. Each time it is, it's sent the diff and the files the Warden reads, and bills you/)).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: /GitHub Copilot may review changes \(not connected now\)/ })).toBeTruthy();
  await act(async () => { fireEvent.click(openai); });
  expect(posts.at(-1)).toEqual({ path: "/api/quest-checks", body: { reviewer: { id: "openai", on: true } } });
});
