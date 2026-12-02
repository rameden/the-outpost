// The Browser panel: a real page beside the conversation, for looking at what you're building
// (a local preview, say) without leaving the outpost.
//
// The outpost's server runs one headless Chrome, and this panel shows its tabs: a tab strip (+
// for a new one), back, forward and reload, an address bar, and the front tab's page as a stream
// of pictures you can click and type into (BrowserView.tsx). Hiding the panel stops the pictures,
// not the tabs. Where no Chrome can be found it says why, and how to point the outpost at one.
//
// The camera attaches a picture of the page to the message box (onAttach): the visible area, or
// the whole page from its menu or with Shift held. Nothing is sent: it waits there like any file.
//
// The crew browse here too, each in a tab of their own (marked with their emoji). While one is
// using the page you watch it, and DriverBar.tsx offers Take over (and then Give back).

import { memo, useEffect, useRef, useState, type FormEvent } from "react";
import type { BrowserScreenshot, BrowserTab } from "../../../src/shared/browser.ts";
import { Drawer, Icon } from "../components/bits.tsx";
import { errorText, statusOf } from "../services/api.service.ts";
import { closeTab, frontTab, goHistory, navigate, openTab, screenshot } from "../services/browser.service.ts";
import { usePopover } from "../hooks/usePopover.ts";
import { cx } from "../utils/format.ts";
import { BrowserView } from "./BrowserView.tsx";
import { DriverBar } from "./DriverBar.tsx";
import { useBrowser } from "./useBrowser.ts";

const BLANK = /^about:blank$/i;
// What a tab's address bar shows: nothing for a blank tab.
export const shownUrl = (url: string | undefined) => (!url || BLANK.test(url) ? "" : url);
// A tab's name on the strip: its title, else its host, else "New tab".
export function tabLabel(t: Pick<BrowserTab, "title" | "url">): string {
  if (t.title.trim() && !BLANK.test(t.title)) return t.title.trim();
  try { const u = new URL(t.url); if (u.host) return u.host; } catch { /* not an address yet */ }
  return shownUrl(t.url) || "New tab";
}
const openable = (url: string) => /^https?:\/\//i.test(url);

const SAID_MS = 4000; // how long "Attached …" stays

