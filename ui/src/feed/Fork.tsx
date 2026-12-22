// Carry on from an earlier point: a new conversation that starts as a copy of this one up to this
// run (the original stays as it was). "Go back to here" also puts back what every later run in
// the conversation changed, so the files are as they were right after this one.

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { say } from "../services/bus.service.ts";
import { Confirm } from "../components/Confirm.tsx";
import { plural } from "../utils/format.ts";
import { complain } from "../components/StatusLine.tsx";
import { IconButton, Menu, MenuItem, Popover } from "../parts/parts.tsx";

type ForkResult = { ok: true; thread: string; expedition: string; restored: string[]; skipped: string[] };

export function ForkButton({ expId }: { expId: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function fork(rewind: boolean) {
    setBusy(true);
    try {
      const r = await sendOnce<ForkResult>("/api/fork", { id: expId, rewind });
      setOpen(false); setAsking(false);
      if (rewind && (r.restored.length || r.skipped.length)) {
        setMessage(`↩ Put back ${r.restored.length} ${plural(r.restored.length, "file")}.${r.skipped.length ? ` Left alone: ${r.skipped.join(", ")}.` : ""}`);
      }
      say({ do: "open-conversation", id: r.thread });
    } catch (e) { complain(errorText(e)); }
    setBusy(false);
  }

  return (
    <>
      <IconButton ref={btn} icon="branch" label="Fork…" on={open} aria-haspopup="menu" aria-expanded={open}
        title="Carry on from this point in a new conversation, keeping this one as it is"
        onClick={() => setOpen((o) => !o)} />
      {/* At the page's root: a run's card holds what's fixed inside itself (content-visibility, feed.css), and the menu is placed by the window.
          It stays open until the fork is made, so one that fails can be asked for again. */}
      {createPortal(
        <Popover open={open} onClose={() => setOpen(false)} anchor={btn} placement="top-end" closeOnPick={false}>
          <Menu label="Fork">
            <MenuItem disabled={busy} meta="A new conversation up to this answer. Files stay as they are." onClick={() => fork(false)}>Fork from here</MenuItem>
            <MenuItem disabled={busy} meta="The same, and later runs' changes to files are put back." onClick={() => { setOpen(false); setAsking(true); }}>Go back to here…</MenuItem>
          </Menu>
        </Popover>, document.body)}
      {message && <span className="meta" role="status">{message}</span>}
      {asking && (
        <Confirm title="Go back to this answer?" action="Go back" danger busy={busy} onConfirm={() => fork(true)} onCancel={() => setAsking(false)}>
          <p>Every file that later runs in this conversation changed is put back to how it was right after this answer, and a new conversation starts from here.</p>
          <p>This conversation stays in your history as it is. A file someone has changed since a run ended is left alone.</p>
        </Confirm>
      )}
    </>
  );
}
