// Settings → Models → a runner's panel: its state, switching it on, how it connects, and its models for Auto.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RunnerState } from "../../../src/providers/runners.provider.ts";
import { Runner, useRunners } from "./Runners.tsx";

// Each runner's panel, as the Models page opens it, fed by the same list.
function Runners({ stamp, away, refresh }: { stamp: string; away: boolean; refresh: () => void }) {
  const { list, changed } = useRunners(stamp, refresh);
  return <>{list?.map((r) => <Runner key={r.id} r={r} away={away} changed={changed} />)}</>;
}

const WAYS: RunnerState["ways"] = [
  { id: "signin", label: "Your GitHub Copilot sign-in", available: true, note: "Uses your GitHub Copilot subscription: no dollar cost here." },
  { id: "openai", label: "Your OpenAI key", available: true, note: "Metered at the key's API prices, and counted against budgets." },
  { id: "anthropic", label: "Your Anthropic key", available: false, note: "Connect an Anthropic key above to use this." },
];
const runner = (more: Partial<RunnerState> = {}): RunnerState => ({ id: "copilot", name: "GitHub Copilot", on: false, connect: "signin", ways: WAYS, checked: false, ready: false, models: [],
  held: "Its own shell and file tools are switched off when it starts.", ...more });
let now: RunnerState;
const posts: { path: string; body: any }[] = [];
beforeEach(() => {
  posts.length = 0; now = runner();
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/runners") return new Response(JSON.stringify({ runners: [now] }));
    const body = JSON.parse(String(init?.body ?? "{}"));
    posts.push({ path, body });
    if (body.on !== undefined) now = { ...now, on: body.on };
    return new Response(JSON.stringify({ ok: true, runner: now }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("a runner is off to begin with, says how it's held to approvals, and is switched on with one click", async () => {
  const refresh = vi.fn();
  render(<Runners stamp="" away={false} refresh={refresh} />);
  expect(await screen.findByText("Off", { selector: ".pc-pill" })).toBeTruthy();
  expect(screen.getByText(/own shell and file tools are switched off/)).toBeTruthy();
  expect(screen.queryByText("How it connects")).toBeNull();
  fireEvent.click(screen.getByLabelText(/Run GitHub Copilot as/));
  await waitFor(() => expect(posts).toEqual([{ path: "/api/runners/set", body: { id: "copilot", on: true } }]));
  expect(await screen.findByText("How it connects")).toBeTruthy();
  expect(refresh).toHaveBeenCalled();
});

test("signed out, it says so with what to do in the CLI itself, and can be checked again", async () => {
  now = runner({ on: true, checked: true, installed: true, signedIn: false, version: "1.2.3", problem: "GitHub Copilot isn't signed in.", hint: "Run `copilot login` in a terminal and sign in, then check again." });
  render(<Runners stamp="" away={false} refresh={() => {}} />);
  expect(await screen.findByText(/Not signed in · 1\.2\.3/)).toBeTruthy();
  expect(screen.getByText(/Run `copilot login` in a terminal/)).toBeTruthy();
  fireEvent.click(screen.getByText("Check again"));
  await waitFor(() => expect(posts).toEqual([{ path: "/api/runners/check", body: { id: "copilot" } }]));
});

test("ready, it shows which way it's connected, lets you choose a key that's there, and which models Auto may pick", async () => {
  now = runner({ on: true, checked: true, installed: true, signedIn: true, ready: true, models: [{ id: "copilot:gpt-x", name: "GPT X", auto: false }] });
  render(<Runners stamp="" away={false} refresh={() => {}} />);
  expect(await screen.findByText(/Ready · your sign-in \(subscription\)/)).toBeTruthy();
  expect((screen.getByLabelText(/Your Anthropic key/) as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/Your OpenAI key/));
  await waitFor(() => expect(posts[0]).toEqual({ path: "/api/runners/set", body: { id: "copilot", connect: "openai" } }));
  fireEvent.click(screen.getByLabelText("Auto may use GPT X through GitHub Copilot"));
  await waitFor(() => expect(posts[1]).toEqual({ path: "/api/runners/set", body: { id: "copilot", model: "copilot:gpt-x", auto: true } }));
});

test("away from the outpost's own machine nothing can be switched", async () => {
  render(<Runners stamp="" away refresh={() => {}} />);
  expect(await screen.findByText(/switched on only from/)).toBeTruthy();
  expect((screen.getByLabelText(/Run GitHub Copilot as/) as HTMLInputElement).disabled).toBe(true);
});

test("what the last check found is shown: that it passed, that it confirmed nothing, or why the runner isn't offered", async () => {
  now = runner({ on: true, checked: true, installed: true, signedIn: true, ready: true, selfTest: { ran: true, ok: true, unsafe: false, text: "Tried on 1.2.3: the test tool was reached, and no tool of its own ran or asked to." } });
  const first = render(<Runners stamp="" away={false} refresh={() => {}} />);
  expect(await screen.findByText(/Last check: Tried on 1\.2\.3/)).toBeTruthy();
  expect(screen.getByText(/makes a real model request or two, on your GitHub Copilot account/)).toBeTruthy();
  first.unmount();
  now = runner({ on: true, checked: true, installed: true, signedIn: true, ready: true, connect: "openai", selfTest: { ran: true, ok: false, unsafe: false, text: "It didn't finish in 90 seconds." } });
  const second = render(<Runners stamp="a" away={false} refresh={() => {}} />);
  expect(await screen.findByText(/Not confirmed by the last check: It didn't finish in 90 seconds\./)).toBeTruthy();
  expect(screen.getByText(/makes a real model request or two, billed to that key/)).toBeTruthy();
  second.unmount();
  const why = "It used a tool of its own (shell) although it was started with its own tools switched off.";
  now = runner({ on: true, checked: true, installed: true, signedIn: true, ready: false, problem: why, hint: "It isn't run until a check passes.", selfTest: { ran: true, ok: false, unsafe: true, text: why } });
  render(<Runners stamp="b" away={false} refresh={() => {}} />);
  expect(await screen.findByText(why)).toBeTruthy();
  expect(screen.queryByText(/last check/i)).toBeNull();
});

test("it says how its own tools are told from the outpost's, and shows a hold that is on the way not chosen", async () => {
  const why = "It used a tool of its own (shell) although it was started with its own tools switched off.";
  const told = "When it was last checked, its reports of this outpost's tools didn't carry both the tool's name and its input, so its own tools are told from this outpost's by inference only: one reported the way this outpost's tools are can pass unseen.";
  now = runner({ on: true, checked: true, installed: true, signedIn: true, ready: true, connect: "openai", toldApart: told,
    ways: WAYS.map((way) => (way.id === "signin" ? { ...way, heldBack: why } : way)) });
  const first = render(<Runners stamp="" away={false} refresh={() => {}} />);
  expect(await screen.findByText(told)).toBeTruthy();
  expect(screen.getByText(new RegExp(`Held back on this way of connecting until a check passes on it: ${why.replace(/[()]/g, "\\$&")}`))).toBeTruthy();
  first.unmount();
  // On the way that is chosen, the hold is the problem shown, not said a second time beside the choice.
  now = runner({ on: true, checked: true, installed: true, signedIn: true, ready: false, problem: why, hint: "It isn't run until a check passes.",
    ways: WAYS.map((way) => (way.id === "signin" ? { ...way, heldBack: why } : way)) });
  render(<Runners stamp="c" away={false} refresh={() => {}} />);
  expect(await screen.findByText(why)).toBeTruthy();
  expect(screen.queryByText(/Held back on this way/)).toBeNull();
});
