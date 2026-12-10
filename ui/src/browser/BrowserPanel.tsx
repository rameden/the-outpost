// The browser: a real page in the outpost, for looking at what you're building (a local preview,
// say) without leaving it. It's drawn on the stage (BrowserStage.tsx), or in a window of its own
// (BrowserWindow.tsx).
//
// The outpost's server runs one headless Chrome, and this shows its tabs: a tab strip (+
// for a new one), back, forward and reload, an address bar, and the front tab's page as a stream
// of pictures you can click and type into (BrowserView.tsx). Closing it stops the pictures,
// not the tabs. Where no Chrome can be found it says why, and how to point the outpost at one.
//
// The camera attaches a picture of the page to the message box (onAttach): the visible area, or
// the whole page from its menu or with Shift held. Nothing is sent: it waits there like any file.
//
// The crew browse here too, each in a tab of their own (marked with their emoji). While one is
// using the page you watch it, and DriverBar.tsx offers Take over (and then Give back).
//
// Clicking in the address bar lists the dev servers this outpost has up, the page you were last on
// in this project and your recent addresses (suggestions.ts): arrow keys and Enter, or a click, go
// to one. The phone button (ViewportMenu.tsx) draws the tab at a phone's or tablet's size, and
// light or dark.
//
// Bookmarks are the outpost's (kept on the server, so every window has the same ones): the star in
// the address bar adds or removes the page you're on, and the bar under the toolbar
// (BookmarksBar.tsx) opens, renames, moves and removes them. Typing in the address bar suggests
// the ones that match.
//
// The record button starts a bug report on the front tab (src/shared/bugreport.ts): what you do on
// the page is kept as steps, with a picture after each and the console and requests alongside,
// until you stop it from the bar above the page (RecordBar.tsx). The list button beside it holds
// the reports made so far; one opens in place of the page (ReportView.tsx), where a ticket can be
// drafted from it. The clock beside them (LookbackMenu.tsx) keeps the last five minutes of your
// tabs, when you turn it on, so "Report what just happened" can make a report after the fact.
//
// The </> button opens the developer tools under the page (DevTools.tsx): the front tab's Console
// and Network, for debugging what you're previewing. Closed, it shows how many errors the page
// has logged.
//
// The page is a picture, so its text can't be selected and copied by hand: the copy button
// (useCopyText.ts) copies the page's text or what's selected in it, also ⇧⌘C and ⌘C in the page.
// The devtools' Network copies a request as cURL and saves the listed ones as a HAR file.
//
// Where the panel is narrow, the bug report buttons, the copy button and the devtools' fold into a
// … menu in the bar (styles/browser.css), so the address keeps its room.
//
// The pieces are in files of their own: the address bar and bookmarks' star (useAddressBar.ts),
// the camera (useScreenshot.ts), the bug reports (useBugReports.ts), copying the page's text
// (useCopyText.ts) and the row of buttons that
// holds them (Toolbar.tsx). This file is the layout, and what's left over: the tabs, history, the
// size, the developer tools, and the line that says what went wrong.

import { memo, useState, type KeyboardEvent } from "react";
import type { BrowserEmulation, BrowserScreenshot } from "../../../src/shared/browser.ts";
import { Icon } from "../components/bits.tsx";
import { errorText, statusOf, storeGet, storeSet } from "../services/api.service.ts";
import { closeTab, emulate, frontTab, goHistory, moveBookmark, openTab, removeBookmark, renameBookmark } from "../services/browser.service.ts";
import { modKey, onMac, typingIn } from "../config/shortcuts.ts";
import { cx } from "../utils/format.ts";
import { BookmarksBar } from "./BookmarksBar.tsx";
import { BrowserEmpty } from "./BrowserEmpty.tsx";
import { DevTools } from "./DevTools.tsx";
import { DEVTOOLS_KEYS, errorCount } from "./devtools.ts";
import { BrowserView } from "./BrowserView.tsx";
import { DriverBar } from "./DriverBar.tsx";
import { PageDialog } from "./PageDialog.tsx";
import { AskReport } from "./AskReport.tsx";
import { RecordBar } from "./RecordBar.tsx";
import { ReportForm } from "./ReportForm.tsx";
import { ReportView } from "./ReportView.tsx";
import { Toolbar } from "./Toolbar.tsx";
import { shownUrl, tabLabel, useAddressBar } from "./useAddressBar.ts";
import { useBrowser } from "./useBrowser.ts";
import { useBugReports } from "./useBugReports.ts";
import { useCopyText } from "./useCopyText.ts";
import { useScreenshot } from "./useScreenshot.ts";
// The panel's own rules, out of the page's first stylesheet (styles/index.css says why).
import "../styles/browser-panel.css";

