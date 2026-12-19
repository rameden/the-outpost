// Every keyboard shortcut, in one list: the shortcut sheet (? or "Keyboard shortcuts" in the
// palette) is drawn from it, and the key handlers ask it whether a key is theirs (matches()), so
// the sheet can't say one thing while the keys do another.

export type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"> & { target?: EventTarget | null };
export type ShortcutGroup = "Anywhere" | "In the message box";
export type Shortcut = {
  id: string;
  group: ShortcutGroup;
  does: string;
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

// The dictation key (services/dictation.service.ts): Ctrl+Shift+Space on a Mac and on Linux alike,
// held while you talk. It's said once, here: the sheet's row, the press and the letting go all read
// it, so making it yours to change (or a tap instead of a hold) means changing this and nothing else.
export const DICTATE_KEY = { code: "Space", label: "Ctrl+Shift+Space" };
// The hold is over when any part of the chord comes up, whichever finger lets go first.
export const dictateOver = (ev: Pick<KeyboardEvent, "key" | "code">) => ev.code === DICTATE_KEY.code || ev.key === "Control" || ev.key === "Shift";

// A box you type in that isn't a field: the message box. (Its contenteditable is "plaintext-only"
// where the browser has that, "true" elsewhere.)
const EDITABLE = "[contenteditable]:not([contenteditable='false'])";
// Typing somewhere: a key there is a character, not a shortcut.
export function typingIn(target: EventTarget | null | undefined): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(`.xterm, ${EDITABLE}, textarea, select`)) return true;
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
  { id: "dictate", group: "In the message box", does: "Dictate: hold it and talk, let go and your words go in at the cursor (Esc throws them away)", keys: () => [DICTATE_KEY.label],
    match: (ev) => ctrlShift(ev, DICTATE_KEY.code) },
];

const byId = new Map(SHORTCUTS.map((s) => [s.id, s]));
// Keys pressed in the in-app browser's page (browser/BrowserView.tsx) are that page's: none of them is a shortcut here.
// (Not while a crew member drives it: then nothing is sent, so the keys are Outpost's as usual.)
export const inBrowser = (target: EventTarget | null | undefined) => target instanceof Element && !!target.closest(".browser-view:not(.locked)");
// Whether this key is that shortcut.
export function matches(id: string, ev: KeyLike, mac = onMac()): boolean {
  return !inBrowser(ev.target) && !!byId.get(id)?.match?.(ev, mac);
}
// The first of these shortcuts the key is, if any.
export function whichOf(ids: readonly string[], ev: KeyLike, mac = onMac()): string | undefined {
  return ids.find((id) => matches(id, ev, mac));
}
