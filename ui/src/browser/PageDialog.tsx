// The dialog the page in front has put up (alert, confirm, prompt), as a bar above the page.
// Nothing on the page moves until it's answered, and nothing you click or type reaches it, so the
// answer is asked for here: OK or Cancel, and for a prompt a field that starts with what the page
// suggested. What the page says is the page's own words, shown as text and never as markup.

import { useEffect, useRef, useState } from "react";
import { originShown, type BrowserDialog } from "../../../src/shared/browser.ts";
import { answerDialog } from "../services/browser.service.ts";
import { Banner, Button, Input } from "../parts/parts.tsx";

const SAYS: Record<BrowserDialog["type"], string> = { alert: "says", confirm: "asks", prompt: "asks", beforeunload: "asks" };

// tab: the tab that asked. onError: an answer the server turned down (the dialog may have gone).
// say: words for the panel's standing live region (BrowserPanel.tsx), for a bar that doesn't take the keyboard.
export function PageDialog({ tab, dialog, onError, say }: { tab: string; dialog: BrowserDialog; onError: (e: unknown) => void; say?: (words: string) => void }) {
  const [text, setText] = useState(dialog.value ?? "");
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  // A page decides when its dialog opens, so the bar never takes the keyboard from typing: in a
  // message, in the address bar, in a find or a filter, in another dialog's prompt, your Enter or
  // Space would answer the page (and a prompt would take the words). It takes it from one place
  // only, the page itself (BrowserView.tsx, where keys were going to the page that asked);
  // anywhere else the bar is shown, said politely, and waits to be gone to.
  const [took] = useState(() => !!document.activeElement?.closest?.(".browser-view"));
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
  // (Shown short when it's long, by its end: originShown. All of it is in the label and the tooltip.)
  const shown = originShown(who);
  const label = `${who} ${SAYS[dialog.type]}: ${dialog.message}`;
  // Not taken: it's said through the panel's live region, which was there, empty, before this.
  // (One that arrives with its words already in it often isn't read out.)
  useEffect(() => {
    if (took || !say) return;
    say(label.slice(0, 500));
    return () => say("");
  }, [took, say, label]);
  return (
    <div className="browser-dialog" ref={bar} role={took ? "alertdialog" : "group"} aria-label={label}
      onFocus={(e) => { const from = e.relatedTarget; if (from instanceof HTMLElement && !bar.current?.contains(from)) back.current = from; }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); void answer(alert); } }}>
      {/* (Not a live region of its own: the panel's region says it, above.) */}
      <Banner tone="wait" live={false}
        title={<span className="browser-dialog-kind"><span className="browser-dialog-from" title={shown === who ? undefined : who}>{shown}</span> {SAYS[dialog.type]}</span>}
        actions={<>
          {!alert && <Button variant="quiet" small disabled={busy} onClick={() => void answer(false)}>Cancel</Button>}
          <Button variant="primary" small disabled={busy} ref={(el) => { if (dialog.type !== "prompt") first.current = el; }} onClick={() => void answer(true)}>OK</Button>
        </>}>
        <span className="browser-dialog-said">{dialog.message || "(nothing)"}</span>
        {dialog.type === "prompt" && (
          <Input className="browser-dialog-text" aria-label="Your answer" value={text} maxLength={100_000} ref={(el) => { first.current = el; }}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void answer(true); } }} />
        )}
      </Banner>
    </div>
  );
}