export { shownUrl, tabLabel };

// onAttach: hands a saved picture to the message box. Without it (a page with no message box) there's no camera.
// project: the id of the project you're in, whose last page the address bar suggests.
// onPopOut: moves the browser to a window of its own (popout.ts); given on the stage only.
// alone: it's in that window (BrowserWindow.tsx), where the X closes the window.
export const BrowserPanel = memo(function BrowserPanel({ onHide, onPopOut, alone, onAttach, project }: { onHide: () => void; onPopOut?: () => void; alone?: boolean; onAttach?: (shot: BrowserScreenshot) => void | Promise<void>; project?: string }) {
  const { state, frames, dropped, console: lines, network, error: unreachable, refresh, setState, setBookmarks } = useBrowser(true);
  const tabs = state?.tabs ?? [];
  const front = tabs.find((t) => t.id === state?.front) ?? null;
  const bookmarks = state?.bookmarks ?? [];

  const [problem, setProblem] = useState(""); // what the server said no to, shown by the address bar
  // An answer the server turned down: a closed tab means the tabs have changed, so ask again.
  const fail = (e: unknown) => {
    setProblem(errorText(e));
    if (statusOf(e) === 404 || statusOf(e) === 503) void refresh();
  };
  const addr = useAddressBar({ front, bookmarks, project, refresh, setBookmarks, setProblem, fail });

  const newTab = async () => {
    setProblem("");
    try { await openTab(); await refresh(); addr.setEditing(false); addr.address.current?.focus(); } catch (e) { fail(e); }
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
  const shot = useScreenshot({ front, onAttach, setProblem, fail });
  const { said, setSaid } = shot;
  // What a page's dialog says, for a screen reader, when its bar didn't take the keyboard (PageDialog.tsx).
  const [announced, setAnnounced] = useState("");

  // The front tab's size and colour scheme.
  const look = async (change: Partial<BrowserEmulation>) => {
    if (!front) return;
    setProblem("");
    try { await emulate(front.id, change); } catch (e) { fail(e); }
  };

  // The developer tools under the page, open or not as you left them.
  const [devtools, setDevtools] = useState(() => storeGet(DEVTOOLS_KEYS.open) === "1");
  const showDevtools = (open: boolean) => { setDevtools(open); storeSet(DEVTOOLS_KEYS.open, open ? "1" : "0"); };
  const errors = errorCount(lines);

  // Bug reports: recording the front tab, the list of those made, and the one being looked at.
  const reports = useBugReports({ state, front, setProblem, fail, say: setSaid });
  const { recording, lookback, looking, viewing, setViewing } = reports;

  // Copying the page's text: said where you can see it and, for a screen reader, in the panel's live region.
  const copy = useCopyText({ front, setProblem, fail, say: (s) => { setSaid(s); setAnnounced(s); } });
  // ⇧⌘C (Ctrl+Shift+C) anywhere in the panel but a field copies the page's text. (In the page
  // itself, BrowserView.tsx hears it, and ⌘C for the selection.)
  const keyed = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || typingIn(e.target) || !front) return;
    if (modKey(e, onMac()) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "c") { e.preventDefault(); void copy.copy("page"); }
  };

  const off = state && !state.available;
  // A crew member is using the tab that's showing: you watch until you take over.
  const locked = !!front && state?.driver.kind === "crew" && state.driver.tab === front.id;
  return (
    // It's on the stage (BrowserStage.tsx), so it has no rail to close to: its head is the strip of
    // its tabs, with New tab after them and, at the end, the X that closes the browser.
      <section className="browser" aria-label="Browser" onKeyDown={keyed}>
        {/* (Always here, empty until there's something to say: a live region is read when its words change, not when it arrives with them.) */}
        <div className="sr-only browser-announce" role="status" aria-live="polite">{announced}</div>
        <div className="browser-head">
          {tabs.length === 0 ? <span className="browser-name"><Icon name="globe" /><span>Browser</span></span> : (
          <div className="browser-tabs" role="tablist" aria-label="Browser tabs">
            {tabs.map((t) => {
              const label = tabLabel(t);
              return (
                <span key={t.id} className={cx("browser-tab", t.id === front?.id && "selected")}>
                  <button type="button" role="tab" aria-selected={t.id === front?.id} title={t.crew ? `${t.crew.name}'s tab: ${shownUrl(t.url) || label}` : shownUrl(t.url) || label} onClick={() => void choose(t.id)}>
                    {t.loading && <span className="browser-tab-busy" aria-hidden="true" />}
                    {t.crew && <span className="browser-tab-crew" aria-label={`${t.crew.name}'s tab:`}>{t.crew.emoji ?? "✦"}</span>}
                    {t.crashed ? <span className="browser-tab-flag" aria-label="Crashed:" title="This page crashed">!</span>
                      : t.dialog && <span className="browser-tab-flag" aria-label="Waiting for your answer:" title="This page is showing a dialog">?</span>}{label}
                  </button>
                  <button type="button" className="att-x" aria-label={`Close ${label}`} title="Close this tab" onClick={() => void close(t.id)}>×</button>
                </span>
              );
            })}
          </div>
          )}
          {!off && <button type="button" className="hist-icon" aria-label="New tab" title="New tab" onClick={() => void newTab()}><Icon name="plus" /></button>}
          {onPopOut && <button type="button" className="hist-icon browser-out" aria-label="Move to its own window" title="Move the browser to a window of its own. Closing that window brings it back here." onClick={onPopOut}><Icon name="expand" /></button>}
          <button type="button" className="hist-icon browser-close" aria-label="Close the browser" title={alone ? "Close this window. The browser goes back beside the conversation, and its tabs stay open." : "Close the browser (Esc). Its tabs stay open."} onClick={onHide}><Icon name="x" /></button>
        </div>
        {off ? (
          <div className="browser-off" role="status">
            <b>The browser can't start here</b>
            <p>{state.reason || "No Chrome was found on this computer."}</p>
            <p>Set <code>OUTPOST_CHROME</code> to the path of Chrome (or Chromium, or Edge) and start the outpost again.</p>
          </div>
        ) : (
          <>
            <Toolbar front={front} locked={locked} problem={problem} addr={addr} reports={reports} copy={copy} shot={onAttach ? shot : undefined}
              devtools={devtools} errors={errors} onDevtools={showDevtools} onHistory={(how) => void history(how)} onLook={(c) => void look(c)} onError={fail} />
            <BookmarksBar bookmarks={bookmarks} onOpen={(url, newTab) => void addr.openMark(url, newTab)}
              onRename={(id, title) => void addr.changeMarks(renameBookmark(id, title))}
              onRemove={(id) => void addr.changeMarks(removeBookmark(id))}
              onMove={(id, to) => void addr.changeMarks(moveBookmark(id, to))} />
            {problem && <div className="form-error browser-error" role="alert">{problem}</div>}
            {said && !problem && <div className="browser-said" role="status">{said}</div>}
            {unreachable && !state && <div className="form-error browser-error" role="alert">{unreachable}</div>}
            {state && <DriverBar state={state} front={front?.id} onState={setState} onShow={(id) => void choose(id)} onError={fail} />}
            {recording && <RecordBar recording={recording} front={front?.id} onShow={(id) => void choose(id)} onError={fail}
              onSaved={(r) => { setSaid(`Saved the bug report “${r.title}”.`); setViewing(r.id); }} />}
            {reports.asking && <AskReport onClose={() => reports.setAsking(false)} onError={fail} />}
            {looking && lookback && !recording && (
              <ReportForm label="Report what just happened" busy={reports.lookBusy} wrong back="Cancel" onBack={() => reports.setLooking(false)} onSave={(f) => void reports.reportBack(f)} />
            )}
            {viewing
              ? <ReportView key={viewing} id={viewing} onClose={() => setViewing(null)} onDeleted={() => { setViewing(null); setSaid("Deleted the bug report."); }} onError={fail} />
              : front
              ? <>
                  {front.dialog && <PageDialog key={`${front.id} ${front.dialog.type} ${front.dialog.message}`} tab={front.id} dialog={front.dialog} onError={fail} say={setAnnounced} />}
                  {front.crashed && (
                    <div className="browser-crashed" role="alert">
                      <span>This page crashed. Reload it, or go somewhere else from the address bar.</span>
                      {!locked && <button type="button" className="btn small primary" onClick={() => void history("reload")}>Reload</button>}
                    </div>
                  )}
                  <BrowserView key={front.id} tab={front.id} frames={frames} dropped={dropped} onError={fail} onEscape={addr.toAddress} onCopy={(what) => void copy.copy(what)} locked={locked}
                    stopped={front.crashed ? "It crashed: reload it to use it." : front.dialog ? "It's showing a dialog: answer that to use the page." : undefined}
                    fixed={!!front.emulation && front.emulation.size !== "fit"} />
                  {devtools && <DevTools tab={front.id} lines={lines} requests={network} locked={locked} onClose={() => showDevtools(false)} onError={fail} />}
                </>
              : state && <BrowserEmpty project={project} onGo={addr.pick} />}
          </>
        )}
      </section>
  );
});
