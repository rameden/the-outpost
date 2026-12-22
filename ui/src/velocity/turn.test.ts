// One ask of Velocity's, from the key coming down to the ring: a known command running with no
// request (all of the 30 phrases that are known ones), a pane left as it is, the Outrider's reply
// carried out and rung, the read-back confirmed, changed and cancelled, Esc, a click and a new
// hold cutting in, and the typed path. Dictation and the server are stand-ins.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { VELOCITY_GUILD_CREW, VELOCITY_PHRASES, VELOCITY_SECTIONS } from "../../../src/shared/velocity.fixtures.ts";
import type { VelocityReply } from "../types/camp.ts";

// ---------- Stand-ins ----------

const mic = vi.hoisted(() => {
  type D = { state: "idle" | "asking" | "listening" | "sending"; by?: string; velocity?: boolean; trouble?: { what: string; line: string }; tell?: string; where?: string };
  const m = {
    now: { state: "idle" } as D,
    into: null as null | ((s: string) => void),
    watchers: new Set<() => void>(),
    set(d: D) { m.now = d; for (const f of m.watchers) f(); },
    // A clip of Velocity's that dictation has kept (its request failed), and what was done with it.
    kept: undefined as undefined | { line: string; seconds: number },
    tried: 0,
  };
  return m;
});
vi.mock("../services/dictation.service.ts", () => ({
  dictation: () => mic.now,
  onDictation: (f: () => void) => { mic.watchers.add(f); return () => { mic.watchers.delete(f); }; },
  start: vi.fn(async (by: string, into: (s: string) => void, _f: unknown, o: { velocity?: boolean }) => { mic.into = into; mic.set({ state: "listening", by, velocity: o?.velocity }); }),
  stop: vi.fn(async () => { mic.set({ ...mic.now, state: "sending" }); }),
  cancel: vi.fn(() => { mic.into = null; mic.set({ state: "idle", velocity: true }); }),
  agree: vi.fn(async (into: (s: string) => void) => { mic.into = into; mic.set({ state: "listening", by: "button", velocity: true }); }),
  keptClip: (velocity?: boolean) => (velocity ? mic.kept : undefined),
  discard: vi.fn((velocity?: boolean) => { if (velocity) mic.kept = undefined; }),
  tryAgain: vi.fn(async (velocity?: boolean) => { if (velocity && mic.kept) { mic.tried++; mic.set({ state: "sending", by: "button", velocity: true }); } }),
}));
const server = vi.hoisted(() => ({ ask: vi.fn(), confirm: vi.fn(), cancel: vi.fn() }));
vi.mock("../services/velocity.service.ts", () => ({
  askVelocity: (...a: unknown[]) => server.ask(...a),
  confirmVelocity: (...a: unknown[]) => server.confirm(...a),
  cancelVelocity: (...a: unknown[]) => server.cancel(...a),
}));
const rung = vi.hoisted(() => [] as Element[]);
vi.mock("../parts/parts.tsx", () => ({ ringControl: (el: Element) => { rung.push(el); return () => {}; } }));

import { answer, cutIn, discardHeard, escape, hold, lendHands, letGo, reset, settle, tryHeardAgain, turnNow, typed, watchHearing, type Hands } from "./turn.ts";
import { discard as discardKept, start as startListen } from "../services/dictation.service.ts";
import { forgetTimings, timings } from "./timings.ts";
import type { Panes } from "./actions.ts";

// ---------- The page ----------

let panes: Panes;
let paused: boolean;
let hands: Hands & { command: ReturnType<typeof vi.fn>; go: ReturnType<typeof vi.fn> };
const ctx = { crew: VELOCITY_GUILD_CREW, sections: VELOCITY_SECTIONS };
const PAGE = { view: { name: "conversation", conversation: "c1" }, panes: {}, sections: [...VELOCITY_SECTIONS] };

// A control on the page with a size, so the ring can find it.
function control(attrs: Record<string, string>, tag = "button") {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.getBoundingClientRect = () => ({ x: 10, y: 10, left: 10, top: 10, right: 60, bottom: 30, width: 50, height: 20, toJSON: () => ({}) });
  document.body.appendChild(el);
  return el;
}
const reply = (r: Partial<VelocityReply>): VelocityReply => ({ ok: true, id: "x", status: "done", line: "", actions: [], ...r });
// A promise to answer when the test says.
function later<T>() { let ok!: (v: T) => void; const p = new Promise<T>((r) => { ok = r; }); return { p, ok }; }
const frames = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 20)); };

