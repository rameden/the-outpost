// Dictation in the message box (services/dictation.service.ts does the listening): the key you
// hold or tap, the mic button, the waveform and the time beside it in the box's foot while it
// listens, what's under the box before it can: who hears you, before the first time, or the short
// setup, when the outpost has no key for the provider it would use; and the snackbar over the box
// on what went wrong and what to do next.
//
// The words go in at the cursor through the box's own insert, so they're one step to undo and the
// markdown styling carries on. They're never sent: that stays your Enter.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Button, LinkButton, Spinner, TalkButton, Toast, Waveform } from "../parts/parts.tsx";
import { dictateOver, matches, useDictateKey } from "../config/shortcuts.ts";
import { dictateMode } from "../stores/prefs.store.ts";
import { say } from "../services/bus.service.ts";
import { TROUBLE_MS, agree, cancel, dictation, dismiss, fit, keyPlace, level, onDictation, onLevel, start, stop, support, switchTo, type Setup } from "../services/dictation.service.ts";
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

// The setup, in place of listening: the provider the outpost would use has no key. Connect one
// (said where: it's done on the outpost's own machine), or use another the outpost already holds.
function SetupNote({ setup, onUse }: { setup: Setup; onUse: (id: string) => Promise<void> }) {
  const [switching, setSwitching] = useState("");
  const { chosen, others } = setup, place = keyPlace(chosen.id);
  const why = chosen.reason || `This outpost has no ${chosen.name} key.`; // (the camp's line may already say where a key goes)
  const use = (id: string) => { setSwitching(id); void onUse(id).finally(() => setSwitching("")); };
  return (
    <div className="composer-setup" role="group" aria-label="Set up dictation">
      <b>Set up dictation</b>
      <p>
        {why} {why.includes(place.label) ? "Keys are connected" : `A key is connected in ${place.label},`} on the outpost's own machine.
        {chosen.id === "gemini" && " Gemini has a free tier, so a key need not cost money."}
      </p>
      {others.length > 0 && <p>Or use a provider this outpost already holds a key for.</p>}
      {setup.error && <p className="composer-setup__error" role="alert">{setup.error}</p>}
      <div className="composer-setup__actions">
        <Button small variant={others.length ? "outline" : "primary"} disabled={!!switching} onClick={() => say({ do: "command", name: "settings", arg: place.section })}>Open {place.label}</Button>
        {others.map((p) => <Button key={p.id} small disabled={!!switching} onClick={() => use(p.id)}>{switching === p.id ? `Switching to ${p.name}…` : `Use ${p.name}`}</Button>)}
        <Button small variant="quiet" disabled={!!switching} onClick={dismiss}>Not now</Button>
      </div>
    </div>
  );
}

// box: the message box the words go into.
// What comes back is for Composer.tsx to place: keyDown (true: the key was dictation's), the mic
// button for the box's foot, the waveform for the foot's gap beside it, what goes under the box
// and the snackbar for over it.
export function useDictate(box: RefObject<MessageInputHandle | null>): { keyDown: (ev: KeyboardEvent<HTMLElement>) => boolean; talk: ReactNode; listening: ReactNode; note: ReactNode; problem: ReactNode } {
  const d = useSyncExternalStore(onDictation, dictation);
  const key = useDictateKey(); // the key as it is now, and whether it's held or tapped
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
  const begin = (by: "key" | "tap" | "button") => {
    const el = box.current;
    at.current = el ? [el.selectionStart, el.selectionEnd] : null;
    void start(by, into, el?.el);
  };

  // Letting go of the key ends a listen it started held, wherever the keyboard is by then; so does
  // the window losing the keyboard, since the key coming up would never be heard. While there's a
  // listen the key is dictation's wherever it's pressed: held, its repeats type nothing; in tap
  // mode the next press ends a listen that a tap or the button started. Esc throws a listen away,
  // and is nothing else's while there is one (it doesn't also close a menu or a pane).
  useEffect(() => {
    const held = () => dictation().state !== "idle" && dictation().by === "key";
    const up = (ev: globalThis.KeyboardEvent) => { if (held() && dictateOver(ev)) void stop(); };
    const away = () => { if (held()) void stop(); };
    const down = (ev: globalThis.KeyboardEvent) => {
      const now = dictation();
      if (ev.key === "Escape" && now.state !== "idle") {
        ev.preventDefault();
        ev.stopPropagation();
        return cancel();
      }
      if (now.state === "idle" || !matches("dictate", ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat || now.by === "key" || dictateMode.get() !== "tap") return;
      if (now.state === "listening") void stop();
      else if (now.state === "asking") cancel();
    };
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", away);
    document.addEventListener("keydown", down, true);
    return () => {
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", away);
      document.removeEventListener("keydown", down, true);
    };
  }, []);

  // The key, pressed in the box with nothing on: it starts a listen, held or tapped as Settings has it.
  const keyDown = (ev: KeyboardEvent<HTMLElement>) => {
    if (!matches("dictate", ev)) return false;
    ev.preventDefault();
    if (!ev.repeat) begin(dictateMode.get() === "tap" ? "tap" : "key");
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
  // How this listen ends: the key held is let go; the key tapped or the button is pressed again.
  const how = `${d.by === "key" ? "Let go" : d.by === "tap" ? `Press ${key.label} again` : "Press the mic again"} to put your words in the box. Esc throws them away.`;
  const talk = (
    <TalkButton title={d.state === "listening" ? how : undefined} listening={d.state === "listening" || d.state === "asking"} busy={d.state === "sending"} off={cant?.line} keys={key.label} tap={key.tap}
      onMouseDown={(ev) => ev.preventDefault() /* the keyboard stays in the box */} onClick={press} />
  );

  // No words to see: the waveform says it's listening, and the mic's tooltip how to end it. A screen reader is told.
  const listening = d.state === "listening" || d.state === "sending"
    ? <><span className="pc-sr" role="status">{d.state === "listening" ? `Listening. ${how}` : "Writing down what you said…"}</span><Wave still={d.state === "sending"} /></>
    : d.state === "asking" ? <span className="pc-sr" role="status">Opening the microphone…</span>
    : undefined;

  const note = d.tell ? (
    <div className="composer-note" role="status">
      {d.where ?? `Your voice goes to ${d.tell} to be turned into text.`} Outpost keeps none of the sound.{" "}
      <LinkButton inherit icon={false} onClick={() => void agree(into, box.current?.el)}>Use the microphone</LinkButton>{" "}
      <LinkButton inherit icon={false} onClick={dismiss}>Not now</LinkButton>
    </div>
  ) : d.setup ? (
    <SetupNote setup={d.setup} onUse={(id) => switchTo(id, into, box.current?.el)} />
  ) : null;

  // What went wrong, floating over the box: its first sentence, then the rest. It goes when it's
  // closed, after ten seconds, or when the mic is tried again (all three are the service's).
  // Nothing heard is no failure, so it's said plainly.
  const line = d.trouble?.line ?? "", cut = line.search(/[.!?]\s/) + 1;
  const what = cut ? line.slice(0, cut) : line, more = cut ? line.slice(cut).trim() : "";
  const problem = d.trouble ? (
    <div className="composer-snack">
      <Toast tone={d.trouble.what === "nothing" ? "info" : "bad"} title={what} life={TROUBLE_MS} onClose={dismiss}>{more}</Toast>
    </div>
  ) : null;

  return { keyDown, talk, listening, note, problem };
}
