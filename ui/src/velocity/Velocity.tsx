// Velocity in the page: the bar, the talk key, the ring. You hold the key anywhere and say what
// you want; the Outrider (named by the theme pack) works the page while you watch, and you can cut
// in. The turn itself is turn.ts; carrying it out, actions.ts; the controls it rings, controls.ts.
//
// Where the bar sits: in the conversation's Dock, over the message box and never on it (the Dock
// stacks what waits above the box), and floating at the foot of the window over anything that
// takes the whole page (Orbit, the trail map, Standup, the constellation, Settings, a crew
// member's page). It never takes the keyboard: its field does when you click into it.
//
// Velocity off (or this page not on the outpost's own machine, where Velocity works): no bar,
// and no listener for the key.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button, ReadBack, VelocityBar, type VelocityState } from "../parts/parts.tsx";
import { velocityCrew, type VelocityContext } from "../../../src/shared/velocity.ts";
import { velocityKey, velocityLabel, onVelocityKey } from "../config/shortcuts.ts";
import { dictation, heard as heardSoFar, level, onHeard, onLevel, support } from "../services/dictation.service.ts";
import { settingsGroups } from "../settings/sections.ts";
import type { CampState } from "../types/camp.ts";
import { forgetTimings, spread, timings } from "./timings.ts";
import { talkKey } from "./key.ts";
import { agreeToListen, answer, cutIn, dismissNote, escape, hold, lendHands, letGo, reset, setChanging, settle, turnNow, typed, useTurn, watchHearing, type Hands } from "./turn.ts";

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

// The key's label, as the outpost has it now.
function useKeyLabel(): string {
  return useSyncExternalStore(onVelocityKey, velocityLabel);
}

const SETTLE_MS = 8000;

type Props = {
  S: CampState | null;
  hands: Hands;      // the page's (App.tsx): the newest each draw
  slot: HTMLElement | null;   // the Dock's place for it, when the conversation (or a page) is what shows
  over: boolean;     // something takes the whole page: the bar floats over it
};

export function Velocity({ S, hands, slot, over }: Props) {
  const on = velocityHere(S);
  lendHands(on ? hands : null);
  const t = useTurn();
  const keys = useKeyLabel();
  const listening = t.phase === "listening";
  const levels = useLevels(listening);
  const live = useSyncExternalStore(onHeard, heardSoFar);
  const cant = useMemo(() => support(), []);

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

  // Esc cancels what's under way; your own click or key while a turn is in flight wins.
  useEffect(() => {
    if (!on) return;
    const inBar = (el: EventTarget | null) => el instanceof Element && !!el.closest(".velocity-host");
    const key = (ev: KeyboardEvent) => {
      const now = turnNow();
      if (ev.key === "Escape") {
        if (ev.target instanceof Element && ev.target.closest(".pc-readback textarea")) return; // the read-back's own: back to the words
        if (now.phase === "listening" || now.phase === "working" || now.phase === "confirm") {
          if (escape()) { ev.preventDefault(); ev.stopPropagation(); }
        }
        return;
      }
      if (now.phase !== "working" || ev.repeat || inBar(ev.target) || ev.code === velocityKey().code) return;
      if (/^(Control|Shift|Alt|Meta|OS|AltGraph|CapsLock|Fn)$/.test(ev.key)) return;
      cutIn();
    };
    const press = (ev: PointerEvent) => { if (turnNow().phase === "working" && !inBar(ev.target)) cutIn(); };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", press, true);
    return () => { document.removeEventListener("keydown", key, true); document.removeEventListener("pointerdown", press, true); };
  }, [on]);

  // A line back stays a while, then the bar waits again.
  useEffect(() => {
    if (t.phase !== "done" && t.phase !== "error") return;
    const tm = setTimeout(settle, SETTLE_MS);
    return () => clearTimeout(tm);
  }, [t.phase, t.line]);

  // A typed ask that's read back: the field it was typed in gives way to the words, so the
  // keyboard goes to the read-back's own button (Enter is the yes, Tab reaches Change and Cancel,
  // Esc cancels), and back to the field once it's answered. Only when it would otherwise be lost
  // (on the page itself, or in the bar): a keyboard you've taken somewhere else stays there.
  const host = useRef<HTMLDivElement>(null);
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

  const [text, setText] = useState("");
  if (!on) return null;

  const name = S?.velocity?.crew?.name ?? "Outrider";
  const called = S?.velocity?.crew?.called ?? `the ${name}`; // as a sentence says it: "the Outrider", "Turbo"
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
    : undefined;

  const bar = (
    <div ref={host} className={over || !slot ? "velocity-host velocity-float" : "velocity-host velocity-docked"}>
      <VelocityBar state={state} name={name} called={called} heard={listening ? live : t.heard} reply={t.line} levels={levels} keys={keys} noMic={noMic}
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
  return createPortal(bar, over || !slot ? document.body : slot);
}