beforeEach(() => {
  panes = { files: true, terminal: false, history: true, notes: false, browser: false, focus: true };
  paused = false;
  hands = { command: vi.fn(), go: vi.fn(), panes: () => panes, paused: () => paused, ctx: () => ctx, page: () => PAGE } as typeof hands;
  lendHands(hands);
  watchHearing(true);
  server.ask.mockReset(); server.confirm.mockReset(); server.cancel.mockReset().mockResolvedValue({ ok: true, cancelled: true, dropped: false });
  rung.length = 0;
  mic.now = { state: "idle" };
  forgetTimings();
});
afterEach(() => { reset(); watchHearing(false); lendHands(null); document.body.innerHTML = ""; vi.clearAllMocks(); });

// ---------- Known commands ----------

test("every known phrase of the 30, typed, runs its command at once with no request", () => {
  for (const p of VELOCITY_PHRASES.filter((x) => x.how === "known")) {
    hands.command.mockClear();
    paused = p.expect?.command === "resume"; // carrying on needs something paused
    // A pane asked to show is shut first, and one asked to hide is open, so the command runs.
    if (p.expect?.want) panes = { ...panes, [p.expect.command]: p.expect.want === "hide" };
    typed(p.said);
    expect(hands.command, `#${p.n} ${p.said}`).toHaveBeenCalledWith(p.expect!.command, p.expect!.arg);
    expect(turnNow().phase).toBe("done");
  }
  expect(server.ask).not.toHaveBeenCalled();
});

test("the line names a crew member as the page does, and says which week", () => {
  typed("Show the Scout's memory");
  expect(turnNow().line).toBe("Opened Scout's memory.");
  typed("Show last week's review");
  expect(turnNow().line).toBe("Writing last week's review.");
});

test("a pane already the way it's asked for is left as it is", () => {
  panes.terminal = true;
  typed("Show the terminal");
  expect(hands.command).not.toHaveBeenCalled();
  expect(turnNow().line).toBe("The terminal is already showing.");
  panes.files = false;
  typed("Hide the files");
  expect(hands.command).not.toHaveBeenCalled();
  expect(turnNow().line).toBe("The files are already hidden.");
  panes.terminal = false;
  typed("Show the terminal");
  expect(hands.command).toHaveBeenCalledWith("terminal", "");
  expect(turnNow().line).toBe("Showing the terminal.");
});

test("a turn that changes nothing rings the bar on the next frame, with no second's wait", async () => {
  const bar = control({ class: "pc-vbar" }, "div");
  const host = document.createElement("div");
  host.className = "velocity-host";
  host.appendChild(bar);
  document.body.appendChild(host);
  panes.files = false;
  typed("Hide the files"); // no files pane on the page to ring, and none coming
  await frames(2);
  expect(rung).toEqual([bar]);
  expect(timings()[0]).toMatchObject({ kind: "known", rung: "bar" });
  expect(timings()[0].ms).toBeLessThan(500);
});

test("a control in a hidden zone (a Workspace row with the side panes closed) rings the bar at once, not after a second", async () => {
  const bar = control({ class: "pc-vbar" }, "div");
  const host = document.createElement("div");
  host.className = "velocity-host";
  host.appendChild(bar);
  document.body.appendChild(host);
  const tickets = document.createElement("button");
  tickets.setAttribute("data-velocity", "tickets"); // on the page, drawn with no size
  document.body.appendChild(tickets);
  typed("Open tickets");
  await frames(12);
  expect(rung).toEqual([bar]);
  expect(timings()[0]).toMatchObject({ kind: "known", rung: "bar" });
  expect(timings()[0].ms).toBeLessThan(600);
});

test("with the Workspace folded to its rail, a Workspace row's command rings the rail", async () => {
  const zone = document.createElement("div");
  zone.className = "zone collapsed";
  zone.setAttribute("data-part", "history");
  document.body.appendChild(zone);
  const rail = control({ class: "pc-rail" });
  zone.appendChild(rail);
  typed("Open tickets");
  await frames(2);
  expect(rung).toEqual([rail]);
  expect(timings()[0]).toMatchObject({ kind: "known", rung: '.zone[data-part="history"] > .pc-rail' });
  expect(timings()[0].ms).toBeLessThan(500);
});

