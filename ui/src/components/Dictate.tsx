// Dictation in the message box (services/dictation.service.ts does the listening): the key you
// hold, the mic button, the waveform and the time beside it in the box's foot while it listens, and
// the one line under the box when it can't, or before the first time.
//
// The words go in at the cursor through the box's own insert, so they're one step to undo and the
// markdown styling carries on. They're never sent: that stays your Enter.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { LinkButton, Spinner, TalkButton, Waveform } from "../parts/parts.tsx";
import { DICTATE_KEY, dictateOver, matches } from "../config/shortcuts.ts";
import { say } from "../services/bus.service.ts";
import { agree, cancel, dictation, dismiss, fit, level, onDictation, onLevel, start, stop, support } from "../services/dictation.service.ts";
import type { MessageInputHandle } from "./MessageInput.tsx";

// The waveform across the foot's gap, and the time beside it: how loud each tenth of a second was,
// the newest at the right, running off to the left. It's a full row of quiet dashes from the start.
// Drawn apart from the box: the level changes many times a second.
// still: the listen is over and its clip is with the camp. The dashes stand, and a spinner takes the time's place.
const DASHES = 160, EVERY = 100;
function Wave({ still }: { still: boolean }) {
  const now = useSyncExternalStore(onLevel, level);
  const [past, setPast] = useState<number[]>(() => new Array<number>(DASHES - 1).fill(0));
  const [seconds, setSeconds] = useState(0);
  const peak = useRef(0); // the loudest since the last dash, so a short sound between two isn't missed
  useEffect(() => onLevel(() => { peak.current = Math.max(peak.current, level()); }), []);
  useEffect(() => {
    if (still) return;
    const began = Date.now() - seconds * 1000;
    const tick = setInterval(() => {
      const loud = Math.max(peak.current, level());
      peak.current = 0;
      setPast((was) => [...was.slice(1), loud]);
      setSeconds(Math.floor((Date.now() - began) / 1000));
    }, EVERY);
    return () => clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still]);
  return (
    <>
      <Waveform levels={[...past, still ? 0 : now]} still={still} />
      {still ? <Spinner label="" /> : <span>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>}
    </>
  );
}

// box: the message box the words go into.
// What comes back is for Composer.tsx to place: keyDown (true: the key was dictation's), the mic
// button for the box's foot, the waveform for the foot's gap beside it, and the line for under the box.
export function useDictate(box: RefObject<MessageInputHandle | null>): { keyDown: (ev: KeyboardEvent<HTMLElement>) => boolean; talk: ReactNode; listening: ReactNode; note: ReactNode } {
  const d = useSyncExternalStore(onDictation, dictation);
  const at = useRef<[number, number] | null>(null); // where the cursor was when the listen began

  // The words, at the cursor. If you've left the box meanwhile, they go where the cursor was.
  const into = (said: string) => {
    const el = box.current;
    if (!el) return;
    if (document.activeElement !== el.el) {
      el.focus();
      const spot = at.current, len = el.value.length;
      if (spot) el.setSelectionRange(Math.min(spot[0], len), Math.min(spot[1], len));
    }
    const text = el.value;
    el.insert(fit(text.slice(0, el.selectionStart), said, text.slice(el.selectionEnd)));
  };
  const begin = (by: "key" | "button") => {
    const el = box.current;
    at.current = el ? [el.selectionStart, el.selectionEnd] : null;
    void start(by, into);
  };

  // Letting go of the key ends a listen it started, wherever the keyboard is by then; so does the
  // window losing the keyboard, since the key coming up would never be heard. Esc throws a listen
  // away, and is nothing else's while there is one (it doesn't also close a menu or a pane).
  useEffect(() => {
    const held = () => dictation().state !== "idle" && dictation().by === "key";
    const up = (ev: globalThis.KeyboardEvent) => { if (held() && dictateOver(ev)) void stop(); };
    const away = () => { if (held()) void stop(); };
    const esc = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape" || dictation().state === "idle") return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", away);
    document.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", away);
      document.removeEventListener("keydown", esc, true);
    };
  }, []);

  // The key, pressed in the box. Held, it repeats: each repeat is still dictation's (no space is
  // typed), and starts nothing.
  const keyDown = (ev: KeyboardEvent<HTMLElement>) => {
    if (!matches("dictate", ev)) return false;
    ev.preventDefault();
    if (!ev.repeat) begin("key");
    return true;
  };

  // The button: press to start, press again to stop (while the microphone is still opening, to call it off).
  const press = () => {
    const now = dictation().state;
    if (now === "idle") begin("button");
    else if (now === "listening") void stop();
    else if (now === "asking") cancel();
  };
  const cant = support();
  const how = `${d.by === "key" ? "Let go" : "Press the mic again"} to put your words in the box. Esc throws them away.`;
  const talk = (
    <TalkButton title={d.state === "listening" ? how : undefined} listening={d.state === "listening" || d.state === "asking"} busy={d.state === "sending"} off={cant?.line} keys={DICTATE_KEY.label}
      onMouseDown={(ev) => ev.preventDefault() /* the keyboard stays in the box */} onClick={press} />
  );

  // No words to see: the waveform says it's listening, and the mic's tooltip how to end it. A screen reader is told.
  const listening = d.state === "listening" || d.state === "sending"
    ? <><span className="pc-sr" role="status">{d.state === "listening" ? `Listening. ${how}` : "Writing down what you said…"}</span><Wave still={d.state === "sending"} /></>
    : d.state === "asking" ? <span className="pc-sr" role="status">Opening the microphone…</span>
    : undefined;

  const note = d.tell ? (
    <div className="composer-note" role="status">
      Your voice goes to {d.tell} to be turned into text. Outpost keeps none of the sound.{" "}
      <LinkButton inherit icon={false} onClick={() => void agree(into)}>Use the microphone</LinkButton>{" "}
      <LinkButton inherit icon={false} onClick={dismiss}>Not now</LinkButton>
    </div>
  ) : d.trouble ? (
    <div className="composer-note" role="status">
      {d.trouble.line}{" "}
      {d.trouble.what === "no-key" && <><LinkButton inherit icon={false} onClick={() => say({ do: "command", name: "settings", arg: "models" })}>Connect a key in Settings → Models</LinkButton>{" "}</>}
      {d.trouble.what !== "nothing" && <LinkButton inherit icon={false} onClick={dismiss}>Dismiss</LinkButton>}
    </div>
  ) : null;

  return { keyDown, talk, listening, note };
}
