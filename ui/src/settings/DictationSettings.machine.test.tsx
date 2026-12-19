// Settings → Voice, the Dictation half, with a model on this machine: offered beside the providers
// (or greyed with why, where sherpa-onnx isn't installed), and once chosen: which model with its
// size, its download with how far it's got, removing it, and the line that nothing leaves the
// machine. The camp's ear is a stubbed state, answered here route by route.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DictationSettings } from "./DictationSettings.tsx";
import { three } from "../services/dictation.fixtures.ts";
import type { ListenState } from "../services/dictation.service.ts";
import type { ListenMachine } from "../services/listenmachine.service.ts";

const WHERE = "Your voice stays on this machine: the model runs here, and nothing is sent anywhere.";
const MODELS: ListenMachine["models"] = [
  { id: "moonshine-base", name: "Moonshine base", about: "Quick, and good for most dictation.", bytes: 286_929_760, fetched: false, words: false },
  { id: "moonshine-tiny", name: "Moonshine tiny", about: "The lightest.", bytes: 123_967_539, fetched: false, words: false },
  { id: "parakeet", name: "Parakeet", about: "The most accurate.", bytes: 661_288_526, fetched: false, words: true },
];
function machine(over: Partial<ListenMachine> = {}): ListenMachine {
  return { ready: false, reason: "Download Moonshine base in Settings → Voice to dictate on this machine.", state: "missing", model: "moonshine-base", models: MODELS.map((m) => ({ ...m })), language: "en", languages: "English only for now.", where: WHERE, ...over };
}
// The camp's state: the three providers, and the machine (chosen when onMachine).
function ear(m: ListenMachine | undefined, onMachine = false): ListenState {
  const base = three("gemini");
  if (!m) return base;
  return onMachine
    ? { ...base, ready: m.ready, engine: "machine", provider: "machine", providerName: "this machine", ...(m.reason ? { reason: m.reason } : { reason: undefined }), where: WHERE, machine: m }
    : { ...base, machine: m };
}