test("the weekly review rings the bar at once, and its viewer when the review lands", async () => {
  const bar = control({ class: "pc-vbar" }, "div");
  const host = document.createElement("div");
  host.className = "velocity-host";
  host.appendChild(bar);
  document.body.appendChild(host);
  const open = control({ class: "pc-viewer" }, "div"); // a file already open isn't the review
  typed("Show last week's review");
  await frames(2);
  expect(hands.command).toHaveBeenCalledWith("week", "last");
  expect(rung).toEqual([bar]);
  expect(timings()[0]).toMatchObject({ kind: "known", rung: "bar" });
  expect(timings()[0].ms).toBeLessThan(500);
  await new Promise((r) => setTimeout(r, 250));
  expect(rung).toEqual([bar]);
  open.remove();
  const review = control({ class: "pc-viewer" }, "div");
  await new Promise((r) => setTimeout(r, 250));
  expect(rung).toEqual([bar, review]);
  expect(timings()).toHaveLength(1); // the viewer's ring isn't timed again
});

test("when the page says something back as the command runs, that's the line", async () => {
  const { say } = await import("../services/bus.service.ts");
  hands.command.mockImplementation((name: string) => { if (name === "next") say({ do: "tell", text: "Nothing is waiting on you." }); });
  typed("Next decision");
  expect(turnNow()).toMatchObject({ phase: "done", line: "Nothing is waiting on you." });
  // A call it made that fails a moment later turns the line into the trouble.
  hands.command.mockImplementation(() => {});
  typed("Pause everything");
  expect(turnNow().line).toBe("Paused everything.");
  say({ do: "tell", text: "Couldn't pause: the outpost didn't answer.", error: true });
  expect(turnNow()).toMatchObject({ phase: "error", line: "Couldn't pause: the outpost didn't answer." });
});

test("the ring goes round the control used, and the time from let-go to ring is kept", async () => {
  const zone = control({ class: "zone", "data-part": "terminal" }, "div");
  typed("show the terminal");
  await frames();
  expect(rung).toEqual([zone]);
  const [t] = timings();
  expect(t).toMatchObject({ kind: "known", said: "show the terminal", heard: false, rung: '.zone[data-part="terminal"]' });
  expect(t.ms).toBeGreaterThanOrEqual(0);
});

test("\"carry on\" with nothing paused goes to the Outrider; paused, it resumes", async () => {
  server.ask.mockResolvedValue(reply({ status: "said", line: "Nothing is paused." }));
  typed("Carry on");
  expect(hands.command).not.toHaveBeenCalled();
  expect(server.ask).toHaveBeenCalledTimes(1);
  await frames(1);
  expect(turnNow().line).toBe("Nothing is paused.");
  paused = true;
  typed("Carry on");
  expect(hands.command).toHaveBeenCalledWith("resume", "");
  expect(server.ask).toHaveBeenCalledTimes(1);
});

// ---------- Speech ----------

test("held: listening with Velocity's words; let go: working in the same tick, then the words run", async () => {
  const { start, stop } = await import("../services/dictation.service.ts");
  hold("key");
  expect(turnNow().phase).toBe("listening");
  expect(start).toHaveBeenCalledWith("key", expect.any(Function), null, { velocity: true });
  letGo();
  expect(turnNow().phase).toBe("working"); // before anything has come back
  expect(stop).toHaveBeenCalled();
  mic.set({ state: "idle", velocity: true });
  mic.into!("Open Orbit.");
  expect(hands.command).toHaveBeenCalledWith("orbit", "");
  expect(turnNow()).toMatchObject({ phase: "done", heard: "Open Orbit.", line: "Opened Orbit." });
  control({ "data-velocity": "views" });
  await frames();
  expect(timings()[0]).toMatchObject({ kind: "known", heard: true, rung: "views" });
  expect(timings()[0].words).toBeGreaterThanOrEqual(0);
});

test("a refused microphone leaves the typed field working, and says why in one line", async () => {
  hold("key");
  mic.set({ state: "idle", velocity: true, trouble: { what: "refused", line: "The microphone was refused. Allow it…" } });
  await frames(1);
  expect(turnNow()).toMatchObject({ phase: "idle", noMic: "The microphone was refused. Allow it…" });
  typed("open orbit");
  expect(hands.command).toHaveBeenCalledWith("orbit", "");
});

