// Every keyboard shortcut, in one list: the shortcut sheet (? or "Keyboard shortcuts" in the
// palette) is drawn from it, and the key handlers ask it whether a key is theirs (matches()), so
// the sheet can't say one thing while the keys do another.
//
// Two of them are yours to change: the dictation key (Settings → Voice), kept in this browser, and
// Velocity's talk key (Settings → Velocity), kept by the outpost and told to this module by
// services/velocity.service.ts. Neither can be set to the other. The rest are fixed.

import { KEYS_HELD } from "../hooks/useModal.ts";
import { dictateKeyKept, dictateMode } from "../stores/prefs.store.ts";

export type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"> & { target?: EventTarget | null };
export type ShortcutGroup = "Anywhere" | "In the message box";
export type Shortcut = {
  id: string;
  group: ShortcutGroup;
  does: string;                                   // (the dictation key's is read each time: it follows hold or tap)
  keys: (mac: boolean) => string[];               // each way to press it, as it's written on the sheet
  match?: (ev: KeyLike, mac: boolean) => boolean; // for the ones a handler here listens for
};

export const onMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");
// ⌘ on a Mac, Ctrl elsewhere, and not the other one.
export const modKey = (ev: KeyLike, mac: boolean) => (mac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey);
const mod = (mac: boolean, key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`);
const modShift = (mac: boolean, key: string) => (mac ? `⌘⇧${key}` : `Ctrl+Shift+${key}`);
const ctrlShift = (ev: KeyLike, code: string) => ev.ctrlKey && ev.shiftKey && !ev.metaKey && !ev.altKey && ev.code === code;
// Plain mod+letter (no Shift, no Alt), by the letter typed.
const modLetter = (letter: string, shift = false) => (ev: KeyLike, mac: boolean) => modKey(ev, mac) && !ev.altKey && ev.shiftKey === shift && ev.key.toLowerCase() === letter;

// ---------- The dictation key, the one shortcut you can change ----------

// A key with what's held beside it. Ctrl is Ctrl and ⌘ is ⌘ here, on a Mac and on Linux alike
// (the fixed shortcuts' "mod" is ⌘ on one and Ctrl on the other; this one is said outright).
export type Binding = { code: string; ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean };
// Ctrl+Shift+Space: nothing in the app, its desktop menu, macOS or a browser is known to take it.
export const DICTATE_DEFAULT: Binding = { code: "Space", ctrl: true, shift: true };

// Ctrl+Alt+Space: Velocity's, kept by the outpost (stores/velocity.store.ts, TALK_KEY) and set in Settings → Velocity.
export const VELOCITY_DEFAULT: Binding = { code: "Space", ctrl: true, alt: true };

const HELD = ["ctrl", "alt", "shift", "meta"] as const;
const MODIFIER = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$|^(AltGraph|CapsLock|Fn|FnLock|NumLock|ScrollLock)$/;
const tidy = (b: Binding): Binding => ({ code: b.code, ...(b.ctrl && { ctrl: true }), ...(b.alt && { alt: true }), ...(b.shift && { shift: true }), ...(b.meta && { meta: true }) });
export const sameBinding = (a: Binding, b: Binding) => a.code === b.code && HELD.every((h) => !!a[h] === !!b[h]);
// As it's kept (prefs.store.ts) and looked up below: ctrl+shift+Space.
export const writeBinding = (b: Binding) => [...HELD.filter((h) => b[h]), b.code].join("+");
export function readBinding(kept: string | null | undefined): Binding | null {
  const parts = String(kept ?? "").split("+"), code = parts.pop() ?? "";
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(code) || MODIFIER.test(code)) return null;
  if (parts.some((h, i) => !(HELD as readonly string[]).includes(h) || parts.indexOf(h) !== i)) return null;
  return tidy({ code, ...Object.fromEntries(parts.map((h) => [h, true])) });
}

// The key that came down, as a binding. Null while only Ctrl, Shift, Alt or ⌘ is down, and for a
// key the keyboard gives no place for (one an input method is composing with).
export function bindingOf(ev: KeyLike): Binding | null {
  if (!ev.code || ev.code === "Unidentified" || MODIFIER.test(ev.code) || MODIFIER.test(ev.key)) return null;
  return tidy({ code: ev.code, ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey, meta: ev.metaKey });
}
// Whether this key press is that binding: its key, with exactly what it holds.
export const bindingIs = (b: Binding, ev: KeyLike) => ev.code === b.code && ev.ctrlKey === !!b.ctrl && ev.altKey === !!b.alt && ev.shiftKey === !!b.shift && ev.metaKey === !!b.meta;

// A key's place on the keyboard, as it's written: KeyV is V, Backquote is `.
const NAMES: Record<string, string> = {
  Space: "Space", Enter: "Enter", NumpadEnter: "Numpad Enter", Tab: "Tab", Escape: "Esc", Backspace: "Backspace", Delete: "Delete",
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", PageUp: "Page Up", PageDown: "Page Down",
  Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
};
const keyName = (code: string) => NAMES[code] ?? code.replace(/^Key(?=[A-Z]$)/, "").replace(/^Digit(?=\d$)/, "").replace(/^Numpad(?=.)/, "Numpad ");
// As it's written on the sheet, the mic button and in Settings: Ctrl+Shift+Space, ⌘D on a Mac.
export function bindingLabel(b: Binding, mac = onMac()): string {
  const held = [b.ctrl && "Ctrl", b.alt && (mac ? "Option" : "Alt"), b.shift && "Shift", b.meta && !mac && "Super"].filter(Boolean);
  return [...held, (b.meta && mac ? "⌘" : "") + keyName(b.code)].join("+");
}
// As it's written where there's little room (Velocity's button in the top bar): ⌃⌥Space on a Mac,
// as the keys are marked there, and as above elsewhere (Ctrl+Alt+Space).
export function bindingGlyphs(b: Binding, mac = onMac()): string {
  if (!mac) return bindingLabel(b, mac);
  return [b.ctrl && "⌃", b.alt && "⌥", b.shift && "⇧", b.meta && "⌘"].filter(Boolean).join("") + keyName(b.code);
}

// The binding as a key press, to ask the fixed shortcuts whether it's one of theirs. typed: the
// character the key gave when it was pressed (they go by the letter, wherever the layout puts it).
function pressOf(b: Binding, typed?: string): KeyLike {
  const name = keyName(b.code);
  const key = typed ?? (b.code === "Space" ? " " : /^[A-Z]$/.test(name) && !b.shift ? name.toLowerCase() : name);
  return { key, code: b.code, ctrlKey: !!b.ctrl, altKey: !!b.alt, shiftKey: !!b.shift, metaKey: !!b.meta, target: null };
}

// What the system or the browser is known to do with a key, by how it's kept (writeBinding). A key
// here can still be set: the page may never hear it, or it stops doing this in the message box.
const SAME: Record<string, string> = { KeyV: "paste", KeyC: "copy", KeyX: "cut", KeyA: "select all", KeyW: "close the tab or window", KeyT: "a new tab", KeyN: "a new window", KeyR: "reload",
  KeyQ: "quit", KeyL: "the address bar", KeyF: "find", KeyG: "find next", KeyS: "save", KeyM: "minimize", Digit0: "reset the zoom", Minus: "zoom out", Equal: "zoom in" };
const WITH_SHIFT: Record<string, string> = { KeyV: "paste without formatting", KeyT: "reopen a closed tab", KeyN: "a private window", KeyR: "reload from scratch", KeyG: "find the one before", KeyW: "close the window" };
const taken = (mod: "ctrl" | "meta") => Object.fromEntries([
  ...Object.entries(SAME).map(([k, v]) => [`${mod}+${k}`, v]),
  ...Object.entries(WITH_SHIFT).map(([k, v]) => [`${mod === "ctrl" ? "ctrl+shift" : "shift+meta"}+${k}`, v]),
]);
const TAKEN_LINUX: Record<string, string> = {
  ...taken("ctrl"), "ctrl+shift+KeyI": "the developer tools", "ctrl+shift+KeyC": "copy in a terminal, and inspect in a browser", "ctrl+Tab": "the next tab", "ctrl+shift+Tab": "the tab before",
  "alt+Tab": "switch windows", "alt+shift+Tab": "switch windows", "alt+F4": "close the window", "alt+Space": "the window's menu", "alt+ArrowLeft": "back", "alt+ArrowRight": "forward",
  "ctrl+alt+KeyT": "open a terminal", "ctrl+alt+KeyL": "lock the screen", "ctrl+alt+Delete": "log out", "F1": "help", "F5": "reload", "F11": "full screen", "F12": "the developer tools",
};
const TAKEN_MAC: Record<string, string> = {
  ...taken("meta"), "meta+KeyH": "hide the app", "meta+Space": "Spotlight", "meta+Tab": "switch apps", "meta+Backquote": "the app's next window", "meta+Comma": "the app's settings",
  "alt+meta+KeyI": "the developer tools", "alt+meta+KeyH": "hide the other apps", "alt+meta+Escape": "force an app to quit", "shift+meta+Digit3": "a screenshot", "shift+meta+Digit4": "a screenshot", "shift+meta+Digit5": "a screenshot",
  "ctrl+Space": "switch keyboards, when macOS has more than one", "ctrl+alt+Space": "the next keyboard in the Input menu, when macOS has more than one", "ctrl+meta+Space": "the emoji picker", "ctrl+meta+KeyF": "full screen", "ctrl+meta+KeyQ": "lock the screen",
  "ctrl+ArrowLeft": "the desktop to the left", "ctrl+ArrowRight": "the desktop to the right", "ctrl+ArrowUp": "the overview of every window", "ctrl+ArrowDown": "the app's windows", "F11": "show the desktop",
};

// The two keys you can set, by their shortcut's id.
export type OwnKey = "dictate" | "velocity";
const OWN_NAME: Record<OwnKey, string> = { dictate: "the dictation key", velocity: "Velocity's talk key" };

// What stands in the way of a key being the dictation key (or, with whose "velocity", Velocity's
// talk key). refuse: it can't be (a key you type with, or one this app already uses, the other of
// the two included). warn: it can, and here is what else is known to take it.
export function keyTrouble(b: Binding, mac = onMac(), typed?: string, whose: OwnKey = "dictate"): { refuse?: string; warn?: string } {
  const label = bindingLabel(b, mac);
  if (b.code === "Escape") return { refuse: whose === "velocity" ? "Esc cancels what Velocity is doing, so it can't be what starts it." : "Esc throws a listen away, so it can't be what starts one." };
  if (b.code === "Enter" || b.code === "NumpadEnter") return { refuse: `Enter sends your message, so it can't be ${OWN_NAME[whose]}.` };
  if (!b.ctrl && !b.alt && !b.meta && !/^F\d{1,2}$/.test(b.code)) return { refuse: `${label} by itself is a key you type with. Hold ${mac ? "Ctrl, Option or ⌘" : "Ctrl or Alt"} with it.` };
  const press = pressOf(b, typed);
  const other: OwnKey = whose === "velocity" ? "dictate" : "velocity";
  if (sameBinding(b, other === "velocity" ? velocityKey() : dictateKey(mac))) return { refuse: `${label} is ${OWN_NAME[other]}. Choose another, or change that one first.` };
  const used = SHORTCUTS.find((s) => s.id !== "dictate" && s.id !== "velocity" && s.match?.(press, mac));
  if (used) return { refuse: `${label} is already a shortcut here: ${used.does.replace(/ \(.*$/, "")}.` };
  const what = (mac ? TAKEN_MAC : TAKEN_LINUX)[writeBinding(b)];
  if (what) return { warn: `${label} is ${mac ? "macOS's or the browser's" : "Linux's or the browser's"} key for ${what}. Set here, it may never reach Outpost, or it stops doing that in the message box.` };
  if (b.meta && !mac) return { warn: "The Super key is usually the desktop's own on Linux, so this may never reach Outpost." };
  if (mac && b.alt && !b.ctrl && !b.meta && keyName(b.code).length === 1) return { warn: `On a Mac, Option with a key types a character. Set here, ${label} won't in the message box.` };
  return {};
}

// The dictation key as it is now: yours if you've set one, else the default. (A kept key the app
// has since taken for itself, Velocity's talk key among them, is passed over.)
let read: { kept: string | null; mac: boolean; key: Binding } | null = null;
export function dictateKey(mac = onMac()): Binding {
  const kept = dictateKeyKept.get();
  if (!read || read.kept !== kept || read.mac !== mac) {
    const yours = readBinding(kept);
    read = { kept, mac, key: yours && !keyTrouble(yours, mac).refuse ? yours : DICTATE_DEFAULT };
  }
  return read.key;
}
export const dictateLabel = (mac = onMac()) => bindingLabel(dictateKey(mac), mac);
// Set it (the caller has asked keyTrouble first), or with nothing, put the default back.
export function setDictateKey(b?: Binding | null): void {
  dictateKeyKept.set(b && !sameBinding(b, DICTATE_DEFAULT) ? writeBinding(b) : null);
}
// For a component that shows the key or what it does: drawn again when either changes.
export function useDictateKey(): { key: Binding; label: string; tap: boolean; changed: boolean } {
  dictateKeyKept.use();
  const tap = dictateMode.use() === "tap", key = dictateKey();
  return { key, label: bindingLabel(key), tap, changed: !sameBinding(key, DICTATE_DEFAULT) };
}

// ---------- Velocity's talk key ----------

// As the outpost has it. The outpost keeps it; the page is told it whenever its state comes
// (services/velocity.service.ts, noteVelocity), and until then it's the default.
let velocityNow: Binding = VELOCITY_DEFAULT;
const velocityWatch = new Set<() => void>();
export const velocityKey = (): Binding => velocityNow;
export const velocityLabel = (mac = onMac()) => bindingLabel(velocityNow, mac);
export const velocityGlyphs = (mac = onMac()) => bindingGlyphs(velocityNow, mac);
export function noteVelocityKey(b: Binding | null | undefined): void {
  const next = b && typeof b.code === "string" ? tidy(b) : VELOCITY_DEFAULT;
  if (sameBinding(next, velocityNow)) return;
  velocityNow = next;
  read = null; // the dictation key is read again: what it may be has changed
  for (const f of velocityWatch) f();
}
export const onVelocityKey = (f: () => void) => { velocityWatch.add(f); return () => { velocityWatch.delete(f); }; };

// A hold is over when any part of the key comes up, whichever finger lets go first. (With ⌘ held,
// macOS never says the other key came up: ⌘ coming up is what ends it.)
// (Velocity's talk key ends the same way: pass it as b.)
export function dictateOver(ev: Pick<KeyboardEvent, "key" | "code">, b: Binding = dictateKey()): boolean {
  return ev.code === b.code || (!!b.ctrl && ev.key === "Control") || (!!b.shift && ev.key === "Shift") || (!!b.alt && ev.key === "Alt") || (!!b.meta && (ev.key === "Meta" || ev.key === "OS"));
}

// A hold that ended on Ctrl, Alt or Shift coming up leaves its key still held, repeating as a key
// of its own: Option+Space types non-breaking spaces on a Mac, Shift+Space types spaces, and Alt+Space
// is GNOME's window menu. So after a hold ends, that key's presses are swallowed until it comes up
// itself (or the window loses the keyboard). Both held keys use it: dictation's and Velocity's.
// ended: the key coming up that ended the hold. Nothing is swallowed when it was the key itself.
let swallowing: string | null = null;
const swallow = (ev: KeyboardEvent) => { if (swallowing && ev.code === swallowing) { ev.preventDefault(); ev.stopPropagation(); } };
const swallowed = (ev: KeyboardEvent) => { if (ev.code === swallowing) unswallow(); };
function unswallow() {
  swallowing = null;
  document.removeEventListener("keydown", swallow, true);
  window.removeEventListener("keyup", swallowed, true);
  window.removeEventListener("blur", unswallow);
}
export function holdEnded(ended: Pick<KeyboardEvent, "code"> | null, b: Binding): void {
  if (typeof document === "undefined" || (ended && ended.code === b.code)) return;
  if (!swallowing) {
    document.addEventListener("keydown", swallow, true);
    window.addEventListener("keyup", swallowed, true);
    window.addEventListener("blur", unswallow);
  }
  swallowing = b.code;
}
// (For tests: whether a key is being swallowed now.)
export const swallowingNow = () => swallowing;

// While Settings waits for a new key, no key is a shortcut: what's pressed is the key being set.
let capturing = false;
export const captureKeys = (on: boolean) => { capturing = on; };

// A box you type in that isn't a field: the message box. (Its contenteditable is "plaintext-only"
// where the browser has that, "true" elsewhere.)
const EDITABLE = "[contenteditable]:not([contenteditable='false'])";
// Typing somewhere: a key there is a character, not a shortcut. (So it is while a view that will
// take the keyboard is on its way: KEYS_HELD.)
export function typingIn(target: EventTarget | null | undefined): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(`.xterm, ${EDITABLE}, textarea, select, ${KEYS_HELD}`)) return true;
  if (target instanceof HTMLInputElement) return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(target.type);
  return false;
}

