// The dictation key, the one shortcut you can change: how a key is read, written and named, which
// keys are refused or cautioned against, and the list's own entry following what's kept.
import { afterEach, beforeEach, expect, test } from "vitest";
import { DICTATE_DEFAULT, SHORTCUTS, VELOCITY_DEFAULT, bindingGlyphs, bindingIs, bindingLabel, bindingOf, captureKeys, dictateKey, dictateLabel, dictateOver, keyTrouble, matches, noteVelocityKey, readBinding, setDictateKey, velocityKey, writeBinding, type KeyLike } from "./shortcuts.ts";
import { dictateMode } from "../stores/prefs.store.ts";

const k = (key: string, code: string, held: Partial<KeyLike> = {}): KeyLike => ({ key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: document.body, ...held });
const SPACE = k(" ", "Space", { ctrlKey: true, shiftKey: true });

beforeEach(() => localStorage.clear());
afterEach(() => { captureKeys(false); localStorage.clear(); });

test("the default is Ctrl+Shift+Space, on a Mac and on Linux alike", () => {
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
  expect(dictateLabel(true)).toBe("Ctrl+Shift+Space");
  expect(dictateLabel(false)).toBe("Ctrl+Shift+Space");
  expect(matches("dictate", SPACE, true)).toBe(true);
  expect(matches("dictate", SPACE, false)).toBe(true);
  expect(matches("dictate", k(" ", "Space", { ctrlKey: true }))).toBe(false);                               // with exactly what it holds
  expect(matches("dictate", k(" ", "Space", { ctrlKey: true, shiftKey: true, altKey: true }))).toBe(false);
});

test("a key press is read as a binding once more than Ctrl, Shift, Alt or ⌘ is down", () => {
  expect(bindingOf(k("Control", "ControlLeft", { ctrlKey: true }))).toBeNull();
  expect(bindingOf(k("Shift", "ShiftRight", { ctrlKey: true, shiftKey: true }))).toBeNull();
  expect(bindingOf(k("Meta", "MetaLeft", { metaKey: true }))).toBeNull();
  expect(bindingOf(k("Process", ""))).toBeNull(); // an input method's key has no place on the keyboard
  expect(bindingOf(k("v", "KeyV", { ctrlKey: true }))).toEqual({ code: "KeyV", ctrl: true });
  expect(bindingOf(k("D", "KeyD", { metaKey: true, shiftKey: true }))).toEqual({ code: "KeyD", shift: true, meta: true });
});

test("a binding is kept as a line and read back, and a line that isn't one is nothing", () => {
  const b = { code: "KeyD", ctrl: true, alt: true };
  expect(writeBinding(b)).toBe("ctrl+alt+KeyD");
  expect(readBinding("ctrl+alt+KeyD")).toEqual(b);
  expect(readBinding(writeBinding(DICTATE_DEFAULT))).toEqual(DICTATE_DEFAULT);
  expect(readBinding("F8")).toEqual({ code: "F8" });
  for (const bad of ["", null, "ctrl+", "hyper+KeyD", "ctrl+ctrl+KeyD", "ctrl+ShiftLeft", "<script>"]) expect(readBinding(bad)).toBeNull();
});

test("it's written the way the sheet writes keys: names joined by +, ⌘ on a Mac", () => {
  expect(bindingLabel({ code: "KeyV", ctrl: true }, true)).toBe("Ctrl+V");
  expect(bindingLabel({ code: "KeyD", alt: true, shift: true }, true)).toBe("Option+Shift+D");
  expect(bindingLabel({ code: "KeyD", alt: true, shift: true }, false)).toBe("Alt+Shift+D");
  expect(bindingLabel({ code: "KeyD", meta: true }, true)).toBe("⌘D");
  expect(bindingLabel({ code: "KeyD", meta: true, shift: true }, true)).toBe("Shift+⌘D");
  expect(bindingLabel({ code: "KeyD", meta: true }, false)).toBe("Super+D");
  expect(bindingLabel({ code: "Backquote", ctrl: true, alt: true }, false)).toBe("Ctrl+Alt+`");
  expect(bindingLabel({ code: "Digit1", ctrl: true }, false)).toBe("Ctrl+1");
  expect(bindingLabel({ code: "F8" }, false)).toBe("F8");
});

