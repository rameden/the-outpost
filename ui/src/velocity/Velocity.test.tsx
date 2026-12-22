// The Velocity view in the page: hidden with no listener while Velocity is off; on, its button in the
// top bar (or a full-screen view's top strip) and the bar hanging from it, opened and folded; the
// typed path; the talk key held; Esc and a click cutting in; the read-back's Send, Change and Cancel
// by click, and the bar kept open while it waits.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PACKS } from "../../../src/shared/packs.ts";
import { PACK_MARKS } from "../config/marks.tsx";
import { wearPack } from "../stores/themes.store.ts";
import type { CampState, VelocityReply } from "../types/camp.ts";

const mic = vi.hoisted(() => ({ now: { state: "idle" } as { state: string; velocity?: boolean; by?: string }, into: null as null | ((s: string) => void), watchers: new Set<() => void>(), kept: undefined as undefined | { line: string; seconds: number } }));
vi.mock("../services/dictation.service.ts", () => {
  const set = (d: typeof mic.now) => { mic.now = d; for (const f of mic.watchers) f(); };
  return {
    dictation: () => mic.now,
    onDictation: (f: () => void) => { mic.watchers.add(f); return () => { mic.watchers.delete(f); }; },
    start: vi.fn(async (by: string, into: (s: string) => void) => { mic.into = into; set({ state: "listening", by, velocity: true }); }),
    stop: vi.fn(async () => set({ ...mic.now, state: "sending" })),
    cancel: vi.fn(() => set({ state: "idle", velocity: true })),
    agree: vi.fn(),
    keptClip: (velocity?: boolean) => (velocity ? mic.kept : undefined),
    discard: vi.fn((velocity?: boolean) => { if (velocity) mic.kept = undefined; }),
    tryAgain: vi.fn(async (velocity?: boolean) => { if (velocity) set({ state: "sending", by: "button", velocity: true }); }),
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
import { VelocitySpot } from "./spot.tsx";
import type { Hands } from "./turn.ts";

const S = (on: boolean) => ({
  here: true, pack: "guild", packs: PACKS, characters: [], paused: null,
  velocity: { on, crew: { id: "outrider", name: "Outrider", emoji: "" }, talkKey: { code: "Space", ctrl: true, alt: true }, readBack: true },
}) as unknown as CampState;
let hands: Hands & { command: ReturnType<typeof vi.fn> };
const reply = (r: Partial<VelocityReply>): VelocityReply => ({ ok: true, id: "x", status: "done", line: "", actions: [], ...r });
const TALK = { code: "Space", key: " ", ctrlKey: true, altKey: true };
const field = () => screen.getByRole("textbox", { name: "Type what you want the Outrider to do" });
const button = () => screen.getByRole("button", { name: "Velocity" });
const bar = () => document.querySelector(".velocity-host .pc-vbar");
// A typed ask: the bar opened with its button first, if it isn't open already.
const ask = (text: string) => {
  if (!bar()) fireEvent.click(button());
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.keyDown(field(), { key: "Enter" });
};
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

// The page, as far as Velocity sees it: the top bar with its spot, and a full-screen view over it
// with one of its own when `view` is on.
const viewKeys = vi.fn();
function Page({ s, view }: { s: CampState; view?: boolean }) {
  return <>
    <header className="pc-top"><b>Outpost</b><VelocitySpot /><button type="button">Idle</button></header>
    {view && <div className="whole-page" onKeyDown={(ev) => viewKeys(ev.key)}><header className="trail-top"><VelocitySpot compact /><button type="button">Leave</button></header></div>}
    <Velocity S={s} hands={hands} />
  </>;
}
const show = (s: CampState, view?: boolean) => render(<Page s={s} view={view} />);
// Where the button is drawn, as the bar measures it.
const placeButton = (r: Partial<DOMRect>) => vi.spyOn(button(), "getBoundingClientRect").mockReturnValue({ top: 9, left: 0, bottom: 39, right: 0, width: 120, height: 30, x: 0, y: 9, toJSON: () => ({}), ...r } as DOMRect);

beforeEach(() => {
  hands = { command: vi.fn(), go: vi.fn(), panes: () => ({}), paused: () => false, page: () => ({ view: { name: "home" }, panes: {}, sections: [] }), ctx: () => ({ crew: [], sections: [] }) } as typeof hands;
  server.ask.mockReset(); server.confirm.mockReset(); server.cancel.mockReset().mockResolvedValue({ ok: true });
  mic.now = { state: "idle" };
});
afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.clearAllMocks(); });

test("off: no button, no bar, and the talk key is no one's", () => {
  show(S(false));
  expect(screen.queryByRole("button", { name: "Velocity" })).toBeNull();
  expect(document.querySelector(".velocity-button, .pc-vbar")).toBeNull();
  const ev = new KeyboardEvent("keydown", { ...TALK, bubbles: true, cancelable: true });
  document.body.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(false);
  expect(start).not.toHaveBeenCalled();
});

test("on: the button is in the top bar, before the status, with the key on it; the bar waits folded", () => {
  const { rerender } = show(S(true));
  const b = button();
  expect(b.closest(".pc-top")).toBeTruthy();
  expect(b.nextElementSibling?.textContent).toBe("Idle");
  expect(b.getAttribute("data-velocity")).toBe("velocity");
  expect(b.getAttribute("title")).toBe("Talk to the Outrider (or hold Ctrl+Alt+Space)");
  expect(b.querySelector(".pc-kbd")?.textContent).toBe("Ctrl+Alt+Space");
  expect(b.querySelector("svg.velocity-mark .logo-dot")).toBeTruthy();
  expect(b.getAttribute("aria-pressed")).toBe("false");
  expect(bar()).toBeNull();
  rerender(<Page s={S(false)} />);
  expect(screen.queryByRole("button", { name: "Velocity" })).toBeNull();
});

test("the button opens the bar with its field ready to type in; again, or Esc, folds it", () => {
  show(S(true));
  fireEvent.click(button());
  expect(bar()?.getAttribute("data-state")).toBe("idle");
  expect(button().getAttribute("aria-expanded")).toBe("true");
  expect(document.activeElement).toBe(field());
  expect(button().getAttribute("aria-pressed")).toBe("false"); // open, but no turn on
  fireEvent.click(button());
  expect(bar()).toBeNull();

  fireEvent.click(button());
  const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => { field().dispatchEvent(esc); });
  expect(esc.defaultPrevented).toBe(true);
  expect(bar()).toBeNull();
  expect(document.activeElement).toBe(button()); // the keyboard goes back to what opened it
});