// Text is selected in the message box the key was pressed in.
export function selectedIn(target: EventTarget | null | undefined): boolean {
  if (!(target instanceof Element) || typeof getSelection !== "function") return false;
  const box = target.closest(EDITABLE), sel = getSelection();
  return !!box && !!sel && !sel.isCollapsed && box.contains(sel.anchorNode);
}
// ⌘K is two things, and one key press is only ever one of them: with text selected in the message
// box it makes that text a link; anywhere else, or with nothing selected, it opens the palette.
const linkKey = (ev: KeyLike, mac: boolean) => modLetter("k")(ev, mac) && selectedIn(ev.target);

export const SHORTCUTS: Shortcut[] = [
  // ---- Anywhere on the page (App.tsx listens for these)
  { id: "palette", group: "Anywhere", does: "Go to anything, or run a command (the palette)", keys: (m) => [mod(m, "K"), mod(m, "P")],
    // Ctrl+K in the terminal pane is the shell's (cut to the end of the line).
    match: (ev, m) => modKey(ev, m) && !ev.shiftKey && !ev.altKey && (ev.code === "KeyP" || (ev.code === "KeyK" && !linkKey(ev, m) && (m || !(ev.target instanceof Element && ev.target.closest(".xterm"))))) },
  { id: "shortcuts", group: "Anywhere", does: "This list of shortcuts", keys: () => ["?"],
    match: (ev) => ev.key === "?" && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !typingIn(ev.target) },
  { id: "next", group: "Anywhere", does: "Go to the next decision waiting on you", keys: () => ["Ctrl+Shift+A"], match: (ev) => ctrlShift(ev, "KeyA") },
  { id: "terminal", group: "Anywhere", does: "Show or hide the terminal", keys: () => ["Ctrl+`"],
    match: (ev) => ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.code === "Backquote" },
  { id: "files", group: "Anywhere", does: "Show or hide the files (when a folder is attached)", keys: () => ["Ctrl+Shift+E"], match: (ev) => ctrlShift(ev, "KeyE") },
  { id: "close", group: "Anywhere", does: "Close a menu, dialog or panel", keys: () => ["Esc"] },
  // (Its listener is the Velocity view's, and only while Velocity is on.)
  { id: "velocity", group: "Anywhere", does: "Velocity, while it's on: hold it and say what you want, let go and it's done", keys: (m) => [velocityLabel(m)],
    match: (ev) => bindingIs(velocityNow, ev) },

  // ---- In the message box (Composer.tsx and MessageInput.tsx)
  { id: "send", group: "In the message box", does: "Send", keys: () => ["Enter"] },
  { id: "newline", group: "In the message box", does: "A new line", keys: () => ["Shift+Enter"] },
  { id: "send-code", group: "In the message box", does: "Send from inside a code block (where Enter is a new line)", keys: (m) => [mod(m, "Enter")] },
  { id: "recall-back", group: "In the message box", does: "Bring back your last message in this conversation, then the one before", keys: () => ["↑"],
    match: (ev) => ev.key === "ArrowUp" && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey },
  { id: "recall-on", group: "In the message box", does: "Forward again, back to an empty box", keys: () => ["↓"],
    match: (ev) => ev.key === "ArrowDown" && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey },
  { id: "mention", group: "In the message box", does: "Bring someone in, or point at a file", keys: () => ["@"] },
  { id: "commands", group: "In the message box", does: "A command, at the start of a message", keys: () => ["/"] },
  { id: "bold", group: "In the message box", does: "Bold", keys: (m) => [mod(m, "B")], match: modLetter("b") },
  { id: "italic", group: "In the message box", does: "Italic", keys: (m) => [mod(m, "I")], match: modLetter("i") },
  { id: "code", group: "In the message box", does: "Code", keys: (m) => [mod(m, "E")], match: modLetter("e") },
  { id: "strike", group: "In the message box", does: "Strikethrough", keys: (m) => [modShift(m, "X")], match: modLetter("x", true) },
  { id: "link", group: "In the message box", does: "Link, with text selected", keys: (m) => [mod(m, "K")], match: linkKey },
  { id: "undo", group: "In the message box", does: "Undo", keys: (m) => [mod(m, "Z")], match: modLetter("z") },
  { id: "redo", group: "In the message box", does: "Redo", keys: (m) => (m ? [modShift(m, "Z")] : [modShift(m, "Z"), "Ctrl+Y"]),
    match: (ev, m) => modLetter("z", true)(ev, m) || (!m && modLetter("y")(ev, m)) },
  { id: "indent", group: "In the message box", does: "Indent, inside a code block", keys: () => ["Tab"] },
  { id: "dictate", group: "In the message box",
    get does() { return dictateMode.get() === "tap" ? "Dictate: press it and talk, press it again and your words go in at the cursor (Esc throws them away)" : "Dictate: hold it and talk, let go and your words go in at the cursor (Esc throws them away)"; },
    keys: (m) => [dictateLabel(m)], match: (ev, m) => bindingIs(dictateKey(m), ev) },
];

const byId = new Map(SHORTCUTS.map((s) => [s.id, s]));
// Keys pressed in the in-app browser's page (browser/BrowserView.tsx) are that page's: none of them is a shortcut here.
// (Not while a crew member drives it: then nothing is sent, so the keys are Outpost's as usual.)
export const inBrowser = (target: EventTarget | null | undefined) => target instanceof Element && !!target.closest(".browser-view:not(.locked)");
// Whether this key is that shortcut.
export function matches(id: string, ev: KeyLike, mac = onMac()): boolean {
  return !capturing && !inBrowser(ev.target) && !!byId.get(id)?.match?.(ev, mac);
}
// The first of these shortcuts the key is, if any.
export function whichOf(ids: readonly string[], ev: KeyLike, mac = onMac()): string | undefined {
  return ids.find((id) => matches(id, ev, mac));
}
