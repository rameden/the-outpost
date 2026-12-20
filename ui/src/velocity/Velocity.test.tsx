// The Velocity view in the page: hidden with no listener while Velocity is off; on, the bar in the
// Dock's place or floating over a full-screen view; the typed path; the talk key held; Esc and a
// click cutting in; the read-back's Send, Change and Cancel by click.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PACKS } from "../../../src/shared/packs.ts";
import type { CampState, VelocityReply } from "../types/camp.ts";

const mic = vi.hoisted(() => ({ now: { state: "idle" } as { state: string; velocity?: boolean; by?: string }, into: null as null | ((s: string) => void), watchers: new Set<() => void>() }));
vi.mock("../services/dictation.service.ts", () => {
  const set = (d: typeof mic.now) => { mic.now = d; for (const f of mic.watchers) f(); };
  return {
    dictation: () => mic.now,
    onDictation: (f: () => void) => { mic.watchers.add(f); return () => { mic.watchers.delete(f); }; },
    start: vi.fn(async (by: string, into: (s: string) => void) => { mic.into = into; set({ state: "listening", by, velocity: true }); }),
    stop: vi.fn(async () => set({ ...mic.now, state: "sending" })),
    cancel: vi.fn(() => set({ state: "idle", velocity: true })),
    agree: vi.fn(),
    support: () => null,
    level: () => 0, onLevel: () => () => {},
    heard: () => "", onHeard: () => () => {},
  };
});
const server = vi.hoisted(() => ({ ask: vi.fn(), confirm: vi.fn(), cancel: vi.fn() }));
vi.mock("../services/velocity.service.ts", () => ({
  askVelocity: (...a: unknown[]) => server.ask(...a),
  confirmVelocity: (...a: unknown[]) => server.confirm(...a),
  cancelVelocity: (...a: unknown[]) => server.cancel(...a),
}));

import { start } from "../services/dictation.service.ts";
import { Velocity } from "./Velocity.tsx";
import type { Hands } from "./turn.ts";

const S = (on: boolean) => ({
  here: true, pack: "guild", packs: PACKS, characters: [], paused: null,
  velocity: { on, crew: { id: "outrider", name: "Outrider", emoji: "" }, talkKey: { code: "Space", ctrl: true, alt: true }, readBack: true },
}) as unknown as CampState;
let hands: Hands & { command: ReturnType<typeof vi.fn> };
const reply = (r: Partial<VelocityReply>): VelocityReply => ({ ok: true, id: "x", status: "done", line: "", actions: [], ...r });
const TALK = { code: "Space", key: " ", ctrlKey: true, altKey: true };
const field = () => screen.getByRole("textbox", { name: "Type what you want the Outrider to do" });
const ask = (text: string) => { fireEvent.change(field(), { target: { value: text } }); fireEvent.keyDown(field(), { key: "Enter" }); };
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

let slot: HTMLDivElement;
beforeEach(() => {
  slot = document.createElement("div");
  document.body.appendChild(slot);
  hands = { command: vi.fn(), go: vi.fn(), panes: () => ({}), paused: () => false, page: () => ({ view: { name: "home" }, panes: {}, sections: [] }), ctx: () => ({ crew: [], sections: [] }) } as typeof hands;
  server.ask.mockReset(); server.confirm.mockReset(); server.cancel.mockReset().mockResolvedValue({ ok: true });
  mic.now = { state: "idle" };
});
afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.clearAllMocks(); });

test("off: no bar, and the talk key is no one's", () => {
  render(<Velocity S={S(false)} hands={hands} slot={slot} over={false} />);
  expect(document.querySelector(".pc-vbar")).toBeNull();
  const ev = new KeyboardEvent("keydown", { ...TALK, bubbles: true, cancelable: true });
  document.body.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(false);
  expect(start).not.toHaveBeenCalled();
});

test("on: the bar sits in the Dock's place, or floats over a full-screen view", () => {
  const { rerender } = render(<Velocity S={S(true)} hands={hands} slot={slot} over={false} />);
  expect(slot.querySelector(".velocity-docked .pc-vbar")).toBeTruthy();
  rerender(<Velocity S={S(true)} hands={hands} slot={slot} over />);
  expect(slot.querySelector(".pc-vbar")).toBeNull();
  expect(document.body.querySelector(":scope > .velocity-float .pc-vbar")).toBeTruthy();
});

test("the bar says the seventh's name the way the server's lines do: \"Turbo\", not \"the Turbo\"", () => {
  const turbo = S(true);
  turbo.velocity = { ...turbo.velocity!, crew: { id: "outrider", name: "Turbo", called: "Turbo", emoji: "" } };
  render(<Velocity S={turbo} hands={hands} slot={slot} over={false} />);
  expect(screen.getByPlaceholderText("Ask Turbo…")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Talk to Turbo" })).toBeTruthy();
});

test("the typed path runs a known command the same way speech does", () => {
  render(<Velocity S={S(true)} hands={hands} slot={slot} over={false} />);
  ask("Open the star map");
  expect(hands.command).toHaveBeenCalledWith("constellation", "");
  expect(server.ask).not.toHaveBeenCalled();
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("done");
  expect(screen.getByText("Opened the constellation.")).toBeTruthy();
});

test("the talk key held anywhere listens; letting go shows working at once", () => {
  render(<Velocity S={S(true)} hands={hands} slot={slot} over={false} />);
  act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { ...TALK, bubbles: true, cancelable: true })); });
  expect(start).toHaveBeenCalledWith("key", expect.any(Function), null, { velocity: true });
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("listening");
  act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ControlLeft", key: "Control", bubbles: true })); });
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("working");
});

