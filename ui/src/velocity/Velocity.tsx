// Velocity in the page: the bar, the talk key, the ring. You hold the key anywhere and say what
// you want; the Outrider (named by the theme pack) works the page while you watch, and you can cut
// in. The turn itself is turn.ts; carrying it out, actions.ts; the controls it rings, controls.ts.
//
// Where it sits: a button in the top bar, just before the camp's status (the Velocity mark, the
// word and the key), and the bar hanging from it, over the page, its right edge under the button's.
// A view that covers the top bar (Orbit, the trail map, Standup, the constellation full screen,
// Settings, a crew member's page) has a spot for the button in its own top strip, so the button
// and the bar are always where you'd look for them (spot.tsx). The bar opens when a turn starts
// (the key held, the button, a typed ask) and folds back into the button when it's over: a few
// seconds after a reply, at once after a cancel. A read-back keeps it open until it's answered.
// It takes the keyboard only when you click into it or open it with the button.
//
// Velocity off (or this page not on the outpost's own machine, where Velocity works): no bar,
// and no listener for the key.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Avatar, Button, ReadBack, VelocityBar, type VelocityState } from "../parts/parts.tsx";
import { partCrew, ringOf } from "../components/CrewPicture.tsx";
import { velocityCrew, type VelocityContext } from "../../../src/shared/velocity.ts";
import { velocityGlyphs, velocityKey, onVelocityKey } from "../config/shortcuts.ts";
import { dictation, heard as heardSoFar, level, onHeard, onLevel, support } from "../services/dictation.service.ts";
import { settingsGroups } from "../settings/sections.ts";
import type { CampState } from "../types/camp.ts";
import { forgetTimings, spread, timings } from "./timings.ts";
import { talkKey } from "./key.ts";
import { showButton, useTopSpot, velocityButton } from "./spot.tsx";
import { agreeToListen, answer, cutIn, discardHeard, dismissNote, escape, hold, lendHands, letGo, reset, setChanging, settle, tryHeardAgain, turnNow, typed, useTurn, watchHearing, type Hands } from "./turn.ts";

// The bar's words: the pack's name for the Outrider, and whether this page may use Velocity at all.
export const velocityHere = (S: CampState | null | undefined) => !!S?.velocity?.on && S.here !== false;

// The matcher's names: the crew under the pack that's on (and any you've added), and Settings'
// sections with the labels Settings shows. The same object while they stay as they are (the
// matcher keeps its word lists per object).
export function useVelocityContext(S: CampState | null | undefined): VelocityContext {
  return useMemo(() => {
    const pack = S?.packs?.find((p) => p.id === S.pack) ?? S?.packs?.[0];
    const crew = pack ? velocityCrew(pack.crew) : [];
    if (pack?.outrider) crew.push({ id: "outrider", name: pack.outrider.name, aliases: [...(pack.outrider.short ?? []), ...(pack.outrider.was ?? [])] });
    for (const c of S?.characters ?? []) if (!crew.some((m) => m.id === c.id)) crew.push({ id: c.id, name: c.name });
    const sections = settingsGroups().flatMap((g) => g.items.map(([id, label]) => ({ id, label })));
    return { crew, sections };
  }, [S?.pack, S?.packs, S?.characters]);
}

// How loud each tenth of a second was while listening, oldest first, for the bar's waveform.
const LEVELS = 48;
function useLevels(on: boolean): number[] {
  const now = useSyncExternalStore(onLevel, level);
  const [past, setPast] = useState<number[]>(() => new Array<number>(LEVELS - 1).fill(0));
  const peak = useRef(0);
  useEffect(() => onLevel(() => { peak.current = Math.max(peak.current, level()); }), []);
  useEffect(() => {
    if (!on) return;
    setPast(new Array<number>(LEVELS - 1).fill(0));
    const tick = setInterval(() => { const loud = Math.max(peak.current, level()); peak.current = 0; setPast((was) => [...was.slice(1), loud]); }, 100);
    return () => clearInterval(tick);
  }, [on]);
  return [...past, now];
}