// onAttach: hands a saved picture to the message box. Without it (a page with no message box) there's no camera.
export const BrowserPanel = memo(function BrowserPanel({ onHide, onAttach }: { onHide: () => void; onAttach?: (shot: BrowserScreenshot) => void }) {
  const { state, frame, error: unreachable, refresh, setState } = useBrowser(true);
  const tabs = state?.tabs ?? [];
  const front = tabs.find((t) => t.id === state?.front) ?? null;

  // The address bar shows the front tab's address, until you type in it; what you typed stays
  // until it's gone to, you press Escape, or you switch tabs.
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState(""); // what the server said no to, shown by the address bar
  const address = useRef<HTMLInputElement>(null);
  const typedNow = useRef(draft);
  typedNow.current = draft;
  useEffect(() => { if (!editing) setDraft(shownUrl(front?.url)); }, [front?.url, editing]);
  useEffect(() => { setEditing(false); setProblem(""); }, [front?.id]);

  // An answer the server turned down: a closed tab means the tabs have changed, so ask again.
  const fail = (e: unknown) => {
    setProblem(errorText(e));
    if (statusOf(e) === 404 || statusOf(e) === 503) void refresh();
  };
  const go = async (ev?: FormEvent) => {
    ev?.preventDefault();
    const typed = draft.trim();
    if (!typed) return;
    setProblem("");
    try {
      if (front) await navigate(front.id, typed);
      else { await openTab(typed); await refresh(); }
      if (typedNow.current.trim() === typed) setEditing(false); // (unless you've typed something else meanwhile)
    } catch (e) { fail(e); }
  };
  const newTab = async () => {
    setProblem("");
    try { await openTab(); await refresh(); setEditing(false); address.current?.focus(); } catch (e) { fail(e); }
  };
  const choose = async (id: string) => {
    if (id === front?.id) return;
    try { setState(await frontTab(id)); } catch (e) { fail(e); }
  };
  const close = async (id: string) => {
    try { setState(await closeTab(id)); } catch (e) { fail(e); }
  };
  const history = async (how: "back" | "forward" | "reload") => {
    if (!front) return;
    setProblem("");
    try { await goHistory(front.id, how); } catch (e) { fail(e); }
  };

  // A picture of the front tab, attached to the message box.
  const [shooting, setShooting] = useState(false);
  const [said, setSaid] = useState("");
  const shotMenu = usePopover();
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), SAID_MS); return () => clearTimeout(t); }, [said]);
  const shoot = async (full: boolean) => {
    shotMenu.setOpen(false);
    if (!front || !onAttach || shooting) return;
    setProblem(""); setSaid(""); setShooting(true);
    try {
      const shot = await screenshot(front.id, full);
      onAttach(shot);
      setSaid(`Attached ${full ? "the whole page" : "the visible area"} to your message${shot.cut ? " (the page is too long for one picture, so it stops partway)" : ""}.`);
    } catch (e) { fail(e); }
    finally { setShooting(false); }
  };

  const off = state && !state.available;
  // A crew member is using the tab that's showing: you watch until you take over.
  const locked = !!front && state?.driver.kind === "crew" && state.driver.tab === front.id;
  return (
    // Like Notes and Files, the open panel keeps its rail: upright on its inner edge beside other
    // panels, flat across the top in a stack of them (styles/notes.css). New tab sits on the rail;
    // the tabs have their own strip above the address.
    <Drawer icon="globe" label="Browser" onHide={onHide} hideLabel="Hide the browser" hideTitle="Hide the browser. Its tabs stay open."
      tools={!off && <button type="button" className="hist-icon" aria-label="New tab" title="New tab" onClick={() => void newTab()}><Icon name="plus" /></button>}>
      <section className="browser" aria-label="Browser">
        {tabs.length > 0 && (
          <div className="browser-tabs" role="tablist" aria-label="Browser tabs">
            {tabs.map((t) => {
              const label = tabLabel(t);
              return (
                <span key={t.id} className={cx("browser-tab", t.id === front?.id && "selected")}>
                  <button type="button" role="tab" aria-selected={t.id === front?.id} title={t.crew ? `${t.crew.name}'s tab: ${shownUrl(t.url) || label}` : shownUrl(t.url) || label} onClick={() => void choose(t.id)}>
                    {t.loading && <span className="browser-tab-busy" aria-hidden="true" />}
                    {t.crew && <span className="browser-tab-crew" aria-label={`${t.crew.name}'s tab:`}>{t.crew.emoji ?? "✦"}</span>}{label}
                  </button>
                  <button type="button" className="att-x" aria-label={`Close ${label}`} title="Close this tab" onClick={() => void close(t.id)}>×</button>
                </span>
              );
            })}
          </div>
        )}
        {off ? (
          <div className="browser-off" role="status">
            <b>The browser can't start here</b>
            <p>{state.reason || "No Chrome was found on this computer."}</p>
            <p>Set <code>OUTPOST_CHROME</code> to the path of Chrome (or Chromium, or Edge) and start the outpost again.</p>
          </div>
        ) : (
          <>
            <form className="browser-bar" onSubmit={(e) => void go(e)}>
              <button type="button" className="hist-icon" aria-label="Back" title="Back" disabled={!front?.canGoBack} onClick={() => void history("back")}><Icon name="chevronLeft" /></button>
              <button type="button" className="hist-icon" aria-label="Forward" title="Forward" disabled={!front?.canGoForward} onClick={() => void history("forward")}><Icon name="chevronRight" /></button>
              <button type="button" className="hist-icon" aria-label="Reload" title="Reload" disabled={!front} onClick={() => void history("reload")}><Icon name="refresh" /></button>
              <input ref={address} className="browser-address" aria-label="Address" value={draft} placeholder="An address, like localhost:5173"
                spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" aria-invalid={!!problem || undefined}
                onChange={(e) => { setDraft(e.target.value); setEditing(true); }}
                onFocus={(e) => e.target.select()}
                onKeyDown={(e) => { if (e.key === "Escape" && editing) { e.preventDefault(); setEditing(false); setProblem(""); } }} />
              {onAttach && (
                <span className="browser-shot" ref={shotMenu.box}>
                  <button type="button" className="hist-icon" aria-label="Screenshot" disabled={!front || shooting} aria-busy={shooting || undefined}
                    title="Attach a picture of what's showing to your message. Shift-click for the whole page."
                    onClick={(e) => void shoot(e.shiftKey)}><Icon name="camera" /></button>
                  <button type="button" className="hist-icon browser-shot-more" aria-label="Screenshot options" aria-haspopup="menu" aria-expanded={shotMenu.open}
                    disabled={!front || shooting} onClick={() => shotMenu.setOpen((o) => !o)}><Icon name="chevron" /></button>
                  {shotMenu.open && (
                    <div className="popover browser-shot-menu" role="menu" aria-label="Screenshot">
                      <button type="button" role="menuitem" className="mention-item" onClick={() => void shoot(false)}><span>Visible area</span></button>
                      <button type="button" role="menuitem" className="mention-item" onClick={() => void shoot(true)}><span>Whole page</span><small>Shift-click</small></button>
                    </div>
                  )}
                </span>
              )}
              {front && openable(front.url)
                ? <a className="hist-icon" href={front.url} target="_blank" rel="noreferrer" aria-label="Open in your own browser" title="Open this page in your own browser"><Icon name="link" /></a>
                : <span className="hist-icon" aria-hidden="true" />}
              {front?.loading && <span className="browser-loading" role="progressbar" aria-label="Loading" />}
            </form>
            {problem && <div className="form-error browser-error" role="alert">{problem}</div>}
            {said && !problem && <div className="browser-said" role="status">{said}</div>}
            {unreachable && !state && <div className="form-error browser-error" role="alert">{unreachable}</div>}
            {state && <DriverBar state={state} front={front?.id} onState={setState} onShow={(id) => void choose(id)} onError={fail} />}
            {front
              ? <BrowserView key={front.id} tab={front.id} frame={frame} onError={fail} locked={locked} />
              : state && (
                <div className="browser-empty">
                  <b>No page open</b>
                  <p>Type an address above and press Enter: a local preview like <code>localhost:5173</code>, or any site.</p>
                </div>
              )}
          </>
        )}
      </section>
    </Drawer>
  );
});