test("nothing heard is said, and no speech engine offers Settings → Voice", async () => {
  hold("key"); letGo();
  mic.set({ state: "idle", velocity: true, trouble: { what: "nothing", line: "Nothing was heard." } });
  await frames(1);
  expect(turnNow()).toMatchObject({ phase: "error", line: "Nothing was heard." });
  hold("key");
  mic.set({ state: "idle", velocity: true, setup: { chosen: { id: "gemini", name: "Gemini", ready: false, reason: "This outpost has no Gemini key." }, others: [] } } as never);
  await frames(1);
  expect(turnNow()).toMatchObject({ phase: "idle", note: { act: "voice", line: "This outpost has no Gemini key. Type what you want instead." } });
});

// ---------- The Outrider ----------

test("no match goes to the ask route with the turn's own id and the page; its actions are carried out and rung", async () => {
  const row = control({ "data-velocity": "conversation:c9" });
  server.ask.mockResolvedValue(reply({ status: "done", line: "Opened “Launch plan”.", tool: "app_go", actions: [{ do: "go", to: "conversation", id: "c9", title: "Launch plan" }], ms: 700 }));
  typed("Go back to the conversation about the launch plan");
  expect(turnNow().phase).toBe("working");
  const [text, id, heard, page] = server.ask.mock.calls[0];
  expect(text).toBe("Go back to the conversation about the launch plan");
  expect(id).toMatch(/^[\w-]{6,80}$/);
  expect(heard).toBe(false);
  expect(page).toBe(PAGE);
  await frames();
  expect(hands.go).toHaveBeenCalledWith("conversation", "c9", "Launch plan");
  expect(turnNow()).toMatchObject({ phase: "done", line: "Opened “Launch plan”." });
  expect(rung).toEqual([row]);
  expect(timings()[0]).toMatchObject({ kind: "agent", server: 700, rung: "conversation:c9" });
});

test("a send done on the server rings Send", async () => {
  const box = control({ "data-velocity": "composer" }, "div");
  const send = document.createElement("button"); send.className = "pc-send__solo";
  send.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 40, bottom: 20, width: 40, height: 20, toJSON: () => ({}) });
  box.appendChild(send);
  server.ask.mockResolvedValue(reply({ status: "done", line: "Sent to the Quartermaster.", did: { what: "sent", conversation: "c1" } }));
  typed("Ask the crew to review the open pull request");
  await frames();
  expect(rung).toEqual([send]);
});

test("\"Approve the shell command\": nothing approved, the card comes up, and the line says it needs a click", async () => {
  const card = control({ id: "ask-q7", class: "pc-ask" }, "div");
  server.ask.mockResolvedValue(reply({ status: "refused", line: "A shell command needs your click: it's on screen now.", actions: [{ do: "go", to: "card", id: "q7", title: "Run npm test" }] }));
  typed("Approve the shell command");
  await frames();
  expect(hands.go).toHaveBeenCalledWith("card", "q7", "Run npm test");
  expect(turnNow()).toMatchObject({ phase: "error", line: "A shell command needs your click: it's on screen now." });
  expect(rung).toEqual([card]);
  expect(server.confirm).not.toHaveBeenCalled();
});

// ---------- The read-back ----------

const READ_BACK = { id: "rb1", kind: "send" as const, title: "Send this to the Quartermaster", words: "review the open pull request", canChange: true, to: { id: "quartermaster", name: "the Quartermaster" } };
async function waiting() {
  server.ask.mockResolvedValueOnce(reply({ id: "rb1", status: "confirm", line: "Send this to the Quartermaster?", readBack: READ_BACK }));
  typed("Ask the crew to review the open pull request");
  await frames(1);
  expect(turnNow()).toMatchObject({ phase: "confirm", id: "rb1", readBack: READ_BACK });
}

test("a read-back confirmed by click", async () => {
  await waiting();
  expect(timings()[0]).toMatchObject({ kind: "agent", rung: "read-back" });
  server.confirm.mockResolvedValue(reply({ id: "rb1", status: "done", line: "Sent to the Quartermaster.", did: { what: "sent" } }));
  await answer("yes", READ_BACK.words);
  expect(server.confirm).toHaveBeenCalledTimes(1);
  expect(server.confirm).toHaveBeenCalledWith("rb1", "yes");
  expect(turnNow()).toMatchObject({ phase: "done", line: "Sent to the Quartermaster." });
  expect(turnNow().readBack).toBeUndefined();
});

