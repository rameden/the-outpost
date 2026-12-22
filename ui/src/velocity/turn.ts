// One ask of Velocity's, from the key coming down to the line coming back: what the bar shows,
// and the order things happen in. Kept here, outside React, so the key, the microphone, the
// server and the page can all move it on, and its tests need no page.
//
//   hold   the key comes down (or the Talk button): listening, through dictation's page code
//          with Velocity's words (dictation.service.ts start(…, { velocity: true })).
//   let go working in the same tick, before anything is sent. The words come back, and
//          matchVelocity (src/shared/velocity.ts) runs on them: a known command runs at once, with
//          no request; anything else goes to the Outrider (POST /api/velocity/ask) with this
//          turn's own id, so Esc can cancel it before the answer. "Carry on" with nothing paused
//          is the Outrider's too (there's nothing to resume).
//   reply  its actions are carried out in order, its line shown, and the control rung. A send or
//          an answer may come back as a read-back: it waits for a yes (by click here, or said in a
//          new hold, which the server's ask answers), a change, or a cancel.
//
// Cutting in: Esc cancels a listen, a turn in flight (POST /api/velocity/cancel with its id) or a
// read-back. A new hold redirects (the turn in flight is dropped). Your own click or key while a
// turn is in flight wins: it's dropped too, and a reply that comes late is not carried out.
//
// Typing in the bar takes the same path from "let go" on, with heard: false.

import { useSyncExternalStore } from "react";
import { matchVelocity, type VelocityContext } from "../../../src/shared/velocity.ts";
import { errorText } from "../services/api.service.ts";
import { agree, cancel as cancelListen, dictation, discard, keptClip, onDictation, start as listen, stop as stopListen, tryAgain } from "../services/dictation.service.ts";
import { askVelocity, cancelVelocity, confirmVelocity, type VelocityPage } from "../services/velocity.service.ts";
import type { VelocityReadBack, VelocityReply } from "../types/camp.ts";
import { carryOut, ringOnArrival, ringWhenThere, runCommand, toldLater, type PageHands } from "./actions.ts";
import { didControls } from "./controls.ts";
import { markWords, record, startClock, type Clock } from "./timings.ts";

export type Phase = "idle" | "listening" | "working" | "confirm" | "done" | "error";
export type TurnState = {
  phase: Phase;
  by?: "key" | "button" | "typed";  // what began it: the key held (ends on letting go), the Talk button (ends on the next press), or typing
  heard: string;                    // the words: as heard once they're back, or as typed
  line?: string;                    // the one line back
  readBack?: VelocityReadBack;      // a send or an answer waiting for your yes
  id?: string;                      // the turn in flight, or the read-back's
  sending?: boolean;                // the read-back's answer is on its way
  changing?: boolean;               // the read-back's words are being changed
  problem?: string;                 // why the read-back's last answer didn't go
  noMic?: string;                   // why the microphone can't be used here (kept until a listen works)
  note?: { line: string; act: "agree" | "voice" };   // before it can listen: whose ears (agree), or no speech engine (voice)
  again?: boolean;                  // what you said couldn't be written down, and its clip is kept: it can be tried again, or discarded
};

const IDLE: TurnState = { phase: "idle", heard: "" };
let st: TurnState = IDLE;
const watching = new Set<() => void>();
function set(next: Partial<TurnState>) {
  st = { ...st, ...next };
  for (const f of watching) f();
}
export const turnNow = () => st;
export const onTurn = (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; };
export const useTurn = () => useSyncExternalStore(onTurn, turnNow);

// What the page lends: its hands (actions.ts), the matcher's names, and what it says of itself with an ask.
export type Hands = PageHands & { ctx: () => VelocityContext; page: () => VelocityPage };
let hands: Hands | null = null;
export const lendHands = (h: Hands | null) => { hands = h; };

// ---------- The turn in flight ----------