test("a bare character is refused: a key by itself, or with only Shift", () => {
  expect(keyTrouble({ code: "KeyD" }, false).refuse).toBe("D by itself is a key you type with. Hold Ctrl or Alt with it.");
  expect(keyTrouble({ code: "KeyD", shift: true }, true).refuse).toBe("Shift+D by itself is a key you type with. Hold Ctrl, Option or ⌘ with it.");
  expect(keyTrouble({ code: "Space" }, false).refuse).toMatch(/^Space by itself/);
  expect(keyTrouble({ code: "Tab" }, false).refuse).toMatch(/^Tab by itself/);
  expect(keyTrouble({ code: "ArrowUp" }, false).refuse).toMatch(/by itself/);
  // A function key types nothing, so it can stand alone.
  expect(keyTrouble({ code: "F8" }, false)).toEqual({});
});

test("Esc and Enter are refused whatever is held with them", () => {
  expect(keyTrouble({ code: "Escape", ctrl: true }, false).refuse).toMatch(/Esc throws a listen away/);
  expect(keyTrouble({ code: "Enter", ctrl: true }, false).refuse).toMatch(/Enter sends your message/);
  expect(keyTrouble({ code: "Enter", meta: true }, true).refuse).toMatch(/Enter sends your message/);
});

test("a key the app already uses is refused, by what it is on this computer", () => {
  // Bold is Ctrl+B on Linux and ⌘B on a Mac: each is refused where it's bold, and free where it isn't.
  expect(keyTrouble({ code: "KeyB", ctrl: true }, false).refuse).toBe("Ctrl+B is already a shortcut here: Bold.");
  expect(keyTrouble({ code: "KeyB", meta: true }, true).refuse).toBe("⌘B is already a shortcut here: Bold.");
  expect(keyTrouble({ code: "KeyB", ctrl: true }, true).refuse).toBeUndefined();
  expect(keyTrouble({ code: "KeyK", meta: true }, true).refuse).toBe("⌘K is already a shortcut here: Go to anything, or run a command.");
  expect(keyTrouble({ code: "KeyA", ctrl: true, shift: true }, true).refuse).toMatch(/Ctrl\+Shift\+A is already a shortcut here: Go to the next decision/);
  expect(keyTrouble({ code: "Backquote", ctrl: true }, false).refuse).toMatch(/Show or hide the terminal/);
  expect(keyTrouble({ code: "KeyZ", ctrl: true, shift: true }, false).refuse).toMatch(/Redo/);
  // By the letter the key gives, wherever the layout puts it: the key at Q's place that types "b".
  expect(keyTrouble({ code: "KeyQ", ctrl: true }, false, "b").refuse).toMatch(/Bold/);
  // Every fixed shortcut a handler listens for is refused as it's pressed here.
  expect(keyTrouble(DICTATE_DEFAULT, true)).toEqual({});
  expect(keyTrouble(DICTATE_DEFAULT, false)).toEqual({});
});