test("opened to type, a click elsewhere folds it", () => {
  show(S(true));
  fireEvent.click(button());
  act(() => { screen.getByRole("button", { name: "Idle" }).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(bar()).toBeNull();
});

test("the bar hangs from the button, its right edge under the button's, in the top bar and over a full-screen view", async () => {
  const { rerender } = show(S(true));
  placeButton({ right: 900, bottom: 39 });
  fireEvent.click(button());
  const host = document.querySelector<HTMLElement>(".velocity-host")!;
  expect(host.parentElement).toBe(document.body);
  expect([host.style.top, host.style.left, host.style.width]).toEqual(["51px", "340px", "560px"]);

  // A view over the page: the button moves into its top strip, and the bar hangs from it there.
  rerender(<Page s={S(true)} view />);
  expect(button().closest(".trail-top")).toBeTruthy();
  expect(document.querySelectorAll(".velocity-button")).toHaveLength(1);
  placeButton({ right: 1000, bottom: 60 });
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); }); // the next frame or two
  expect(bar()).toBeTruthy(); // still open, now hanging from the view's strip
  const hung = document.querySelector<HTMLElement>(".velocity-host")!;
  expect([hung.style.top, hung.style.left]).toEqual(["72px", "440px"]);

  // The view goes: back to the top bar.
  rerender(<Page s={S(true)} />);
  expect(button().closest(".pc-top")).toBeTruthy();
});

test("over a view, the button is one of the view's own controls: a key on it reaches the view, unless the bar is open", () => {
  viewKeys.mockReset();
  show(S(true), true);
  expect(button().closest("[data-compact]")).toBeTruthy(); // the view's strip: the mark and the key
  fireEvent.keyDown(button(), { key: "Escape" });
  expect(viewKeys).toHaveBeenCalledWith("Escape"); // Esc on it leaves the view, as on its other buttons
  viewKeys.mockReset();
  fireEvent.click(button());
  act(() => { button().focus(); });
  fireEvent.keyDown(button(), { key: "Escape" });
  expect(bar()).toBeNull(); // the bar was open: Esc folds it, and the view stays
  expect(viewKeys).not.toHaveBeenCalled();
});