test("a read-back changed, then sent with the new words", async () => {
  await waiting();
  server.confirm
    .mockResolvedValueOnce(reply({ id: "rb1", status: "confirm", line: "Send this?", readBack: { ...READ_BACK, words: "review it and fix the lint" } }))
    .mockResolvedValueOnce(reply({ id: "rb1", status: "done", line: "Sent.", did: { what: "sent" } }));
  await answer("yes", "review it and fix the lint");
  expect(server.confirm.mock.calls).toEqual([["rb1", "change", "review it and fix the lint"], ["rb1", "yes"]]);
  expect(turnNow()).toMatchObject({ phase: "done", line: "Sent." });
});

test("a read-back cancelled by click, and by Esc", async () => {
  await waiting();
  server.confirm.mockResolvedValue(reply({ id: "rb1", status: "cancelled", line: "Not sent." }));
  await answer("cancel");
  expect(server.confirm).toHaveBeenCalledWith("rb1", "cancel");
  expect(turnNow()).toMatchObject({ phase: "done", line: "Not sent." });
  await waiting();
  expect(escape()).toBe(true);
  expect(server.cancel).toHaveBeenCalledWith("rb1");
  expect(turnNow()).toMatchObject({ phase: "done", line: "Not sent." });
});

test("while a read-back waits, a new hold goes to the ask route as usual (the server takes a spoken yes)", async () => {
  await waiting();
  server.ask.mockResolvedValueOnce(reply({ id: "rb1", status: "done", line: "Sent.", did: { what: "sent" } }));
  hold("key");
  expect(turnNow().readBack).toEqual(READ_BACK); // it still waits while you speak
  letGo();
  mic.into!("yes");
  expect(server.ask).toHaveBeenLastCalledWith("yes", expect.any(String), true, PAGE);
  await frames(1);
  expect(turnNow()).toMatchObject({ phase: "done", line: "Sent." });
});

test("a spoken no to a read-back is a turn: its line, the bar rung and the time taken", async () => {
  const bar = control({ class: "pc-vbar" }, "div");
  const host = document.createElement("div");
  host.className = "velocity-host";
  host.appendChild(bar);
  document.body.appendChild(host);
  await waiting();
  server.ask.mockResolvedValueOnce(reply({ id: "rb1", status: "cancelled", line: "Not sent." }));
  hold("key");
  letGo();
  mic.into!("No.");
  await frames(2);
  expect(turnNow()).toMatchObject({ phase: "done", line: "Not sent." });
  expect(turnNow().readBack).toBeUndefined();
  expect(rung).toEqual([bar]);
  expect(timings().at(-1)).toMatchObject({ kind: "agent", said: "No.", rung: "bar" });
});

test("a known command over a waiting read-back runs at once, and the read-back lapses", async () => {
  await waiting();
  typed("open orbit");
  expect(hands.command).toHaveBeenCalledWith("orbit", "");
  expect(server.cancel).toHaveBeenCalledWith("rb1");
  expect(turnNow().readBack).toBeUndefined();
});

// ---------- Cutting in ----------

test("Esc cancels a turn in flight with its id, and its late reply is not carried out", async () => {
  const late = later<VelocityReply>();
  server.ask.mockReturnValue(late.p);
  typed("What is waiting on me?");
  const id = server.ask.mock.calls[0][1];
  expect(escape()).toBe(true);
  expect(server.cancel).toHaveBeenCalledWith(id);
  expect(turnNow()).toMatchObject({ phase: "done", line: "Cancelled." });
  late.ok(reply({ status: "done", line: "One card waits.", actions: [{ do: "go", to: "card", id: "q1", title: "Plan" }] }));
  await frames(1);
  expect(hands.go).not.toHaveBeenCalled();
  expect(turnNow().line).toBe("Cancelled.");
});

test("your own click or key while a turn is in flight wins: it's dropped, and its actions never run", async () => {
  const late = later<VelocityReply>();
  server.ask.mockReturnValue(late.p);
  typed("Go back to the conversation about the launch plan");
  cutIn();
  expect(server.cancel).toHaveBeenCalledWith(server.ask.mock.calls[0][1]);
  expect(turnNow().phase).toBe("idle");
  late.ok(reply({ status: "done", line: "Opened it.", actions: [{ do: "go", to: "conversation", id: "c9", title: "Launch plan" }] }));
  await frames(1);
  expect(hands.go).not.toHaveBeenCalled();
  expect(turnNow().phase).toBe("idle");
});

