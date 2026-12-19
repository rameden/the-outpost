// The shortcut sheet: every shortcut in the one list (shortcuts.ts), with the keys for your
// computer, and the list's keys are the ones the handlers answer to.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ShortcutSheet } from "./ShortcutSheet.tsx";
import { SHORTCUTS, matches, setDictateKey, typingIn } from "../config/shortcuts.ts";
import { dictateMode } from "../stores/prefs.store.ts";

afterEach(() => { cleanup(); localStorage.clear(); });

test("the dictation key is shown as it is now, and what it does as it's set: held or tapped", () => {
  render(<ShortcutSheet onClose={() => {}} mac={false} />);
  const box = screen.getByRole("region", { name: "In the message box" });
  expect(within(box).getByText(/^Dictate: hold it and talk/).nextElementSibling?.textContent).toBe("Ctrl+Shift+Space");
  // Changed while the sheet is up (in another tab, say): it follows.
  act(() => setDictateKey({ code: "KeyD", ctrl: true, alt: true }));
  expect(within(box).getByText(/^Dictate: hold it and talk/).nextElementSibling?.textContent).toBe("Ctrl+Alt+D");
  act(() => dictateMode.set("tap"));
  expect(within(box).getByText(/^Dictate: press it and talk, press it again/).nextElementSibling?.textContent).toBe("Ctrl+Alt+D");
  act(() => setDictateKey(null));
  expect(within(box).getByText(/^Dictate: press it and talk/).nextElementSibling?.textContent).toBe("Ctrl+Shift+Space");
});

test("it lists every shortcut, in its group, with the keys for a Mac", () => {
  render(<ShortcutSheet onClose={() => {}} mac />);
  expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
  expect(screen.getAllByRole("term")).toHaveLength(SHORTCUTS.length);
  const anywhere = screen.getByRole("region", { name: "Anywhere" });
  expect(within(anywhere).getByText("Go to anything, or run a command (the palette)").nextElementSibling?.textContent).toBe("⌘K or ⌘P");
  expect(within(anywhere).getByText("This list of shortcuts").nextElementSibling?.textContent).toBe("?");
  const box = screen.getByRole("region", { name: "In the message box" });
  expect(within(box).getByText("Bold").nextElementSibling?.textContent).toBe("⌘B");
  expect(within(box).getByText(/Bring back your last message/).nextElementSibling?.textContent).toBe("↑");
});

test("elsewhere it says Ctrl, and Done closes it", () => {
  const onClose = vi.fn();
  render(<ShortcutSheet onClose={onClose} mac={false} />);
  expect(screen.getByText("Bold").nextElementSibling?.textContent).toBe("Ctrl+B");
  expect(screen.getByText("Redo").nextElementSibling?.textContent).toBe("Ctrl+Shift+Z or Ctrl+Y");
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(onClose).toHaveBeenCalled();
});

test("the handlers answer to the keys the sheet shows", () => {
  const k = (key: string, code: string, mods: Partial<KeyboardEvent> = {}, target: EventTarget | null = document.body) =>
    ({ key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target, ...mods });
  expect(matches("palette", k("k", "KeyK", { metaKey: true }), true)).toBe(true);
  expect(matches("palette", k("k", "KeyK", { ctrlKey: true }), true)).toBe(false);
  expect(matches("palette", k("p", "KeyP", { ctrlKey: true }), false)).toBe(true);
  expect(matches("terminal", k("`", "Backquote", { ctrlKey: true }))).toBe(true);
  expect(matches("next", k("A", "KeyA", { ctrlKey: true, shiftKey: true }))).toBe(true);
  expect(matches("bold", k("b", "KeyB", { metaKey: true }), true)).toBe(true);
  expect(matches("redo", k("y", "KeyY", { ctrlKey: true }), false)).toBe(true);
  expect(matches("redo", k("y", "KeyY", { metaKey: true }), true)).toBe(false);

  // ? opens the sheet, but not while you're typing it.
  expect(matches("shortcuts", k("?", "Slash", { shiftKey: true }))).toBe(true);
  const field = document.createElement("input");
  const area = document.createElement("textarea");
  const box = document.createElement("div"); box.setAttribute("contenteditable", "true");
  const plain = document.createElement("div"); plain.setAttribute("contenteditable", "plaintext-only"); // the message box
  const inside = plain.appendChild(document.createElement("span"));
  const tick = document.createElement("input"); tick.type = "checkbox";
  const off = document.createElement("div"); off.setAttribute("contenteditable", "false");
  for (const t of [field, area, box, plain, inside]) expect(matches("shortcuts", k("?", "Slash", { shiftKey: true }, t))).toBe(false);
  expect(typingIn(tick)).toBe(false);
  expect(typingIn(off)).toBe(false);
});

test("⌘K is one thing at a time: a link with text selected in the message box, the palette otherwise", () => {
  const k = (target: EventTarget | null) => ({ key: "k", code: "KeyK", ctrlKey: false, metaKey: true, shiftKey: false, altKey: false, target });
  const box = document.createElement("div"); box.setAttribute("contenteditable", "plaintext-only");
  box.textContent = "make this stand out";
  const other = document.createElement("p"); other.textContent = "an answer";
  document.body.append(box, other);
  const select = (node: Node, from: number, to: number) => getSelection()!.setBaseAndExtent(node.firstChild!, from, node.firstChild!, to);
  try {
    // Nothing selected: the palette, and no link.
    getSelection()!.collapse(box.firstChild, 4);
    expect([matches("palette", k(box), true), matches("link", k(box), true)]).toEqual([true, false]);
    // Text selected in the box: a link, and the palette stays shut.
    select(box, 5, 9);
    expect([matches("palette", k(box), true), matches("link", k(box), true)]).toEqual([false, true]);
    // ⌘P is always the palette.
    expect(matches("palette", { ...k(box), key: "p", code: "KeyP" }, true)).toBe(true);
    // Text selected somewhere else on the page doesn't count.
    select(other, 0, 2);
    expect([matches("palette", k(box), true), matches("link", k(box), true)]).toEqual([true, false]);
    expect([matches("palette", k(document.body), true), matches("link", k(document.body), true)]).toEqual([true, false]);
  } finally { getSelection()!.removeAllRanges(); box.remove(); other.remove(); }
});