type Flight = { id: string; clock: Clock; said: string; heard: boolean; dropped?: "esc" | "redirect" | "you" };
let flight: Flight | null = null;
let ringing: (() => void) | null = null;
let later: (() => void) | null = null;   // listening for what a known command's call says once it answers
const LATE_MS = 4000;
const ARRIVES_MS = 120_000;          // the weekly review, written by a model: its viewer is rung when it opens
let clock: Clock | null = null;     // started as the key came up, for the words to finish
let listenNo = 0;                    // this page's listens, so a late word from one before is known
let wordsFor = 0;                    // the listen whose words have come

const newId = () => `vt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// The turn in flight is let go: nothing it answers is carried out, and the server ends it where it is.
function drop(why: NonNullable<Flight["dropped"]>) {
  const f = flight;
  if (!f) return;
  f.dropped = why;
  flight = null;
  void cancelVelocity(f.id).catch(() => {});
}

// ---------- Hearing ----------

// The key came down, or the Talk button was pressed: listen. Speaking again redirects: a turn in
// flight is dropped. A read-back that waits stays: what's said now may be its yes.
export function hold(by: "key" | "button"): void {
  const d = dictation();
  if (d.state !== "idle" && !d.velocity) return; // dictation's own listen is on: the box's, not ours
  if (st.phase === "listening") return;
  drop("redirect");
  ringing?.();
  if (d.velocity && d.state !== "idle") cancelListen(); // the last one's words are still on their way: they're over
  const n = ++listenNo;
  clock = null;
  set({ phase: "listening", by, heard: "", line: undefined, note: undefined, changing: false, again: false });
  void listen(by, (said) => heardWords(n, said), null, { velocity: true }); // (a clip kept from the hold before is discarded by this one)
}

// Yes to "your voice goes to …": remembered by dictation, and a listen begins on the Talk
// button's terms (press it, or the key, again to end it).
export function agreeToListen(): void {
  const n = ++listenNo;
  clock = null;
  set({ phase: "listening", by: "button", heard: "", line: undefined, note: undefined });
  void agree((said) => heardWords(n, said), null);
}

// The key came up, or the Talk button was pressed again: working, at once, and the words are sent.
export function letGo(): void {
  if (st.phase !== "listening") return;
  clock = startClock();
  set({ phase: "working" });
  void stopListen();
}

// The words, back from the speech engine.
function heardWords(n: number, said: string) {
  if (n !== listenNo) return;
  wordsFor = n;
  const c = clock ?? startClock();
  markWords(c);
  void ask(said, true, c);
}

// What dictation says of Velocity's listen: why it can't listen, or that it ended with no words.
function onListen() {
  const d = dictation();
  if (!d.velocity || d.state !== "idle") {
    if (d.velocity && d.state === "listening" && st.noMic) set({ noMic: undefined }); // the microphone works now
    return;
  }
  const n = listenNo;
  // (The words, when there are some, come straight after: look once they've had their moment.)
  queueMicrotask(() => {
    if (n !== listenNo || wordsFor === n || (st.phase !== "listening" && st.phase !== "working") || flight) return;
    if (st.phase === "working" && st.by === "typed") return;
    const t = d.trouble;
    if (t && (t.what === "refused" || t.what === "insecure" || t.what === "no-mic" || t.what === "unsupported")) return set({ phase: "idle", noMic: t.line });
    // The clip's request failed: dictation has kept the clip, and the bar offers it again.
    const k = keptClip(true);
    if (k) return set({ phase: "error", line: k.line, again: true });
    if (t) return set({ phase: "error", line: t.line });
    if (d.tell) return set({ phase: "idle", note: { line: `${d.where ?? `Your voice goes to ${d.tell} to be turned into text.`} Outpost keeps none of the sound.`, act: "agree" } });
    if (d.setup) return set({ phase: "idle", note: { line: `${d.setup.chosen.reason || `This outpost can't hear you yet: it has no ${d.setup.chosen.name} key.`} Type what you want instead.`, act: "voice" } });
    set({ phase: "idle" });
  });
}
// The clip that's kept, sent again: its words take the path they would have the first time.
export function tryHeardAgain(): void {
  if (!st.again || !keptClip(true) || dictation().state !== "idle") return;
  clock = startClock();
  set({ phase: "working", line: undefined, again: false });
  void tryAgain(true);
}
// The clip that's kept, thrown away, and its line with it.
export function discardHeard(): void {
  discard(true);
  if (st.again) set({ phase: "idle", line: undefined, again: false });
}
let unwatch: (() => void) | null = null;
export function watchHearing(on: boolean): void {
  unwatch?.();
  unwatch = on ? onDictation(onListen) : null;
}

// ---------- Asking ----------

// Typed in the bar: the same path as speech from here on.
export function typed(text: string): void {
  const said = text.trim();
  if (!said) return;
  drop("redirect");
  ringing?.();
  if (dictation().velocity && dictation().state !== "idle") { listenNo++; cancelListen(); }
  discard(true); // typed instead: what was said and kept is let go
  set({ by: "typed", note: undefined, again: false });
  void ask(said, false, startClock());
}

// The words, heard or typed: a known command at once, else the Outrider.
async function ask(said: string, heard: boolean, c: Clock): Promise<void> {
  const h = hands;
  if (!h) return;
  set({ phase: "working", heard: said, line: undefined });
  const m = matchVelocity(said, h.ctx());
  if (m && !(m.command === "resume" && !h.paused())) {
    // A read-back that waited lapses: navigation never waits, and the words weren't its yes.
    if (st.readBack) void cancelVelocity(st.id).catch(() => {});
    // A crew member is named as the page names them, not as they were heard ("the scouts").
    const who = m.fill?.kind === "member" ? h.ctx().crew.find((c) => c.id === m.fill!.value)?.name : undefined;
    const r = runCommand(h, m.command, m.arg, m.want, who ? { ...m.fill!, heard: who } : m.fill);
    set({ phase: r.told?.error ? "error" : "done", line: r.line, readBack: undefined, id: undefined, problem: undefined });
    const now = ringWhenThere(r.controls, c, { kind: "known", said, heard }, undefined, r.still);
    const arrives = r.later ? ringOnArrival(r.later, ARRIVES_MS) : null;
    ringing = arrives ? () => { now(); arrives(); } : now;
    // A call the command made that fails a moment later (the pause, a rating) is said here too.
    const line = r.line;
    later?.();
    later = toldLater(LATE_MS, (t) => { if (st.phase === "done" && st.line === line) set({ phase: "error", line: t.text }); });
    return;
  }
  const id = newId();
  const f: Flight = { id, clock: c, said, heard };
  flight = f;
  set({ id });
  let reply: VelocityReply;
  try {
    reply = await askVelocity(said, id, heard, h.page());
  } catch (e) {
    if (flight !== f) return;
    flight = null;
    return set({ phase: "error", line: errorText(e), readBack: undefined });
  }
  if (flight !== f) {
    // Dropped meanwhile. If you took over and it had already been done on the server, say so.
    if (f.dropped === "you" && reply.did && st.phase === "idle") set({ phase: "done", line: `Done before you took over: ${reply.line}` });
    return;
  }
  flight = null;
  apply(reply, f);
}

// A reply: carried out, said, and rung.
function apply(reply: VelocityReply, f: Flight | null) {
  const h = hands;
  if (!h) return;
  const t = f ? { kind: "agent" as const, said: f.said, heard: f.heard, ...(reply.ms !== undefined ? { server: reply.ms } : {}) } : null;
  if (reply.status === "confirm" && reply.readBack) {
    set({ phase: "confirm", readBack: reply.readBack, id: reply.id, line: reply.line, sending: false, changing: false, problem: undefined });
    if (f) record(f.clock, { ...t!, rung: "read-back" });
    return;
  }
  if (reply.status === "cancelled") {
    set({ phase: "done", line: reply.line, readBack: undefined, id: undefined, sending: false });
    // A spoken no to a read-back is a turn like any other: it ends in a ring (the bar, as a turn
    // that changed nothing does) and is timed. A click on Cancel isn't a turn, so it isn't.
    if (f) ringing = ringWhenThere([], f.clock, t, undefined, true);
    return;
  }
  if (reply.status === "failed") return set({ phase: "error", line: reply.line, readBack: undefined, id: undefined, sending: false });
  const went = carryOut(h, reply.actions ?? []);
  const controls = reply.did ? [...didControls(reply.did.what, reply.did.card), ...went] : went;
  set({ phase: reply.status === "refused" ? "error" : "done", line: reply.line, readBack: undefined, id: undefined, sending: false, problem: undefined });
  ringing = ringWhenThere(controls, f?.clock ?? null, t, undefined, !controls.length);
}

// ---------- The read-back ----------

// Send (the words as they stand, or as changed), or Cancel, by click.
export async function answer(action: "yes" | "cancel", words?: string): Promise<void> {
  const rb = st.readBack, id = st.id;
  if (st.phase !== "confirm" || !rb || !id || st.sending) return;
  set({ sending: true, problem: undefined });
  try {
    let reply: VelocityReply;
    if (action === "yes" && words !== undefined && rb.canChange && words.trim() !== rb.words.trim()) {
      const changed = await confirmVelocity(id, "change", words.trim());
      if (st.id !== id) return;
      if (changed.status !== "confirm") return apply(changed, null);
      set({ readBack: changed.readBack, changing: false });
    }
    if (st.id !== id || st.phase !== "confirm") return;
    reply = await confirmVelocity(id, action);
    if (st.id !== id) return;
    apply(reply, null);
  } catch (e) {
    if (st.id === id) set({ sending: false, problem: errorText(e) });
  }
}
export const setChanging = (on: boolean) => set({ changing: on });

// ---------- Cutting in ----------

// Esc: a listen thrown away, a turn in flight cancelled, a read-back dropped. Answers whether it
// had anything to cancel (and so whether the Esc was Velocity's).
export function escape(): boolean {
  if (st.phase === "listening" || (st.phase === "working" && !flight && st.by !== "typed")) {
    listenNo++;
    cancelListen();
    discard(true); // (a kept clip that was being tried again goes with it: nothing waits unseen)
    set({ phase: "idle", heard: "", again: false });
    return true;
  }
  if (st.phase === "working" && flight) {
    drop("esc");
    set({ phase: "done", line: "Cancelled." });
    return true;
  }
  if (st.phase === "confirm") {
    const kind = st.readBack?.kind;
    void cancelVelocity(st.id).catch(() => {});
    set({ phase: "done", line: kind === "answer" ? "Left the card as it is." : "Not sent.", readBack: undefined, id: undefined, sending: false, changing: false });
    return true;
  }
  return false;
}

// Your own click or key, while a turn is in flight: you win. It's dropped, and a reply that comes
// late isn't carried out. (A listen is left alone: the key or the button ends it.)
export function cutIn(): void {
  if (st.phase !== "working") return;
  if (flight) drop("you");
  else if (dictation().velocity && dictation().state !== "idle") { listenNo++; cancelListen(); discard(true); }
  else return;
  set({ phase: "idle" });
}

// Velocity went off, or the view went away: everything stops, and nothing is left waiting.
export function reset(): void {
  if (flight) drop("esc");
  else if (st.phase === "confirm") void cancelVelocity(st.id).catch(() => {});
  if (dictation().velocity && dictation().state !== "idle") cancelListen();
  discard(true);
  listenNo++;
  ringing?.();
  ringing = null;
  st = IDLE;
  for (const f of watching) f();
}

// Put the line away and go back to waiting (the field is usable in done and error already).
export const settle = () => {
  if (st.phase !== "done" && st.phase !== "error") return;
  if (st.again) discard(true); // the line is put away, and the clip it offered with it
  set({ phase: "idle", line: undefined, again: false });
};
export const dismissNote = () => set({ note: undefined });
