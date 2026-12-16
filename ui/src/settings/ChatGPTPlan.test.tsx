import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { stubSettings } from "../../../tests/helpers/chatgpt-plan.ts";
import type { PlanConnection, PlanSelection, PlanStatus } from "../../../src/shared/chatgpt-plan.ts";
import { astra, chatgptPlan, messages, type PlanClient } from "../services/chatgpt-plan.service.ts";
import { ApiError } from "../services/api.service.ts";
import { ChatGPTPlan, usePlanSettings } from "./ChatGPTPlan.tsx";
import { ChatGPTPlanPaused } from "./ChatGPTPlanRun.tsx";

const profile = { registrationRef: "p1", label: "Alex · Personal" };
const { registrationRef } = profile;
const selection: PlanSelection = { registrationRef, provider: "chatgpt_plan", model: astra };
const granted = { signedIn: true, planPermission: "granted", profile, astraVerified: false, astraListed: true, usage: "open", tested: [] } as const;
const status = (connection: PlanConnection = granted) => ({ enabled: true, profiles: [profile], connection, attempt: { state: "idle" }, revocationUnconfirmed: false } as const);
const out = status({ signedIn: false, planPermission: "unknown", astraVerified: false });
const model = { slug: astra, display_name: "Astra", visibility: "list" } as const;
const ok = <T,>(value: T) => ({ ok: true, value } as const);
const listing = () => ok({ registrationRef, models: [model] });
function Settings({ client }: { client: PlanClient }) {
  const panel = usePlanSettings(client);
  return panel ? <ChatGPTPlan panel={panel} /> : null;
}
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });

test("signed in without permission: only explicit reauthorization starts login, and cancel keeps the session", async () => {
  const s = status({ signedIn: true, profile, planPermission: "disabled", astraVerified: false });
  const connect = vi.fn(async () => ok({ ...s, attempt: { state: "pending" } } as const));
  const cancel = vi.fn(async () => ok(s));
  render(<Settings client={stubSettings({ status: async () => s, connect, cancel })} />);
  await screen.findByText("Plan access disabled");
  expect(screen.getByText(profile.label)).toBeTruthy();
  expect(screen.queryByText("Test connection")).toBeNull();
  click("Reauthorize");
  await screen.findByText("Cancel");
  expect(connect).toHaveBeenCalledWith({ registrationRef });
  click("Cancel");
  await screen.findByText("Reauthorize");
  expect(cancel).toHaveBeenCalledTimes(1);
});

test("pending sign-in polls status, stops on completion and never tests by itself", async () => {
  vi.useFakeTimers();
  const read = vi.fn<() => Promise<PlanStatus>>().mockResolvedValueOnce({ ...out, attempt: { state: "pending" } }).mockResolvedValue(status());
  const check = vi.fn();
  render(<Settings client={stubSettings({ status: read, models: async () => listing(), test: check })} />);
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(read).toHaveBeenCalledTimes(2);
  expect(check).not.toHaveBeenCalled();
  expect(screen.getByText("Not verified")).toBeTruthy();
});

test("first successful test requires consent; subsequent tests remain explicit and use the listed slug", async () => {
  const check = vi.fn(async () => ok(status({ ...granted, astraVerified: true, tested: [selection] })));
  const models = vi.fn(async () => listing());
  render(<Settings client={stubSettings({ status: async () => status(), models, test: check })} />);
  await screen.findByText("Test connection");
  expect(screen.getByRole("link", { name: "Manage usage" }).getAttribute("href")).toBe("https://chatgpt.com/settings/usage");
  expect(screen.getByText(/counts toward your plan usage/)).toBeTruthy();
  click("Refresh models");
  await waitFor(() => expect(models).toHaveBeenCalledWith({ registrationRef, refresh: true }));
  click("Test connection"); click("Cancel");
  expect(check).not.toHaveBeenCalled();
  click("Test connection"); click("Confirm and test");
  await screen.findByText("Using ChatGPT plan");
  expect(check).toHaveBeenCalledWith(selection);
  click("Test connection");
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2));
});

test("missing Astra requires explicit choice; another model never verifies Astra", async () => {
  const other = { ...selection, model: "another" };
  const c = { ...granted, astraListed: false } as const;
  const check = vi.fn(async () => ok(status({ ...c, tested: [other] })));
  render(<Settings client={stubSettings({ status: async () => status(c), test: check,
    models: async () => ok({ registrationRef, models: [{ ...model, slug: other.model, display_name: "Another model" }] }) })} />);
  await screen.findByText("Another model");
  expect(button("Test connection").hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText("Plan model"), { target: { value: other.model } });
  click("Test connection"); click("Confirm and test");
  await waitFor(() => expect(check).toHaveBeenCalledWith(other));
  await screen.findByText("Using ChatGPT plan");
  expect(screen.getByRole("combobox")).toHaveProperty("value", other.model);
  expect(screen.getByText("Astra unavailable for this account")).toBeTruthy();
  expect(screen.getByText("Unavailable")).toBeTruthy();
});

test("account mismatch fails closed and signout shows revocation warning", async () => {
  const signout = vi.fn(async () => ok({ ...out, revocationUnconfirmed: true }));
  render(<Settings client={stubSettings({ status: async () => status(), signout,
    models: async () => ok({ registrationRef: "wrong", models: [model] }) })} />);
  await screen.findByText(/Reconnect to verify/);
  expect(screen.queryByText("Test connection")).toBeNull();
  click("Sign out");
  await screen.findByText(/Remote revocation/);
  expect(signout).toHaveBeenCalledWith({ registrationRef });
  expect(button(`Reconnect ${profile.label}`)).toBeTruthy();
});

