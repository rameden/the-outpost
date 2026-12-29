// Slack on the page: off until it's turned on, says what leaves this machine before that, sends
// the tokens once and never holds them, and shows plainly whether it's connected.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CampState } from "../types/camp.ts";
import { ConfirmHost } from "./Confirm.tsx";
import { SlackConnection } from "./Slack.tsx";
import { setOutpostName } from "../config/outpost.ts";
import { slackManifest } from "../../../src/shared/slackmanifest.ts";

const calls: { url: string; body?: any }[] = [];
let answer: (url: string, body?: any) => { status?: number; json: unknown } = () => ({ json: {} });
beforeEach(() => {
  calls.length = 0;
  answer = () => ({ json: {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const a = answer(url, body);
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const OFF = { on: false, appToken: false, botToken: false, users: [] as string[], channel: "", project: "", state: "off", error: null as string | null, team: null as string | null, bot: null as string | null };
const state = (slack: Partial<typeof OFF> = {}) => ({
  slack: { ...OFF, ...slack },
  history: { projects: [{ id: "general", name: "General" }, { id: "proj-1", name: "Launch" }] },
}) as unknown as CampState;
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

test("off: it says so, and says what leaves this machine before it's turned on; Turn on waits for both tokens and someone listed", () => {
  render(<SlackConnection S={state()} refresh={() => {}} />);
  expect(screen.getByText("Off")).toBeTruthy();
  const note = screen.getByRole("note").textContent!;
  expect(note).toMatch(/What leaves this machine/);
  expect(note).toMatch(/Slack's servers/);
  expect(note).toMatch(/confidential project/);
  expect(note).toMatch(/Approvals can't be given from Slack/);
  expect((screen.getByLabelText("App-level token") as HTMLInputElement).type).toBe("password");
  expect((screen.getByLabelText("Bot token") as HTMLInputElement).type).toBe("password");
  expect(button("Turn on").disabled).toBe(true);
  fill("App-level token", "xapp-1-A0-abc"); fill("Bot token", "xoxb-1-2-abc");
  expect(button("Turn on").disabled).toBe(true); // nobody listed yet
  fill("Slack member IDs", "U012AB3CD");
  expect(button("Turn on").disabled).toBe(false);
  expect(screen.queryByRole("button", { name: "Unlink" })).toBeNull(); // nothing kept to unlink
  expect(screen.getByText("Setting up the Slack app")).toBeTruthy();
});

test("turning on: the tokens, people, channel and project are sent once, the boxes are emptied, and a refusal is shown", async () => {
  const refresh = vi.fn();
  render(<SlackConnection S={state()} refresh={refresh} />);
  fill("App-level token", "xapp-1-A0-abc"); fill("Bot token", "xoxb-1-2-abc");
  fill("Slack member IDs", "U012AB3CD, U045EF6GH"); fill("Slack channel ID", " C012AB3CD ");
  fireEvent.change(screen.getByLabelText("Project for Slack conversations"), { target: { value: "proj-1" } });

  answer = () => ({ status: 400, json: { error: "\"general\" isn't a Slack channel ID." } });
  fireEvent.click(button("Turn on"));
  expect((await screen.findByRole("alert")).textContent).toContain("\"general\" isn't a Slack channel ID.");
  expect(refresh).not.toHaveBeenCalled();
  expect((screen.getByLabelText("Bot token") as HTMLInputElement).value).toBe("xoxb-1-2-abc"); // kept to fix and try again

  answer = () => ({ json: {} });
  fireEvent.click(button("Turn on"));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(calls.at(-1)).toEqual({ url: "/api/slack", body: { appToken: "xapp-1-A0-abc", botToken: "xoxb-1-2-abc", users: "U012AB3CD, U045EF6GH", channel: "C012AB3CD", project: "proj-1", on: true } });
  expect((screen.getByLabelText("App-level token") as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText("Bot token") as HTMLInputElement).value).toBe("");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("on: connected, connecting, or not connected with Slack's reason; the tokens are never in the page", () => {
  const kept = { on: true, appToken: true, botToken: true, users: ["U012AB3CD", "U045EF6GH"], channel: "C012AB3CD" };
  const { rerender } = render(<SlackConnection S={state({ ...kept, state: "connected", team: "Team", bot: "outpost" })} refresh={() => {}} />);
  expect(screen.getByText("Connected")).toBeTruthy();
  expect(screen.getByText("Team · @outpost")).toBeTruthy();
  expect(screen.getByText("Listening for 2 people, in direct messages and in C012AB3CD.")).toBeTruthy();
  expect(screen.queryByRole("note")).toBeNull(); // said before it was turned on
  expect((screen.getByLabelText("App-level token") as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText("App-level token") as HTMLInputElement).placeholder).toMatch(/^Kept\./);
  expect(document.body.innerHTML).not.toMatch(/xapp-1|xoxb-1/);
  expect(button("Save changes").disabled).toBe(true); // nothing changed
  expect(button("Turn off")).toBeTruthy();

  rerender(<SlackConnection S={state({ ...kept, state: "connecting" })} refresh={() => {}} />);
  expect(screen.getByText("Connecting…")).toBeTruthy();
  rerender(<SlackConnection S={state({ ...kept, state: "error", error: "Slack didn't accept the bot token." })} refresh={() => {}} />);
  expect(screen.getByText("Not connected")).toBeTruthy();
  expect(screen.getByText("Slack didn't accept the bot token.")).toBeTruthy();
});

test("turning off and unlinking", async () => {
  const refresh = vi.fn();
  render(<><SlackConnection S={state({ on: true, appToken: true, botToken: true, users: ["U012AB3CD"], state: "connected" })} refresh={refresh} /><ConfirmHost /></>);
  fireEvent.click(button("Turn off"));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(calls.at(-1)).toEqual({ url: "/api/slack", body: { users: "U012AB3CD", channel: "", project: "", on: false } }); // no tokens sent

  fireEvent.click(button("Unlink"));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Unlink" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(calls.at(-1)).toEqual({ url: "/api/slack", body: { disconnect: true } });
});

test("setting up: one link makes the Slack app, named after this outpost, and the manifest can be copied to paste instead", async () => {
  setOutpostName("Meltwater");
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<SlackConnection S={state()} refresh={() => {}} />);
  fireEvent.click(screen.getByText("Setting up the Slack app"));
  const link = new URL((screen.getByRole("link", { name: "Create the Slack app" }) as HTMLAnchorElement).href);
  expect(link.origin + link.pathname).toBe("https://api.slack.com/apps");
  expect(JSON.parse(link.searchParams.get("manifest_json")!)).toEqual(slackManifest("Meltwater"));
  expect(screen.getAllByRole("listitem")).toHaveLength(4);

  fireEvent.click(button("Copy the manifest"));
  expect(await screen.findByText("Copied.")).toBeTruthy();
  expect(JSON.parse(writeText.mock.calls[0][0])).toEqual(slackManifest("Meltwater"));
});