// The key's label, as the outpost has it now: as a Mac marks its keys (⌃⌥Space) on a Mac, in words
// elsewhere; the same on the button and in the bar.
function useKeyGlyphs(): string {
  return useSyncExternalStore(onVelocityKey, velocityGlyphs);
}

const SETTLE_MS = 8000;
const WIDE = 560;  // the bar's width, where the window has it to spare
const EDGE = 8;    // and what it keeps clear of the window's edges
const DROP = 12;   // how far under the button it hangs

// Where the bar hangs: under the button, its right edge under the button's, never off the window.
type Hang = { top: number; left: number; width: number };
function hangFrom(b: DOMRect): Hang {
  const room = document.documentElement.clientWidth || innerWidth;
  const width = Math.min(WIDE, room - 2 * EDGE);
  const left = Math.max(EDGE, Math.min(b.right - width, room - EDGE - width));
  return { top: Math.round(b.bottom + DROP), left: Math.round(left), width };
}

type Props = {
  S: CampState | null;
  hands: Hands;      // the page's (App.tsx): the newest each draw
};

export function Velocity({ S, hands }: Props) {
  const on = velocityHere(S);
  lendHands(on ? hands : null);
  const t = useTurn();
  const glyphs = useKeyGlyphs();
  const listening = t.phase === "listening";
  const levels = useLevels(listening);
  const live = useSyncExternalStore(onHeard, heardSoFar);
  const cant = useMemo(() => support(), []);
  const name = S?.velocity?.crew?.name ?? "Outrider";
  const called = S?.velocity?.crew?.called ?? `the ${name}`; // as a sentence says it: "the Outrider", "Turbo"
  const spot = useTopSpot();
  const host = useRef<HTMLDivElement>(null);

  // Open: a turn is on (or a note waits to be read), or you opened it with the button.
  const [opened, setOpened] = useState(false);
  const [text, setText] = useState("");
  const turnOn = t.phase !== "idle";
  const open = on && (opened || turnOn || !!t.note);
  const openNow = useRef(open);
  openNow.current = open;

  // The key, the ears, and the debug hook: only while it's on.
  useEffect(() => {
    if (!on) return;
    watchHearing(true);
    const off = talkKey({
      down: () => { const now = turnNow(); if (now.phase === "listening" && now.by === "button") letGo(); else hold("key"); },
      up: () => { const now = turnNow(); if (now.phase === "listening" && now.by === "key") letGo(); },
      busy: () => dictation().state !== "idle" && !dictation().velocity,
    });
    const w = window as unknown as { __velocity?: unknown };
    w.__velocity = { timings, spread, forgetTimings, state: turnNow, typed, hold, letGo, escape, key: velocityKey };
    return () => { off(); watchHearing(false); reset(); delete w.__velocity; };
  }, [on]);
  useEffect(() => { if (!on) setOpened(false); }, [on]);

  // Folding it away, and where the keyboard goes: back to the button, if it was in the bar.
  const close = () => {
    if (host.current?.contains(document.activeElement)) velocityButton()?.focus({ preventScroll: true });
    settle();
    if (turnNow().note) dismissNote();
    setOpened(false);
  };
  const closeNow = useRef(close);
  closeNow.current = close;

  // Esc cancels what's under way, and folds the bar when nothing is; your own click or key while a
  // turn is in flight wins. The bar and its button are Velocity's own: a press there isn't yours.
  useEffect(() => {
    if (!on) return;
    const inBar = (el: EventTarget | null) => el instanceof Element && !!el.closest(".velocity-host, .velocity-button");
    const key = (ev: KeyboardEvent) => {
      const now = turnNow();
      if (ev.key === "Escape") {
        if (ev.target instanceof Element && ev.target.closest(".pc-readback textarea")) return; // the read-back's own: back to the words
        if (now.phase === "listening" || now.phase === "working" || now.phase === "confirm") {
          if (escape()) { ev.preventDefault(); ev.stopPropagation(); }
          return;
        }
        // Nothing under way: Esc folds the bar, when the keyboard is in it or on nothing else.
        const a = document.activeElement;
        if (openNow.current && (!a || a === document.body || inBar(a))) { ev.preventDefault(); ev.stopPropagation(); closeNow.current(); }
        return;
      }
      if (now.phase !== "working" || ev.repeat || inBar(ev.target) || ev.code === velocityKey().code) return;
      if (/^(Control|Shift|Alt|Meta|OS|AltGraph|CapsLock|Fn)$/.test(ev.key)) return;
      cutIn();
    };
    const press = (ev: PointerEvent) => {
      if (inBar(ev.target)) return;
      if (turnNow().phase === "working") cutIn();
      else if (turnNow().phase === "idle" && openNow.current) setOpened(false); // opened to type, and you went elsewhere
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", press, true);
    return () => { document.removeEventListener("keydown", key, true); document.removeEventListener("pointerdown", press, true); };
  }, [on]);

  // A line back stays a while, then the bar folds away (unless you've started typing another).
  // A line that offers a kept clip again stays until it's answered: folding it would let the clip go.
  useEffect(() => {
    if ((t.phase !== "done" && t.phase !== "error") || t.again) return;
    const tm = setTimeout(settle, SETTLE_MS);
    return () => clearTimeout(tm);
  }, [t.phase, t.line, t.again]);

  // A turn that's over folds the bar: settled after its line, cancelled, or cut in on. What you've
  // typed meanwhile keeps it open, and so does the microphone saying it can't be used (its line is
  // the bar's to show).
  const phaseWas = useRef(t.phase);
  const noMicWas = useRef(t.noMic);
  useEffect(() => {
    const before = phaseWas.current, mic = noMicWas.current;
    phaseWas.current = t.phase;
    noMicWas.current = t.noMic;
    if (t.phase !== "idle" || before === "idle") return;
    if (t.noMic && t.noMic !== mic) return setOpened(true);
    if (text.trim()) return setOpened(true);
    if (host.current?.contains(document.activeElement)) velocityButton()?.focus({ preventScroll: true });
    setOpened(false);
  }, [t.phase, t.noMic]); // eslint-disable-line react-hooks/exhaustive-deps

  // A typed ask that's read back: the field it was typed in gives way to the words, so the
  // keyboard goes to the read-back's own button (Enter is the yes, Tab reaches Change and Cancel,
  // Esc cancels), and back to the field once it's answered. Only when it would otherwise be lost
  // (on the page itself, or in the bar): a keyboard you've taken somewhere else stays there.
  const was = useRef(t.phase);
  useEffect(() => {
    const before = was.current;
    was.current = t.phase;
    if (t.by !== "typed") return;
    const a = document.activeElement;
    if (a && a !== document.body && !host.current?.contains(a)) return;
    if (t.phase === "confirm" && before !== "confirm") host.current?.querySelector<HTMLButtonElement>(".pc-readback button")?.focus();
    else if (before === "confirm" && t.phase !== "confirm") host.current?.querySelector<HTMLInputElement>("input.pc-vbar__box")?.focus();
  }, [t.phase, t.by]);

  // Opened with the button: the field takes the keyboard.
  const typeNow = useRef(false);
  useEffect(() => {
    if (!open || !typeNow.current) return;
    typeNow.current = false;
    host.current?.querySelector<HTMLInputElement>("input.pc-vbar__box")?.focus();
  }, [open]);

  // Hanging from the button: measured as it opens, and followed while it's open (the top bar's
  // chips come and go, the window changes size, a view opens over the page and takes the button).
  const [hang, setHang] = useState<Hang | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    const follow = () => {
      const b = velocityButton()?.getBoundingClientRect();
      if (b && (b.width || b.height)) {
        const next = hangFrom(b);
        setHang((h) => (h && h.top === next.top && h.left === next.left && h.width === next.width ? h : next));
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [open, spot]);

  // The button (spot.tsx draws it in the top spot): a turn on, it's pressed; open, a click folds it
  // (and stops what's under way, as Esc does); closed, a click opens it with the field ready to type in.
  const press = () => {
    const now = turnNow().phase;
    if (now === "listening" || now === "working" || now === "confirm") { void escape(); return; }
    if (openNow.current) return closeNow.current();
    typeNow.current = true;
    setOpened(true);
  };
  const pressNow = useRef(press);
  pressNow.current = press;
  const pressed = t.phase !== "idle";
  const tip = `Talk to ${called} (or hold ${glyphs})`;
  useLayoutEffect(() => {
    showButton(on ? { keys: glyphs, title: tip, pressed, open, press: () => pressNow.current() } : null);
  }, [on, glyphs, tip, pressed, open]);
  useLayoutEffect(() => () => showButton(null), []);

  if (!on) return null;

  const state: VelocityState = t.phase;
  const noMic = t.noMic ?? cant?.line;
  const talk = () => { if (turnNow().phase === "listening") letGo(); else hold("button"); };
  const rb = t.readBack;
  const hint = t.note ? t.note.line
    : listening && t.by === "button" ? "Press the mic again when you're done. Esc throws it away." : undefined;
  const actions = t.note?.act === "agree" ? <>
      <Button small variant="primary" onClick={agreeToListen}>Use the microphone</Button>
      <Button small variant="quiet" onClick={dismissNote}>Not now</Button></>
    : t.note?.act === "voice" ? <>
      <Button small onClick={() => { dismissNote(); hands.command("settings", "voice"); }}>Open Settings → Voice</Button>
      <Button small variant="quiet" onClick={dismissNote}>Not now</Button></>
    // What you said couldn't be written down, and its clip is kept (dictation.service.ts): send it again, or let it go.
    : t.again && state === "error" ? <>
      <Button small variant="primary" onClick={tryHeardAgain}>Try again</Button>
      <Button small variant="quiet" onClick={discardHeard}>Discard</Button></>
    : undefined;

  // Their ring is their picture, drawn the way every crew member's is: the pack's drawing of them,
  // else their emoji, else their initial.
  const emoji = S?.velocity?.crew?.emoji || undefined;
  const ringState = state === "working" ? "working" : state === "confirm" ? "held" : undefined;
  const mark = <Avatar crew={partCrew("outrider")} size={22} className="pc-mark" data-state={ringState} title={name}
    label={ringState ? `${name}, ${ringState}` : name} initial={name} {...ringOf("outrider", emoji)} />;


  const bar = open && (
    <div ref={host} id="velocity-bar" className="velocity-host" style={hang ? { top: hang.top, left: hang.left, right: "auto", width: hang.width } : undefined}>
      <VelocityBar state={state} name={name} called={called} mark={mark} heard={listening ? live : t.heard} reply={t.line} levels={levels} keys={glyphs} noMic={noMic}
        onTalk={talk} onAsk={(said) => { setText(""); typed(said); }} text={text} onText={setText} onStop={() => void escape()} hint={hint} actions={actions}>
        {state === "confirm" && rb && (
          <ReadBack kind={rb.kind === "answer" ? "answer" : "send"} to={rb.to?.name ?? rb.card?.title ?? ""} lead={`${rb.title}:`} words={rb.words}
            action={rb.kind === "steer" ? "Say it" : rb.answer === "approve" ? "Approve" : rb.answer === "deny" ? "Deny" : undefined}
            fixed={!rb.canChange} busy={t.sending} error={t.problem} editing={t.changing} onEditing={setChanging}
            say={rb.canChange ? undefined : { send: "yes", cancel: "no" }}
            onSend={(words) => void answer("yes", words)} onCancel={() => void answer("cancel")} />
        )}
      </VelocityBar>
    </div>
  );
  return bar ? createPortal(bar, document.body) : null;
}
