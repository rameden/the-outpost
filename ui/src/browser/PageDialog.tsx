// The dialog the page in front has put up (alert, confirm, prompt), as a bar above the page.
// Nothing on the page moves until it's answered, and nothing you click or type reaches it, so the
// answer is asked for here: OK or Cancel, and for a prompt a field that starts with what the page
// suggested. What the page says is the page's own words, shown as text and never as markup.

import { useEffect, useRef, useState } from "react";
import type { BrowserDialog } from "../../../src/shared/browser.ts";
import { answerDialog } from "../services/browser.service.ts";

const SAYS: Record<BrowserDialog["type"], string> = { alert: "says", confirm: "asks", prompt: "asks", beforeunload: "asks" };

// tab: the tab that asked. onError: an answer the server turned down (the dialog may have gone).
export function PageDialog({ tab, dialog, onError }: { tab: string; dialog: BrowserDialog; onError: (e: unknown) => void }) {
  const [text, setText] = useState(dialog.value ?? "");
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  // A page decides when its dialog opens, so the bar never takes the keyboard from somewhere else:
  // typing a message, your Enter or Space would answer the page (and a prompt would take the
  // words). It takes it only where it already was in the browser; anywhere else the bar is
  // shown, said politely, and waits to be gone to.
  const [took] = useState(() => !!document.activeElement?.closest?.(".browser"));
  // Where the keyboard was before the bar had it, to go back to when the dialog has gone.
  const back = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const was = document.activeElement;
    if (was instanceof HTMLElement && was !== document.body) back.current = was;
    if (took) first.current?.focus({ preventScroll: true });
    return () => {
      // (Gone with the keyboard on it, which leaves it nowhere. If you've gone elsewhere since, it stays there.)
      const now = document.activeElement;
      if ((!now || now === document.body) && back.current?.isConnected) back.current.focus({ preventScroll: true });
    };
  }, [took]);
  const alert = dialog.type === "alert";
  const answer = async (accept: boolean) => {
    if (busy) return;
    setBusy(true);
    // (The bar goes when the state says the dialog has: the stream carries it.)
    try { await answerDialog(tab, accept, accept && dialog.type === "prompt" ? text : undefined); } catch (e) { onError(e); }
    finally { setBusy(false); }
  };
  // Whose dialog it is: the address of the frame that opened it, which needn't be the page in the
  // address bar. The page's words come after it and can't stand in for it.
  const who = dialog.from || "A page";
  return (
    <div className="browser-dialog" ref={bar} role={took ? "alertdialog" : "group"} aria-live={took ? undefined : "polite"} aria-label={`${who} ${SAYS[dialog.type]}: ${dialog.message}`}
      onFocus={(e) => { const from = e.relatedTarget; if (from instanceof HTMLElement && !bar.current?.contains(from)) back.current = from; }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); void answer(alert); } }}>
      <span className="browser-dialog-kind"><span className="browser-dialog-from">{who}</span> {SAYS[dialog.type]}</span>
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
