// The keyboard shortcuts, on one sheet: opened with ? (when you aren't typing) or "Keyboard
// shortcuts" in the palette. Drawn from shortcuts.ts, the list the key handlers use, on the
// catalog's ShortcutSheet.

import { Layer } from "./Dialog.tsx";
import { ShortcutSheet as Sheet } from "../parts/parts.tsx";
import { SHORTCUTS, onMac, useDictateKey, type ShortcutGroup } from "../config/shortcuts.ts";

const GROUPS: ShortcutGroup[] = ["Anywhere", "In the message box"];

export function ShortcutSheet({ onClose, mac = onMac() }: { onClose: () => void; mac?: boolean }) {
  useDictateKey(); // the one key you can change, and whether it's held or tapped: the sheet follows both
  const groups = GROUPS.map((g) => ({ title: g, items: SHORTCUTS.filter((s) => s.group === g).map((s) => ({ does: s.does, keys: s.keys(mac) })) }));
  return <Layer><Sheet groups={groups} onClose={onClose} /></Layer>;
}
