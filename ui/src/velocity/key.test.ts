// The talk key, page-wide: a hold starts on Ctrl+Alt+Space wherever the keyboard is and ends on
// any of its keys coming up (in each order) or the window losing the keyboard; its repeats reach
// nothing else; after a hold ends on Ctrl or Alt, the still-held Space types nothing until it
// comes up; dictation's key and Velocity's never start each other.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DICTATE_DEFAULT, dictateKey, holdEnded, noteVelocityKey, swallowingNow } from "../config/shortcuts.ts";
import { talkKey } from "./key.ts";

const press = (init: KeyboardEventInit, on: EventTarget = document.body) => {
  const ev = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  on.dispatchEvent(ev);
  return ev;
};
const lift = (init: KeyboardEventInit, on: EventTarget = document.body) => {
  const ev = new KeyboardEvent("keyup", { bubbles: true, cancelable: true, ...init });
  on.dispatchEvent(ev);
  return ev;
};
const TALK = { code: "Space", key: " ", ctrlKey: true, altKey: true };
const DICTATE = { code: "Space", key: " ", ctrlKey: true, shiftKey: true };

let off: () => void = () => {};
let down = vi.fn(), up = vi.fn();
let field: HTMLTextAreaElement;
let fieldHeard: KeyboardEvent[];
beforeEach(() => {
  noteVelocityKey(null);
  down = vi.fn(); up = vi.fn();
  field = document.createElement("textarea");
  document.body.appendChild(field);
  fieldHeard = [];
  field.addEventListener("keydown", (ev) => fieldHeard.push(ev));
});
afterEach(() => {
  off();
  off = () => {};
  lift({ code: "Space", key: " " }); // whatever is still being swallowed is let go
  document.body.innerHTML = "";
});

test("held anywhere, the key starts one hold; its repeats reach nothing else", () => {
  off = talkKey({ down, up });
  const first = press(TALK, field);
  expect(down).toHaveBeenCalledTimes(1);
  expect(first.defaultPrevented).toBe(true);
  for (let i = 0; i < 5; i++) expect(press({ ...TALK, repeat: true }, field).defaultPrevented).toBe(true);
  expect(down).toHaveBeenCalledTimes(1);
  expect(fieldHeard).toHaveLength(0); // the field (or xterm) never saw it
});

for (const [first, ev] of [["Space", { code: "Space", key: " " }], ["Ctrl", { code: "ControlLeft", key: "Control" }], ["Alt", { code: "AltLeft", key: "Alt" }]] as const) {
  test(`letting go of ${first} first ends the hold`, () => {
    off = talkKey({ down, up });
    press(TALK);
    expect(up).not.toHaveBeenCalled();
    lift(ev);
    expect(up).toHaveBeenCalledTimes(1);
    // The other two coming up after are nothing more.
    lift({ code: "ControlLeft", key: "Control" });
    lift({ code: "AltLeft", key: "Alt" });
    expect(up).toHaveBeenCalledTimes(1);
  });
}

test("the window losing the keyboard ends a hold, and swallows nothing after", () => {
  off = talkKey({ down, up });
  press(TALK);
  window.dispatchEvent(new Event("blur"));
  expect(up).toHaveBeenCalledTimes(1);
  expect(swallowingNow()).toBeNull();
  expect(press({ code: "Space", key: " " }, field).defaultPrevented).toBe(false); // Space types again
});

test("let go of Ctrl first, and the held Space types nothing until it comes up itself", () => {
  off = talkKey({ down, up });
  press(TALK, field);
  lift({ code: "ControlLeft", key: "Control" }, field);
  expect(up).toHaveBeenCalledTimes(1);
  // Space still down: it repeats as Alt+Space, then plain Space once Alt is up too.
  expect(press({ code: "Space", key: " ", altKey: true, repeat: true }, field).defaultPrevented).toBe(true);
  lift({ code: "AltLeft", key: "Alt" }, field);
  expect(press({ code: "Space", key: " ", repeat: true }, field).defaultPrevented).toBe(true);
  expect(fieldHeard).toHaveLength(0);
  lift({ code: "Space", key: " " }, field);
  expect(press({ code: "Space", key: " " }, field).defaultPrevented).toBe(false);
  expect(fieldHeard).toHaveLength(1);
  expect(down).toHaveBeenCalledTimes(1); // none of that started another
});

test("let go of Space first, and nothing is swallowed after", () => {
  off = talkKey({ down, up });
  press(TALK);
  lift({ code: "Space", key: " " });
  expect(swallowingNow()).toBeNull();
});

test("dictation's key starts no hold of Velocity's, and the talk key isn't dictation's", () => {
  off = talkKey({ down, up });
  const d = press(DICTATE, field);
  expect(down).not.toHaveBeenCalled();
  expect(d.defaultPrevented).toBe(false);
  expect(fieldHeard).toHaveLength(1); // the message box gets it, to start dictation there
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
  press(TALK, field);
  expect(fieldHeard).toHaveLength(1); // and never the talk key
});

test("while dictation's own listen is on, the talk key starts nothing (and still reaches nothing else)", () => {
  off = talkKey({ down, up, busy: () => true });
  expect(press(TALK, field).defaultPrevented).toBe(true);
  expect(down).not.toHaveBeenCalled();
  expect(fieldHeard).toHaveLength(0);
});

test("not listening (Velocity off): the key is no one's, and reaches the field", () => {
  press(TALK, field);
  expect(down).not.toHaveBeenCalled();
  expect(fieldHeard).toHaveLength(1);
});

test("a changed talk key is the one held", () => {
  noteVelocityKey({ code: "KeyV", ctrl: true, alt: true });
  off = talkKey({ down, up });
  press(TALK);
  expect(down).not.toHaveBeenCalled();
  press({ code: "KeyV", key: "v", ctrlKey: true, altKey: true });
  expect(down).toHaveBeenCalledTimes(1);
  lift({ code: "KeyV", key: "v" });
  expect(up).toHaveBeenCalledTimes(1);
});

test("dictation's hold has the same fix: ended on Ctrl, its Shift+Space repeats type nothing", () => {
  holdEnded({ code: "ControlLeft" }, DICTATE_DEFAULT);
  expect(press({ code: "Space", key: " ", shiftKey: true, repeat: true }, field).defaultPrevented).toBe(true);
  expect(fieldHeard).toHaveLength(0);
  lift({ code: "Space", key: " " });
  expect(swallowingNow()).toBeNull();
});
