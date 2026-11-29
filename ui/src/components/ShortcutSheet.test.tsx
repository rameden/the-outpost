// The shortcut sheet: every shortcut in the one list (shortcuts.ts), with the keys for your
// computer, and the list's keys are the ones the handlers answer to.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ShortcutSheet } from "./ShortcutSheet.tsx";
import { SHORTCUTS, matches, typingIn } from "../shortcuts.ts";

afterEach(cleanup);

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
  const tick = document.createElement("input"); tick.type = "checkbox";
  for (const t of [field, area, box]) expect(matches("shortcuts", k("?", "Slash", { shiftKey: true }, t))).toBe(false);
  expect(typingIn(tick)).toBe(false);
});