let state: ListenState;
let sent: { url: string; body: unknown }[];
// What the next fetch or remove does to the state.
let onFetch: (m: ListenMachine, model: string) => ListenMachine;
beforeEach(() => {
  localStorage.clear();
  sent = [];
  state = ear(machine());
  onFetch = (m, model) => ({ ...m, state: "fetching", fetch: { model, got: 0, bytes: MODELS.find((x) => x.id === model)!.bytes } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.startsWith("/api/listen/")) sent.push({ url, body });
    const ok = () => new Response(JSON.stringify({ ok: true, listen: state }));
    if (url === "/api/listen/state") return new Response(JSON.stringify(state));
    if (url === "/api/listen/set") {
      const m = state.machine!;
      if (body.provider === "machine") state = ear(m, true);
      else if (body.provider) state = { ...three(body.provider), machine: m };
      if (body.model) state = ear({ ...m, model: body.model, ...(MODELS.find((x) => x.id === body.model) && { reason: `Download ${MODELS.find((x) => x.id === body.model)!.name} in Settings → Voice to dictate on this machine.` }) }, state.engine === "machine");
      return ok();
    }
    if (url === "/api/listen/fetch") { state = ear(onFetch(state.machine!, body.model), state.engine === "machine"); return ok(); }
    if (url === "/api/listen/remove") {
      const m = state.machine!;
      state = ear({ ...m, state: "missing", ready: false, reason: "Download Moonshine base in Settings → Voice to dictate on this machine.", fetch: undefined, models: m.models.map((x) => (x.id === body.model ? { ...x, fetched: false } : x)) }, state.engine === "machine");
      return ok();
    }
    return new Response(JSON.stringify({ voices: [], limited: false }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear(); });

const who = () => screen.findByRole("radiogroup", { name: "Who hears you" });
const card = (group: string, name: string) => within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name: new RegExp(`^${name}`) }) as HTMLInputElement;

test("the machine is offered beside the providers, and nothing about models shows until it's chosen", async () => {
  render(<DictationSettings />);
  const group = await who();
  expect(within(group).getAllByRole("radio")).toHaveLength(4);
  expect(card("Who hears you", "On this machine").closest("label")!.textContent).toBe("On this machineA speech model that runs here, with no key. English only for now.");
  expect(card("Who hears you", "Gemini").checked).toBe(true);
  expect(screen.queryByRole("radiogroup", { name: "On-machine model" })).toBeNull();
});

test("where sherpa-onnx isn't installed, the machine is greyed with why", async () => {
  state = ear(machine({ state: "unavailable", reason: "The on-machine speech engine (sherpa-onnx) isn't installed here." }));
  render(<DictationSettings />);
  await who();
  const m = card("Who hears you", "On this machine");
  expect(m.disabled).toBe(true);
  expect(m.closest("label")!.textContent).toContain("isn't installed here");
});

test("a camp from before there was a machine doesn't offer it", async () => {
  state = ear(undefined);
  render(<DictationSettings />);
  expect(within(await who()).getAllByRole("radio")).toHaveLength(3);
});

test("chosen, it shows the models with their sizes, that nothing leaves the machine, and fetches nothing by itself", async () => {
  render(<DictationSettings />);
  await who();
  fireEvent.click(card("Who hears you", "On this machine"));
  const models = await screen.findByRole("radiogroup", { name: "On-machine model" });
  expect(sent.map((s) => [s.url, s.body])).toContainEqual(["/api/listen/set", { provider: "machine" }]);
  expect(within(models).getAllByRole("radio").map((r) => r.closest("label")!.querySelector("b")!.textContent)).toEqual(["Moonshine base, 287 MB", "Moonshine tiny, 124 MB", "Parakeet, 661 MB"]);
  expect(card("On-machine model", "Moonshine base").checked).toBe(true);
  expect(screen.getByText(WHERE)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Download Moonshine base (287 MB)" })).toBeTruthy();
  expect(sent.some((s) => s.url === "/api/listen/fetch")).toBe(false);
  // Another model chosen: its own download, still nothing fetched.
  fireEvent.click(card("On-machine model", "Parakeet"));
  expect(await screen.findByRole("button", { name: "Download Parakeet (661 MB)" })).toBeTruthy();
  expect(sent.at(-1)).toEqual({ url: "/api/listen/set", body: { model: "parakeet" } });
  expect(sent.some((s) => s.url === "/api/listen/fetch")).toBe(false);
});

test("the download shows how far it's got, and the model is ready once it's in", async () => {
  state = ear(machine(), true);
  render(<DictationSettings />);
  fireEvent.click(await screen.findByRole("button", { name: "Download Moonshine base (287 MB)" }));
  const bar = await screen.findByRole("progressbar");
  expect(sent.at(-1)).toEqual({ url: "/api/listen/fetch", body: { model: "moonshine-base" } });
  expect(bar.getAttribute("aria-valuenow")).toBe("0");
  // Halfway: the page asks again, and the bar follows.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  state = ear({ ...state.machine!, fetch: { model: "moonshine-base", got: 143_000_000, bytes: 286_929_760 } }, true);
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  await waitFor(() => expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("143000000"));
  expect(screen.getByText("143 MB of 287 MB")).toBeTruthy();
  // In: no bar, the model is here, and it can be removed.
  state = ear({ ...state.machine!, ready: true, reason: undefined, state: "idle", fetch: undefined, models: MODELS.map((m) => ({ ...m, fetched: m.id === "moonshine-base" })) }, true);
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  expect(screen.getByText(/Moonshine base is on this machine\./)).toBeTruthy();
  expect(card("On-machine model", "Moonshine base").closest("label")!.textContent).toContain("On this machine.");
  const asked = sent.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(sent.length).toBe(asked); // (no more asking once it's in)
});

test("a download that stopped says why, and offers to try again", async () => {
  state = ear(machine({ fetch: { model: "moonshine-base", got: 50_000_000, bytes: 286_929_760, failed: "encode.int8.onnx isn't the file that was expected, so it wasn't kept" } }), true);
  render(<DictationSettings />);
  expect((await screen.findByRole("button", { name: "Try the download again (287 MB)" }))).toBeTruthy();
  expect(screen.getByText(/The download stopped: encode\.int8\.onnx isn't the file that was expected/)).toBeTruthy();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

test("a model on the machine can be removed, as can another that's here, and one coming in can be stopped", async () => {
  state = ear(machine({ ready: true, reason: undefined, state: "ready", models: MODELS.map((m) => ({ ...m, fetched: m.id !== "moonshine-tiny" })) }), true);
  render(<DictationSettings />);
  expect(await screen.findByText(/Moonshine base is on this machine, and listening for you\./)).toBeTruthy();
  expect(screen.getByText(/Also on this machine:/).textContent).toContain("Parakeet (661 MB)");
  fireEvent.click(screen.getByRole("button", { name: "remove" }));
  await waitFor(() => expect(sent.at(-1)).toEqual({ url: "/api/listen/remove", body: { model: "parakeet" } }));
  fireEvent.click(screen.getByRole("button", { name: "Remove Moonshine base" }));
  await waitFor(() => expect(sent.at(-1)).toEqual({ url: "/api/listen/remove", body: { model: "moonshine-base" } }));
  expect(await screen.findByRole("button", { name: "Download Moonshine base (287 MB)" })).toBeTruthy();
  // Coming in: stopped and removed.
  fireEvent.click(screen.getByRole("button", { name: "Download Moonshine base (287 MB)" }));
  fireEvent.click(await screen.findByRole("button", { name: "Stop and remove" }));
  await waitFor(() => expect(sent.at(-1)).toEqual({ url: "/api/listen/remove", body: { model: "moonshine-base" } }));
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
});

test("a model that won't start says why; going back to a provider is one click", async () => {
  state = ear(machine({ state: "failed", reason: "Moonshine base wouldn't start on this machine: it didn't load.", models: MODELS.map((m) => ({ ...m, fetched: m.id === "moonshine-base" })) }), true);
  render(<DictationSettings />);
  expect(await screen.findByText("Moonshine base wouldn't start on this machine: it didn't load.")).toBeTruthy();
  fireEvent.click(card("Who hears you", "Gemini"));
  await waitFor(() => expect(card("Who hears you", "Gemini").checked).toBe(true));
  expect(sent.at(-1)).toEqual({ url: "/api/listen/set", body: { provider: "gemini" } });
  expect(screen.queryByRole("radiogroup", { name: "On-machine model" })).toBeNull();
});