test("Esc cancels a turn in flight; a click of your own drops one", async () => {
  server.ask.mockReturnValue(new Promise(() => {}));
  render(<Velocity S={S(true)} hands={hands} slot={slot} over={false} />);
  ask("What is waiting on me?");
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("working");
  const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => { document.body.dispatchEvent(esc); });
  expect(esc.defaultPrevented).toBe(true);
  expect(server.cancel).toHaveBeenCalledWith(server.ask.mock.calls[0][1]);

  ask("Tell them to skip the tests for now");
  const elsewhere = document.createElement("button");
  document.body.appendChild(elsewhere);
  act(() => { elsewhere.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(server.cancel).toHaveBeenLastCalledWith(server.ask.mock.calls[1][1]);
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("idle");
});

test("a click inside the bar doesn't cut in", () => {
  server.ask.mockReturnValue(new Promise(() => {}));
  render(<Velocity S={S(true)} hands={hands} slot={slot} over={false} />);
  ask("What is waiting on me?");
  act(() => { document.querySelector(".pc-vbar")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(server.cancel).not.toHaveBeenCalled();
});

const RB = { id: "rb1", kind: "send" as const, title: "Send this to the Quartermaster", words: "review the open pull request", canChange: true, to: { id: "quartermaster", name: "the Quartermaster" } };
async function readBack(rb: typeof RB | Record<string, unknown> = RB) {
  server.ask.mockResolvedValueOnce(reply({ id: "rb1", status: "confirm", line: "Send it?", readBack: rb as typeof RB }));
  render(<Velocity S={S(true)} hands={hands} slot={slot} over={false} />);
  ask("Ask the crew to review the open pull request");
  await flush();
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("confirm");
  expect(screen.getByText(`${rb.title}:`)).toBeTruthy();
  expect(document.querySelector(".pc-readback__words")?.textContent).toBe(rb.words);
}

test("the read-back: Send by click", async () => {
  await readBack();
  server.confirm.mockResolvedValue(reply({ status: "done", line: "Sent to the Quartermaster.", did: { what: "sent" } }));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await flush();
  expect(server.confirm).toHaveBeenCalledWith("rb1", "yes");
  expect(screen.getByText("Sent to the Quartermaster.")).toBeTruthy();
});

test("a typed ask's read-back has the keyboard on Send, so Enter is the yes, and the field has it back after", async () => {
  await readBack();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Send" }));
  server.confirm.mockResolvedValue(reply({ status: "done", line: "Sent to the Quartermaster.", did: { what: "sent" } }));
  fireEvent.click(document.activeElement!); // Enter on a focused button is its click
  await flush();
  expect(server.confirm).toHaveBeenCalledWith("rb1", "yes");
  expect(document.activeElement).toBe(field());
});

test("the read-back leaves a keyboard you've taken elsewhere where it is", async () => {
  server.ask.mockReturnValueOnce(new Promise((ok) => setTimeout(() => ok(reply({ id: "rb1", status: "confirm", line: "Send it?", readBack: RB })), 5)));
  render(<Velocity S={S(true)} hands={hands} slot={slot} over={false} />);
  ask("Ask the crew to review the open pull request");
  const box = document.createElement("textarea");
  document.body.appendChild(box);
  box.focus();
  await flush();
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("confirm");
  expect(document.activeElement).toBe(box);
});

test("the read-back: Change, edit, Enter sends the new words", async () => {
  await readBack();
  server.confirm.mockResolvedValueOnce(reply({ id: "rb1", status: "confirm", line: "", readBack: { ...RB, words: "review it today" } }))
    .mockResolvedValueOnce(reply({ status: "done", line: "Sent.", did: { what: "sent" } }));
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  const box = document.querySelector(".pc-readback textarea") as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: "review it today" } });
  fireEvent.keyDown(box, { key: "Enter" });
  await flush();
  expect(server.confirm.mock.calls).toEqual([["rb1", "change", "review it today"], ["rb1", "yes"]]);
});

test("the read-back: Cancel by click, and Esc in its edit box only goes back to the words", async () => {
  await readBack();
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  const box = document.querySelector(".pc-readback textarea") as HTMLTextAreaElement;
  act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(server.cancel).not.toHaveBeenCalled();
  server.confirm.mockResolvedValue(reply({ status: "cancelled", line: "Not sent." }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await flush();
  expect(server.confirm).toHaveBeenCalledWith("rb1", "cancel");
  expect(screen.getByText("Not sent.")).toBeTruthy();
});

test("an approve's words can't be changed: no Change button, and it says yes or no", async () => {
  await readBack({ ...RB, kind: "answer", title: "Answer the plan", words: "Approve", canChange: false, answer: "approve", card: { id: "q1", kind: "plan", title: "Plan" } });
  expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
  expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  expect(document.querySelector(".pc-readback__say")?.textContent).toBe("Or say yes or no.");
});