test("a narrow window: the bar is the window's width less 16px", () => {
  const was = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { value: 375, configurable: true });
  try {
    show(S(true));
    placeButton({ right: 300, bottom: 39 });
    fireEvent.click(button());
    const host = document.querySelector<HTMLElement>(".velocity-host")!;
    expect([host.style.left, host.style.width]).toEqual(["8px", "359px"]);
  } finally {
    Object.defineProperty(window, "innerWidth", { value: was, configurable: true });
  }
});

test("the bar's ring is the Outrider's picture, drawn as every crew member's is", () => {
  show(S(true));
  fireEvent.click(button());
  const ring = bar()!.querySelector(".pc-avatar")!;
  expect(ring.getAttribute("data-crew")).toBe("outrider");
  expect(ring.getAttribute("aria-label")).toBe("Outrider");
});

test("the ring is the pack's own Outrider: each pack the camp comes with draws theirs, and a pack of your own shows their emoji", () => {
  const drawn = (m: ReactNode) => renderToStaticMarkup(<svg>{m}</svg>).replace(/^<svg>|<\/svg>$/g, "");
  for (const id of ["guild", "starship", "pirate"]) {
    const p = PACKS.find((k) => k.id === id)!;
    wearPack(id, PACKS);
    const s = S(true);
    s.velocity!.crew = { id: "outrider", name: p.outrider.name, called: `the ${p.outrider.name}`, emoji: p.outrider.emoji };
    const { unmount } = show(s);
    fireEvent.click(button());
    const ring = bar()!.querySelector(".pc-avatar")!;
    expect(ring.querySelector(".pc-avatar__mark")?.innerHTML, id).toBe(drawn(PACK_MARKS[id]!.outrider));
    expect(ring.querySelector(".pc-avatar__emoji"), id).toBeNull();
    unmount();
  }
  wearPack("mine", [{ id: "mine" }]);
  const mine = S(true);
  mine.velocity!.crew = { id: "outrider", name: "Outrider", called: "the Outrider", emoji: "🦄" };
  show(mine);
  fireEvent.click(button());
  const ring = bar()!.querySelector(".pc-avatar")!;
  expect(ring.querySelector(".pc-avatar__mark")).toBeNull(); // (not the Guild's horse)
  expect(ring.querySelector(".pc-avatar__emoji")!.textContent).toBe("🦄");
  wearPack(undefined);
});

test("the bar says the seventh's name the way the server's lines do: \"Turbo\", not \"the Turbo\"", () => {
  const turbo = S(true);
  turbo.velocity = { ...turbo.velocity!, crew: { id: "outrider", name: "Turbo", called: "Turbo", emoji: "" } };
  show(turbo);
  fireEvent.click(button());
  expect(screen.getByPlaceholderText("Ask Turbo…")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Talk to Turbo" })).toBeTruthy();
});

test("the typed path runs a known command the same way speech does", () => {
  show(S(true));
  ask("Open the star map");
  expect(hands.command).toHaveBeenCalledWith("constellation", "");
  expect(server.ask).not.toHaveBeenCalled();
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("done");
  expect(screen.getByText("Opened the constellation.")).toBeTruthy();
});

test("the talk key held anywhere listens; letting go shows working at once", () => {
  show(S(true));
  act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { ...TALK, bubbles: true, cancelable: true })); });
  expect(start).toHaveBeenCalledWith("key", expect.any(Function), null, { velocity: true });
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("listening");
  expect(button().getAttribute("aria-pressed")).toBe("true"); // a turn is on: the 2px accent edge
  act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ControlLeft", key: "Control", bubbles: true })); });
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("working");
  expect(button().getAttribute("aria-pressed")).toBe("true");
});

