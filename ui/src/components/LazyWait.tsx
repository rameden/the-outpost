// What shows while a part of the page that's fetched when it's opened arrives (lazyView): a quiet
// word, in the middle of the page or (inline) in its panel.
//
// With onClose it stands in for something that opens over the page, and holds the page as that will:
// it has the keyboard, so nothing typed meanwhile lands in the message box, and clicks don't reach
// what's under it. Escape or Cancel calls the opening off; a click elsewhere doesn't, since the second
// half of a double click on whatever opened it would.

import { useRef } from "react";
import { createPortal } from "react-dom";
import { cx } from "../utils/format.ts";
import { useKeysHeld } from "../hooks/useKeysHeld.ts";
import { useModal } from "../hooks/useModal.ts";
import { Button } from "../parts/parts.tsx";

// hold: what's coming takes the keyboard when it's here, so its panel's wait has it until then.
export function LazyWait({ inline, hold = false, onClose }: { inline?: boolean; hold?: boolean; onClose?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useKeysHeld(box, hold);
  if (onClose) return createPortal(<WaitOver onClose={onClose} />, document.body);
  return <div ref={box} className={cx("lazy-wait", inline && "inline")} role="status" tabIndex={hold ? -1 : undefined} data-keys-held={hold ? "" : undefined}>Loading…</div>;
}

function WaitOver({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, { onClose, focus: "box", standIn: true });
  return (
    <div ref={box} className="lazy-wait over" role="dialog" aria-modal="true" aria-label="Loading" tabIndex={-1} data-keys-held="">
      <div className="lazy-wait__plate"><span role="status">Loading…</span><Button small onClick={onClose}>Cancel</Button></div>
    </div>
  );
}
