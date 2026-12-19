// Velocity's talk key, page-wide: held anywhere (Orbit, Settings, the terminal, a field with the
// keyboard), it starts a hold, and letting go of any part of it ends one. It's listened for on the
// document in the capture phase, before anything else on the page hears it, and taken there, so
// the terminal (xterm) and a focused field never see it, held or repeating.
//
// A hold ends when Space, Ctrl or Alt comes up, whichever finger lets go first, or when the window
// loses the keyboard (the key coming up would never be heard). The key itself may still be down
// then, repeating: shortcuts.ts swallows it until it comes up (holdEnded), as it does for dictation's.
//
// Listened for only while Velocity is on: talkKey() is called when it comes on and its answer when
// it goes off. Dictation's key (Ctrl+Shift+Space) is a different key: neither starts the other,
// and while dictation's own listen is on (busy) the talk key starts nothing.

import { dictateOver, holdEnded, matches, velocityKey } from "../config/shortcuts.ts";

export type TalkKeyHands = {
  down: () => void;       // the key came down: start a hold
  up: () => void;         // any part of it came up, or the window lost the keyboard: the hold is over
  busy?: () => boolean;   // something else is listening (dictation's own listen): start nothing
};

export function talkKey(h: TalkKeyHands): () => void {
  let holding = false;
  const over = (ev: KeyboardEvent | null) => {
    if (!holding) return;
    holding = false;
    if (ev) holdEnded(ev, velocityKey()); // (gone from the window, no key is still down when it's back)
    h.up();
  };
  const down = (ev: KeyboardEvent) => {
    const key = velocityKey();
    if (holding) {
      // Held: its repeats, and the key on its own as the modifiers change, are nothing else's.
      if (ev.code === key.code) { ev.preventDefault(); ev.stopPropagation(); }
      return;
    }
    if (!matches("velocity", ev)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.repeat || h.busy?.()) return;
    holding = true;
    h.down();
  };
  const up = (ev: KeyboardEvent) => { if (holding && dictateOver(ev, velocityKey())) over(ev); };
  const away = () => over(null);
  document.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("blur", away);
  return () => {
    document.removeEventListener("keydown", down, true);
    window.removeEventListener("keyup", up, true);
    window.removeEventListener("blur", away);
    holding = false;
  };
}
