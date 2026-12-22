// The composer's Plan pilot button: there only once this tab is unlocked and the plan has a tested model,
// and its window opens on the page itself, not inside the composer.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PlanPilot } from "./PlanPilot.tsx";

const api = vi.hoisted(() => ({ unlocked: false, watchers: new Set<() => void>() }));
const plan = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock("../services/api.service.ts", () => ({
  api: vi.fn(async () => []),
  unlockPlan: vi.fn(),
  planUnlocked: () => api.unlocked,
  onPlanUnlock: (fn: () => void) => { api.watchers.add(fn); return () => api.watchers.delete(fn); },
}));
vi.mock("../services/chatgpt-plan.service.ts", () => ({ chatgptPlan: plan }));

const selection = { provider: "chatgpt_plan", registrationRef: "r1", model: "gpt-6" };
const granted = (tested: object[]) => ({ enabled: true, profiles: [], revocationUnconfirmed: false, attempt: { state: "idle" },
  connection: { signedIn: true, profile: { registrationRef: "r1", label: "Me" }, planPermission: "granted", usage: "open", tested, astraListed: false, astraVerified: false } });

beforeEach(() => { api.unlocked = false; api.watchers.clear(); plan.status.mockReset(); });
afterEach(() => cleanup());

test("no button while the tab isn't unlocked", async () => {
  render(<PlanPilot />);
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "Plan pilot" })).toBeNull();
  expect(plan.status).not.toHaveBeenCalled();
});

test("no button when the plan is unlocked but no model has been tested", async () => {
  api.unlocked = true;
  plan.status.mockResolvedValue(granted([]));
  render(<PlanPilot />);
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "Plan pilot" })).toBeNull();
});

test("the button comes once the tab is unlocked and a model is tested, and opens on the page", async () => {
  plan.status.mockResolvedValue(granted([selection]));
  const { container } = render(<PlanPilot />);
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "Plan pilot" })).toBeNull();
  api.unlocked = true;
  await act(async () => { for (const fn of api.watchers) fn(); });
  fireEvent.click(screen.getByRole("button", { name: "Plan pilot" }));
  const dialog = await screen.findByRole("dialog", { name: "Navigator · plan pilot" }); // fetched when it's opened
  expect(container.contains(dialog)).toBe(false);
  expect(dialog.closest(".modal-layer")?.parentElement).toBe(document.body);
});