test("speaking again redirects: the turn in flight is dropped for the new one", async () => {
  const late = later<VelocityReply>();
  server.ask.mockReturnValueOnce(late.p);
  typed("What is waiting on me?");
  const first = server.ask.mock.calls[0][1];
  hold("key");
  expect(server.cancel).toHaveBeenCalledWith(first);
  expect(turnNow().phase).toBe("listening");
  late.ok(reply({ status: "done", line: "late", actions: [{ do: "go", to: "card", id: "q1", title: "Plan" }] }));
  await frames(1);
  expect(hands.go).not.toHaveBeenCalled();
  expect(turnNow().phase).toBe("listening");
});

test("Esc while listening throws the listen away", async () => {
  const { cancel } = await import("../services/dictation.service.ts");
  hold("key");
  expect(escape()).toBe(true);
  expect(cancel).toHaveBeenCalled();
  expect(turnNow().phase).toBe("idle");
  expect(escape()).toBe(false); // nothing left: the Esc is the page's
});

// ---------- A clip whose request failed ----------
// Dictation keeps the clip (dictation.service.ts); the turn offers it again, and lets it go
// whenever the ask moves on without it.
async function heldAndFailed(line = "Gemini didn't answer. Try again.") {
  hold("key"); letGo();
  mic.kept = { line, seconds: 2 };
  mic.set({ state: "idle", velocity: true }); // the listen is over, with no words and no trouble: the clip is kept
  await frames(1);
}

test("what you said couldn't be written down: the line says why, and the clip can be tried again", async () => {
  mic.kept = undefined; mic.tried = 0;
  await heldAndFailed();
  expect(turnNow()).toMatchObject({ phase: "error", line: "Gemini didn't answer. Try again.", again: true });
  // Tried again: working, and the words take the path they would have the first time.
  tryHeardAgain();
  expect(turnNow()).toMatchObject({ phase: "working", again: false });
  expect(mic.tried).toBe(1);
  mic.kept = undefined;
  mic.set({ state: "idle", velocity: true });
  mic.into!("show the terminal");
  expect(hands.command).toHaveBeenCalledWith("terminal", "");
  expect(turnNow().phase).toBe("done");
});

test("tried again and it fails again: it's offered again, with the new line", async () => {
  mic.kept = undefined; mic.tried = 0;
  await heldAndFailed();
  tryHeardAgain();
  mic.kept = { line: "Gemini says you've hit its rate limit.", seconds: 2 };
  mic.set({ state: "idle", velocity: true });
  await frames(1);
  expect(turnNow()).toMatchObject({ phase: "error", line: "Gemini says you've hit its rate limit.", again: true });
  expect(hands.command).not.toHaveBeenCalled();
});

test("a kept clip is let go by Discard, by the line being put away, by typing instead, by Esc while it's tried, and when Velocity goes off", async () => {
  const gone = () => { expect(mic.kept).toBeUndefined(); expect(turnNow().again).toBeFalsy(); };
  mic.kept = undefined;
  await heldAndFailed();
  discardHeard();
  gone();
  expect(turnNow()).toMatchObject({ phase: "idle", line: undefined });

  await heldAndFailed();
  settle();
  gone();

  await heldAndFailed();
  typed("open orbit");
  gone();
  expect(hands.command).toHaveBeenCalledWith("orbit", "");

  await heldAndFailed();
  tryHeardAgain();
  expect(escape()).toBe(true);
  gone();
  expect(turnNow().phase).toBe("idle");

  await heldAndFailed();
  reset();
  gone();
  // Nothing kept: Try again does nothing.
  tryHeardAgain();
  expect(turnNow().phase).toBe("idle");
});

test("a new hold takes a kept clip's place: the line goes, and dictation is asked to listen (which lets the old clip go)", async () => {
  mic.kept = undefined;
  await heldAndFailed();
  vi.mocked(startListen).mockClear();
  vi.mocked(discardKept).mockClear();
  hold("key");
  expect(turnNow()).toMatchObject({ phase: "listening", again: false, line: undefined });
  expect(startListen).toHaveBeenCalledWith("key", expect.any(Function), null, { velocity: true });
});