test("a line back stays a few seconds, then the bar folds back into the button", () => {
  vi.useFakeTimers();
  try {
    show(S(true));
    ask("Open the star map");
    expect(bar()?.getAttribute("data-state")).toBe("done");
    expect(button().getAttribute("aria-pressed")).toBe("true");
    act(() => { vi.advanceTimersByTime(7000); });
    expect(bar()).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1500); });
    expect(bar()).toBeNull();
    expect(button().getAttribute("aria-pressed")).toBe("false");
    expect(document.activeElement).toBe(button());
  } finally { vi.useRealTimers(); }
});

test("a clip whose request failed: the bar says why and offers it again or to discard it, and doesn't fold by itself", async () => {
  vi.useFakeTimers();
  try {
    const { tryAgain, discard } = await import("../services/dictation.service.ts");
    const fail = async () => {
      act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { ...TALK, bubbles: true, cancelable: true })); });
      act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { code: "ControlLeft", key: "Control", bubbles: true })); });
      mic.kept = { line: "Gemini didn't answer. Try again.", seconds: 2 };
      await act(async () => { mic.now = { state: "idle", velocity: true }; for (const f of mic.watchers) f(); await Promise.resolve(); });
    };
    show(S(true));
    await fail();
    expect(bar()?.getAttribute("data-state")).toBe("error");
    expect(bar()?.textContent).toContain("Gemini didn't answer. Try again.");
    // It waits for you: no folding after the few seconds a line gets.
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(bar()).toBeTruthy();
    expect(mic.kept).toBeTruthy();
    // Try again: the clip goes again, and the bar is working.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(tryAgain).toHaveBeenCalledWith(true);
    expect(bar()?.getAttribute("data-state")).toBe("working");
    // It fails again, and this time it's discarded: the clip is let go and the bar folds.
    await act(async () => { mic.now = { state: "idle", velocity: true }; for (const f of mic.watchers) f(); await Promise.resolve(); });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(discard).toHaveBeenCalledWith(true);
    expect(mic.kept).toBeUndefined();
    expect(bar()).toBeNull();
  } finally { vi.useRealTimers(); mic.kept = undefined; }
});

test("Esc folds a line back at once", () => {
  show(S(true));
  ask("Open the star map");
  act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(bar()).toBeNull();
});

test("Esc cancels a turn in flight; a click of your own drops one", async () => {
  server.ask.mockReturnValue(new Promise(() => {}));
  show(S(true));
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
  expect(bar()).toBeNull(); // dropped: the bar folds away
});

test("a press on the button while a turn is in flight stops it, as Esc does, and isn't a click of your own", () => {
  server.ask.mockReturnValue(new Promise(() => {}));
  show(S(true));
  ask("What is waiting on me?");
  act(() => { button().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(server.cancel).not.toHaveBeenCalled();
  fireEvent.click(button());
  expect(server.cancel).toHaveBeenCalledWith(server.ask.mock.calls[0][1]);
});

test("a click inside the bar doesn't cut in", () => {
  server.ask.mockReturnValue(new Promise(() => {}));
  show(S(true));
  ask("What is waiting on me?");
  act(() => { document.querySelector(".pc-vbar")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(server.cancel).not.toHaveBeenCalled();
});

const RB = { id: "rb1", kind: "send" as const, title: "Send this to the Quartermaster", words: "review the open pull request", canChange: true, to: { id: "quartermaster", name: "the Quartermaster" } };
async function readBack(rb: typeof RB | Record<string, unknown> = RB) {
  server.ask.mockResolvedValueOnce(reply({ id: "rb1", status: "confirm", line: "Send it?", readBack: rb as typeof RB }));
  show(S(true));
  ask("Ask the crew to review the open pull request");
  await flush();
  expect(document.querySelector(".pc-vbar")?.getAttribute("data-state")).toBe("confirm");
  expect(screen.getByText(`${rb.title}:`)).toBeTruthy();
  expect(document.querySelector(".pc-readback__words")?.textContent).toBe(rb.words);
}

test("a read-back keeps the bar open until it's answered: no folding, and a click elsewhere leaves it", async () => {
  await readBack();
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(bar()?.getAttribute("data-state")).toBe("confirm");
  expect(button().getAttribute("aria-pressed")).toBe("true");
  // Esc answers it (no), and only then does the bar have a line back to fold away.
  act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(server.cancel).toHaveBeenCalled();
  expect(screen.getByText("Not sent.")).toBeTruthy();
});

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
  show(S(true));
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
