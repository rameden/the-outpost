// The keyboard shortcuts, on one sheet: opened with ? (when you aren't typing) or "Keyboard
// shortcuts" in the palette. Drawn from shortcuts.ts, the list the key handlers use.

import { Dialog } from "./Dialog.tsx";
import { SHORTCUTS, onMac, type ShortcutGroup } from "../config/shortcuts.ts";

const GROUPS: ShortcutGroup[] = ["Anywhere", "In the message box"];

export function ShortcutSheet({ onClose, mac = onMac() }: { onClose: () => void; mac?: boolean }) {
  return (
    <Dialog className="dialog shortcut-sheet" labelledBy="shortcut-sheet-title" onClose={onClose}>
      <h2 id="shortcut-sheet-title">Keyboard shortcuts</h2>
      {GROUPS.map((g) => (
        <section key={g} aria-label={g}>
          <h3>{g}</h3>
          <dl>
            {SHORTCUTS.filter((s) => s.group === g).map((s) => (
              <div key={s.id} style={{ display: "contents" }}>
                <dt>{s.does}</dt>
                <dd>{s.keys(mac).map((k, i) => <span key={k}>{i > 0 && " or "}<kbd>{k}</kbd></span>)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <div className="dialog-actions">
        <button type="button" className="btn primary" data-autofocus onClick={onClose}>Done</button>
      </div>
    </Dialog>
  );
}