test("a key the system or the browser is known to take is cautioned against, not refused", () => {
  // Ctrl+V is paste on Linux; on a Mac nothing is known to take it.
  const linux = keyTrouble({ code: "KeyV", ctrl: true }, false);
  expect(linux.refuse).toBeUndefined();
  expect(linux.warn).toBe("Ctrl+V is Linux's or the browser's key for paste. Set here, it may never reach Outpost, or it stops doing that in the message box.");
  expect(keyTrouble({ code: "KeyV", ctrl: true }, true)).toEqual({});
  expect(keyTrouble({ code: "KeyV", meta: true }, true).warn).toMatch(/^⌘V is macOS's or the browser's key for paste\./);
  expect(keyTrouble({ code: "KeyT", ctrl: true, shift: true }, false).warn).toMatch(/reopen a closed tab/);
  expect(keyTrouble({ code: "KeyT", shift: true, meta: true }, true).warn).toMatch(/reopen a closed tab/);
  expect(keyTrouble({ code: "Space", meta: true }, true).warn).toMatch(/Spotlight/);
  expect(keyTrouble({ code: "Space", ctrl: true }, true).warn).toMatch(/switch keyboards/);
  expect(keyTrouble({ code: "F5" }, false).warn).toMatch(/reload/);
  expect(keyTrouble({ code: "KeyD", meta: true }, false).warn).toMatch(/Super key is usually the desktop's own/);
  expect(keyTrouble({ code: "KeyD", alt: true }, true).warn).toMatch(/Option with a key types a character/);
  expect(keyTrouble({ code: "KeyD", alt: true }, false)).toEqual({});
});

test("a key you set is the dictation key: the list's entry, its label and the letting go all follow", () => {
  setDictateKey({ code: "KeyD", ctrl: true, alt: true });
  expect(localStorage.getItem("camp-dictate-key")).toBe("ctrl+alt+KeyD");
  expect(dictateKey()).toEqual({ code: "KeyD", ctrl: true, alt: true });
  expect(dictateLabel(false)).toBe("Ctrl+Alt+D");
  expect(SHORTCUTS.find((s) => s.id === "dictate")!.keys(false)).toEqual(["Ctrl+Alt+D"]);
  expect(SHORTCUTS.find((s) => s.id === "dictate")!.keys(true)).toEqual(["Ctrl+Option+D"]);
  expect(matches("dictate", k("d", "KeyD", { ctrlKey: true, altKey: true }))).toBe(true);
  expect(matches("dictate", SPACE)).toBe(false); // the old key is no longer it
  // A hold is over when any part of it comes up, and only a part of it.
  expect(dictateOver({ key: "d", code: "KeyD" })).toBe(true);
  expect(dictateOver({ key: "Control", code: "ControlLeft" })).toBe(true);
  expect(dictateOver({ key: "Alt", code: "AltLeft" })).toBe(true);
  expect(dictateOver({ key: "Shift", code: "ShiftLeft" })).toBe(false);
  expect(dictateOver({ key: " ", code: "Space" })).toBe(false);
});

test("back to the default forgets what was kept", () => {
  setDictateKey({ code: "KeyD", ctrl: true, alt: true });
  setDictateKey(null);
  expect(localStorage.getItem("camp-dictate-key")).toBeNull();
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
  expect(matches("dictate", SPACE)).toBe(true);
  // Setting the default itself keeps nothing either.
  setDictateKey({ ...DICTATE_DEFAULT });
  expect(localStorage.getItem("camp-dictate-key")).toBeNull();
});

test("a kept key that isn't one, or that the app uses, is passed over for the default", () => {
  localStorage.setItem("camp-dictate-key", "nonsense+KeyD");
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
  localStorage.setItem("camp-dictate-key", "ctrl+KeyB"); // bold, on Linux
  expect(dictateKey(false)).toEqual(DICTATE_DEFAULT);
  expect(dictateKey(true)).toEqual({ code: "KeyB", ctrl: true }); // free on a Mac
  localStorage.setItem("camp-dictate-key", "KeyD");
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
});

test("with ⌘ in the key, ⌘ coming up ends the hold (macOS never says the other key came up)", () => {
  setDictateKey({ code: "KeyD", meta: true, shift: true });
  expect(bindingIs(dictateKey(), k("D", "KeyD", { metaKey: true, shiftKey: true }))).toBe(true);
  expect(dictateOver({ key: "Meta", code: "MetaLeft" })).toBe(true);
});

test("while Settings waits for a new key, no key is a shortcut", () => {
  const palette = k("k", "KeyK", { metaKey: true });
  expect(matches("palette", palette, true)).toBe(true);
  captureKeys(true);
  expect(matches("palette", palette, true)).toBe(false);
  expect(matches("dictate", SPACE)).toBe(false);
  captureKeys(false);
  expect(matches("palette", palette, true)).toBe(true);
});

test("what the sheet says the key does follows hold or tap", () => {
  const does = () => SHORTCUTS.find((s) => s.id === "dictate")!.does;
  expect(does()).toMatch(/^Dictate: hold it and talk, let go and your words go in at the cursor/);
  dictateMode.set("tap");
  expect(does()).toMatch(/^Dictate: press it and talk, press it again and your words go in at the cursor/);
});

// ---------- Velocity's talk key ----------

test("Velocity's talk key is the outpost's: the default until it's told, on the sheet, and a shortcut while it's that", () => {
  noteVelocityKey(null);
  expect(velocityKey()).toEqual(VELOCITY_DEFAULT);
  const row = SHORTCUTS.find((s) => s.id === "velocity")!;
  expect(row.group).toBe("Anywhere");
  expect(row.keys(false)).toEqual(["Ctrl+Alt+Space"]);
  expect(row.keys(true)).toEqual(["Ctrl+Option+Space"]);
  const talk = { key: " ", code: "Space", ctrlKey: true, altKey: true, shiftKey: false, metaKey: false, target: document.body };
  expect(matches("velocity", talk, false)).toBe(true);
  noteVelocityKey({ code: "F9" });
  expect(row.keys(false)).toEqual(["F9"]);
  expect(matches("velocity", talk, false)).toBe(false);
  noteVelocityKey(null);
});

test("the dictation key and Velocity's talk key can't be set to each other, either way", () => {
  noteVelocityKey(null);
  setDictateKey(null);
  // Velocity's can't be dictation's, whether that's the default or one you set.
  expect(keyTrouble(DICTATE_DEFAULT, false, undefined, "velocity").refuse).toBe("Ctrl+Shift+Space is the dictation key. Choose another, or change that one first.");
  setDictateKey({ code: "KeyD", ctrl: true, alt: true });
  expect(keyTrouble({ code: "KeyD", ctrl: true, alt: true }, false, undefined, "velocity").refuse).toContain("is the dictation key");
  expect(keyTrouble(DICTATE_DEFAULT, false, undefined, "velocity").refuse).toBeUndefined();
  // Dictation's can't be Velocity's, the default or one the outpost has.
  expect(keyTrouble(VELOCITY_DEFAULT, false).refuse).toBe("Ctrl+Alt+Space is Velocity's talk key. Choose another, or change that one first.");
  noteVelocityKey({ code: "F9" });
  expect(keyTrouble({ code: "F9" }, false).refuse).toContain("is Velocity's talk key");
  expect(keyTrouble(VELOCITY_DEFAULT, false).refuse).toBeUndefined();
  // A kept dictation key that has since become Velocity's is passed over for the default.
  noteVelocityKey({ code: "KeyD", ctrl: true, alt: true });
  expect(dictateKey()).toEqual(DICTATE_DEFAULT);
  noteVelocityKey(null);
  setDictateKey(null);
});

test("on a Mac, Ctrl+Option+Space is warned of (macOS's input menu), and it can still be set", () => {
  noteVelocityKey({ code: "F9" });
  const mac = keyTrouble(VELOCITY_DEFAULT, true, undefined, "velocity");
  expect(mac.refuse).toBeUndefined();
  expect(mac.warn).toBe("Ctrl+Option+Space is macOS's or the browser's key for the next keyboard in the Input menu, when macOS has more than one. Set here, it may never reach Outpost, or it stops doing that in the message box.");
  expect(keyTrouble(VELOCITY_DEFAULT, false, undefined, "velocity").warn).toBeUndefined();
  // Esc and Enter are never Velocity's.
  expect(keyTrouble({ code: "Escape", ctrl: true }, false, undefined, "velocity").refuse).toBe("Esc cancels what Velocity is doing, so it can't be what starts it.");
  expect(keyTrouble({ code: "Enter", ctrl: true }, false, undefined, "velocity").refuse).toBe("Enter sends your message, so it can't be Velocity's talk key.");
  noteVelocityKey(null);
});

test("Velocity's key as a Mac marks it, on its button and in its bar; in words elsewhere", () => {
  expect(bindingGlyphs({ code: "Space", ctrl: true, alt: true }, true)).toBe("⌃⌥Space");
  expect(bindingGlyphs({ code: "KeyD", alt: true, shift: true, meta: true }, true)).toBe("⌥⇧⌘D");
  expect(bindingGlyphs({ code: "Space", ctrl: true, alt: true }, false)).toBe("Ctrl+Alt+Space");
});
