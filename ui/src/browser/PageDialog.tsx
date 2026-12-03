// The dialog the page in front has put up (alert, confirm, prompt), as a bar above the page.
// Nothing on the page moves until it's answered, and nothing you click or type reaches it, so the
// answer is asked for here: OK or Cancel, and for a prompt a field that starts with what the page
// suggested. What the page says is the page's own words, shown as text and never as markup.

import { useEffect, useRef, useState } from "react";
import type { BrowserDialog } from "../../../src/shared/browser.ts";
import { answerDialog } from "../services/browser.service.ts";

const KIND: Record<BrowserDialog["type"], string> = { alert: "The page says", confirm: "The page asks", prompt: "The page asks", beforeunload: "The page asks" };

// tab: the tab that asked. onError: an answer the server turned down (the dialog may have gone).
export function PageDialog({ tab, dialog, onError }: { tab: string; dialog: BrowserDialog; onError: (e: unknown) => void }) {
  const [text, setText] = useState(dialog.value ?? "");
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLElement | null>(null);
  // (The answer is what's wanted next: the keyboard goes to it.)
  useEffect(() => { first.current?.focus({ preventScroll: true }); }, []);
  const alert = dialog.type === "alert";
  const answer = async (accept: boolean) => {
    if (busy) return;
    setBusy(true);
    // (The bar goes when the state says the dialog has: the stream carries it.)
    try { await answerDialog(tab, accept, accept && dialog.type === "prompt" ? text : undefined); } catch (e) { onError(e); }
    finally { setBusy(false); }
  };
  return (
    <div className="browser-dialog" role="alertdialog" aria-label={`${KIND[dialog.type]}: ${dialog.message}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); void answer(alert); } }}>
      <span className="browser-dialog-kind">{KIND[dialog.type]}</span>
      <p className="browser-dialog-said">{dialog.message || "(nothing)"}</p>
      {dialog.type === "prompt" && (
        <input className="browser-dialog-text" aria-label="Your answer" value={text} maxLength={100_000} ref={(el) => { first.current = el; }}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void answer(true); } }} />
      )}
      <span className="browser-dialog-buttons">
        {!alert && <button type="button" className="btn small quiet" disabled={busy} onClick={() => void answer(false)}>Cancel</button>}
        <button type="button" className="btn small primary" disabled={busy} ref={(el) => { if (dialog.type !== "prompt") first.current = el; }} onClick={() => void answer(true)}>OK</button>
      </span>
    </div>
  );
}