test("paused account displays only reported usage on demand", async () => {
  const usageLog = vi.fn(async () => ok([{ ...selection, runId: "run-1", parentId: "root", terminal: "paused", latencyMs: 17,
    usage: { input_tokens: 18, output_tokens: 2 } }] as const));
  render(<Settings client={{ ...stubSettings({ status: async () => status({ ...granted, usage: "paused" }) }), usageLog }} />);
  await screen.findByText(/allowance reached/);
  expect(usageLog).not.toHaveBeenCalled();
  click("View log");
  await screen.findByText(/18 input · 2 output/);
  expect(screen.getByText(/Run run-1 · Parent root/)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/\$|%/);
});

test("run card hides when disabled, defaults to resume only and requires disclosure before transfer", async () => {
  const resume = vi.fn(async () => {}), transfer = vi.fn(async () => {});
  const props = { selection, resume, issue: "usage_limit" } as const;
  const view = render(<ChatGPTPlanPaused {...props} enabled={false} />);
  expect(view.container.textContent).toBe("");
  view.rerender(<ChatGPTPlanPaused {...props} enabled />);
  expect(screen.getByText("Using ChatGPT plan")).toBeTruthy();
  expect(button("Resume")).toBeTruthy();
  expect(screen.queryByText(/Claude Code|API key/)).toBeNull();
  view.rerender(<ChatGPTPlanPaused {...props} enabled claudeCode={{ context: "Task and checkpoint summary only", transfer }} />);
  click("Continue with Claude Code");
  expect(screen.getByRole("alertdialog").textContent).toContain("Task and checkpoint summary only");
  click("Cancel");
  expect(transfer).not.toHaveBeenCalled();
  click("Continue with Claude Code"); click("Confirm transfer");
  await waitFor(() => expect(transfer).toHaveBeenCalledTimes(1));
  expect(resume).not.toHaveBeenCalled();
});

const cleanupStatus = (registrationRefs: string[], revocationUnconfirmed = false): PlanStatus => ({ enabled: false, signOut: { registrationRefs, revocationUnconfirmed } });

test("plan off with a kept sign-in: Sign out clears every account, and an unconfirmed revocation keeps its warning", async () => {
  const signout = vi.fn<PlanClient["signout"]>()
    .mockResolvedValueOnce(ok(cleanupStatus(["p2"], true)))
    .mockResolvedValueOnce(ok(cleanupStatus([], false)));
  render(<Settings client={stubSettings({ status: async () => cleanupStatus(["p1", "p2"]), signout })} />);
  await screen.findByText(/2 accounts are still signed in/);
  expect(screen.queryByText(/Remote revocation/)).toBeNull();
  expect(screen.queryByText("Test connection")).toBeNull();
  expect(screen.queryByText("Continue with ChatGPT")).toBeNull();
  click("Sign out");
  await screen.findByText(/Signed out\. No ChatGPT plan account/);
  expect(signout.mock.calls).toEqual([[{ registrationRef: "p1" }], [{ registrationRef: "p2" }]]);
  // The second sign-out confirmed its own revocation; the first one's warning still shows.
  expect(screen.getByRole("alert").textContent).toMatch(/Remote revocation could not be confirmed/);
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
});

test("plan off: a failed sign-out says so and leaves the button; no kept sign-in shows nothing", async () => {
  const signout = vi.fn(async () => ({ ok: false, issue: "unavailable" } as const));
  const view = render(<Settings client={stubSettings({ status: async () => cleanupStatus(["p1"]), signout })} />);
  await screen.findByText(/An account is still signed in/);
  click("Sign out");
  await screen.findByText(messages.unavailable);
  expect(button("Sign out")).toBeTruthy();
  view.unmount();
  const { container } = render(<Settings client={stubSettings({ status: async () => ({ enabled: false }) })} />);
  await act(() => Promise.resolve());
  expect(container.textContent).toBe("");
});

test("two store folders: the camp's own advice shows, with Retry", async () => {
  const read = vi.fn<PlanClient["status"]>().mockRejectedValueOnce(new ApiError("Conflicting ChatGPT plan stores: /a (this version's) and /b. Rename one.", 409))
    .mockRejectedValueOnce(new ApiError("Plan settings are unavailable.", 503)).mockResolvedValue(cleanupStatus(["p1"]));
  render(<Settings client={stubSettings({ status: read })} />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/^Conflicting ChatGPT plan stores: \/a .* Rename one\./);
  click("Retry");
  await screen.findByText(/^Could not check plan settings\./);
  click("Retry");
  await screen.findByText(/An account is still signed in/);
});

test("client accepts the sign-out status only with refs and a flag", async () => {
  const replies = [cleanupStatus(["p1"], true), { enabled: false, signOut: { registrationRefs: ["p1"], revocationUnconfirmed: false, label: "Alex" } },
    { enabled: false, signOut: { registrationRefs: [""], revocationUnconfirmed: false } }, { enabled: false, signOut: { registrationRefs: ["p1"] } }];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(replies.shift())));
  expect(await chatgptPlan.status()).toEqual(cleanupStatus(["p1"], true));
  for (let i = 0; i < 3; i++) await expect(chatgptPlan.status()).rejects.toThrow(/verify/);
});

test("client rejects inconsistent verification and malformed plan records", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(status({ ...granted, astraVerified: true })))
    .mockResolvedValueOnce(Response.json(ok([{ prompt: "not an activity" }]))));
  await expect(chatgptPlan.status()).rejects.toThrow(/verify/);
  expect(await chatgptPlan.usageLog?.()).toEqual({ ok: false, issue: "invalid_response" });
});
