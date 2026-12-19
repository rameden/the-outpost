// Dictation in the message box (services/dictation.service.ts does the listening): the key you
// hold, the mic button, the line in the box that says it's listening, and the one line under the
// box when it can't, or before the first time.
//
// The words go in at the cursor through the box's own insert, so they're one step to undo and the
// markdown styling carries on. They're never sent: that stays your Enter.

import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { LevelMeter, LinkButton, Spinner, TalkButton } from "../parts/parts.tsx";
import { DICTATE_KEY, dictateOver, matches } from "../config/shortcuts.ts";
import { say } from "../services/bus.service.ts";
import { agree, cancel, dictation, dismiss, fit, level, onDictation, onLevel, start, stop, support } from "../services/dictation.service.ts";
import type { MessageInputHandle } from "./MessageInput.tsx";

// The meter is drawn apart from the box: its level changes many times a second.
function Level() {
  return <LevelMeter level={useSyncExternalStore(onLevel, level)} />;
}

// box: the message box the words go into.
// What comes back is for Composer.tsx to place: keyDown (true: the key was dictation's), the mic
// button for the box's foot, the line for inside the box, and the line for under it.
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
  const talk = (
    <TalkButton listening={d.state === "listening" || d.state === "asking"} busy={d.state === "sending"} off={cant?.line} keys={DICTATE_KEY.label}
      onMouseDown={(ev) => ev.preventDefault() /* the keyboard stays in the box */} onClick={press} />
  );

  const listening = d.state === "listening" ? <><Level /><span role="status"><b>Listening.</b> {d.by === "key" ? "Let go" : "Press the mic again"} to put your words in the box. Esc throws them away.</span></>
    : d.state === "asking" ? <span role="status">Opening the microphone…</span>
    : d.state === "sending" ? <><Spinner label="" /><span role="status">Writing down what you said…</span></>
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
