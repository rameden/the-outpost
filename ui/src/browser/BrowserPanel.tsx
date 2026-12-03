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
// Where the panel is narrow, the bug report buttons and the devtools' fold into a … menu in the
// bar (styles/browser.css), so the address keeps its room.

import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { BrowserBookmark, BrowserDevServer, BrowserEmulation, BrowserScreenshot, BrowserTab } from "../../../src/shared/browser.ts";
import type { BugReportSummary } from "../../../src/shared/bugreport.ts";
import { Drawer, Icon } from "../components/bits.tsx";
import { errorText, statusOf, storeGet, storeSet } from "../services/api.service.ts";
import { addBookmark, closeTab, devServers, emulate, frontTab, goHistory, importReport, listReports, moveBookmark, navigate, openTab, removeBookmark, renameBookmark, reportLookback, screenshot, startRecording } from "../services/browser.service.ts";
import { usePopover } from "../hooks/usePopover.ts";
import { cx, when } from "../utils/format.ts";
import { BookmarksBar } from "./BookmarksBar.tsx";
import { DevTools } from "./DevTools.tsx";
import { DEVTOOLS_KEYS, errorCount } from "./devtools.ts";
import { BrowserView } from "./BrowserView.tsx";
import { DriverBar } from "./DriverBar.tsx";
import { PageDialog } from "./PageDialog.tsx";
import { AskReport } from "./AskReport.tsx";
import { LookbackMenu } from "./LookbackMenu.tsx";
import { RecordBar } from "./RecordBar.tsx";
import { ReportForm, type ReportFields } from "./ReportForm.tsx";
import { ReportView } from "./ReportView.tsx";
import { lastAddress, recentAddresses, rememberAddress, suggestionsFor } from "./suggestions.ts";
import { useBrowser } from "./useBrowser.ts";
import { ViewportMenu } from "./ViewportMenu.tsx";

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
const MAX_REPORT_FILE = 32 * 1024 * 1024; // what the server takes for a bug report (reportimport.service.ts)

// onAttach: hands a saved picture to the message box. Without it (a page with no message box) there's no camera.
// project: the id of the project you're in, whose last page the address bar suggests.
export const BrowserPanel = memo(function BrowserPanel({ onHide, onAttach, project }: { onHide: () => void; onAttach?: (shot: BrowserScreenshot) => void; project?: string }) {
  const { state, frames, dropped, console: lines, network, error: unreachable, refresh, setState, setBookmarks } = useBrowser(true);
  const tabs = state?.tabs ?? [];
  const front = tabs.find((t) => t.id === state?.front) ?? null;

  // The address bar shows the front tab's address, until you type in it; what you typed stays
  // until it's gone to, you press Escape, or you switch tabs.
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState(""); // what the server said no to, shown by the address bar
  const address = useRef<HTMLInputElement>(null);
  // Escape in the page gives the keyboard back to the address bar, without opening its suggestions.
  const quietFocus = useRef(false);
  const toAddress = () => { quietFocus.current = true; address.current?.focus(); quietFocus.current = false; };
  const typedNow = useRef(draft);
  typedNow.current = draft;
  useEffect(() => { if (!editing) setDraft(shownUrl(front?.url)); }, [front?.url, editing]);
  useEffect(() => { setEditing(false); setProblem(""); }, [front?.id]);

  // An answer the server turned down: a closed tab means the tabs have changed, so ask again.
  const fail = (e: unknown) => {
    setProblem(errorText(e));
    if (statusOf(e) === 404 || statusOf(e) === 503) void refresh();
  };
  const go = async (ev?: FormEvent, to?: string) => {
    ev?.preventDefault();
    setListed(false);
    const typed = (to ?? draft).trim();
    if (!typed) return;
    setProblem("");
    try {
      if (front) await navigate(front.id, typed);
      else { await openTab(typed); await refresh(); }
      if (typedNow.current.trim() === typed) setEditing(false); // (unless you've typed something else meanwhile)
    } catch (e) { fail(e); }
  };
  // Your own pages (not a crew member's) are remembered for the suggestions, once they've loaded.
  useEffect(() => {
    if (front && !front.crew && !front.loading) rememberAddress(front.url, project);
  }, [front?.url, front?.loading, front?.crew, project]); // eslint-disable-line react-hooks/exhaustive-deps

  // The suggestions under the address bar: asked for each time it gets focus.
  const [listed, setListed] = useState(false);
  const [servers, setServers] = useState<BrowserDevServer[]>([]);
  const [active, setActive] = useState(-1);
  const stored = useMemo(() => (listed ? { last: lastAddress(project), recent: recentAddresses() } : { recent: [] }), [listed, project]);
  const bookmarks = state?.bookmarks ?? [];
  const suggestions = listed ? suggestionsFor({ servers, bookmarks, ...stored, typed: editing ? draft : "" }) : [];
  useEffect(() => { setActive(-1); }, [listed, draft]);
  const asked = useRef(0);
  const focused = () => {
    setListed(true);
    const n = ++asked.current;
    devServers().then((r) => { if (n === asked.current) setServers(r.servers); }).catch(() => { if (n === asked.current) setServers([]); });
  };
  const pick = (url: string) => { setDraft(url); setEditing(true); void go(undefined, url); };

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
  // What a page's dialog says, for a screen reader, when its bar didn't take the keyboard (PageDialog.tsx).
  const [announced, setAnnounced] = useState("");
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

  // Bookmarks. Each change answers the whole list, shown at once; the stream brings the same to
  // every other window.
  const marked = front ? bookmarks.find((b) => b.url === front.url) : undefined;
  const markable = !!front && openable(front.url);
  const changeMarks = async (change: Promise<{ bookmarks: BrowserBookmark[] }>) => {
    setProblem("");
    try { setBookmarks((await change).bookmarks); } catch (e) { fail(e); }
  };
  const star = () => {
    if (!front) return;
    void changeMarks(marked ? removeBookmark(marked.id) : addBookmark(front.url, tabLabel(front)));
  };
  const openMark = async (url: string, newTab: boolean) => {
    setProblem("");
    try {
      if (front && !newTab) await navigate(front.id, url);
      else { await openTab(url); await refresh(); }
    } catch (e) { fail(e); }
  };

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
  const recording = state?.recording;
  const reportsMenu = usePopover();
  const moreMenu = usePopover(); // the … menu, where the panel is narrow
  // Something in the … menu was chosen: it closes, and the keyboard goes back to its button.
  const moreToggle = useRef<HTMLButtonElement>(null);
  const chosen = () => { if (!moreMenu.open) return; moreMenu.setOpen(false); moreToggle.current?.focus(); };
  const [reports, setReports] = useState<BugReportSummary[] | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const record = async () => {
    if (!front || recording) return;
    setProblem(""); setViewing(null);
    try { await startRecording(front.id); } catch (e) { fail(e); }
  };
  // The last five minutes, made a report from the front tab.
  const lookback = state?.lookback;
  const [looking, setLooking] = useState(false);
  const [lookBusy, setLookBusy] = useState(false);
  const reportBack = async (form: ReportFields) => {
    if (!front || lookBusy) return;
    setLookBusy(true); setProblem("");
    try {
      const { report } = await reportLookback(front.id, { title: form.title, actual: form.actual, expected: form.expected, ...(form.wrong !== undefined ? { wrong: form.wrong.trim() || true } : {}) });
      setLooking(false);
      if (report) { setSaid(`Saved the bug report “${report.title}”.`); setViewing(report.id); }
    } catch (e) { fail(e); } finally { setLookBusy(false); }
  };
  // A report from someone else: a file they sent (the recorder extension's .zip), or a link to send one through.
  const [asking, setAsking] = useState(false);
  const importFile = useRef<HTMLInputElement>(null);
  const importFrom = async (file: File | undefined) => {
    if (!file) return;
    setProblem("");
    try {
      if (file.size > MAX_REPORT_FILE) throw new Error("That file is over 32 MB, which is more than a bug report may be.");
      const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^[^,]*,/, "")); r.onerror = () => no(r.error ?? new Error("The file couldn't be read.")); r.readAsDataURL(file); });
      const { report } = await importReport(file.name, data);
      setSaid(`Imported the bug report “${report.title}”.`); setViewing(report.id);
    } catch (e) { fail(e); }
  };
  const reportsOpen = reportsMenu.open;
  useEffect(() => {
    if (!reportsOpen) return;
    let alive = true;
    setReports(null);
    listReports().then((r) => { if (alive) setReports(r.reports); }).catch((e) => { if (alive) { setReports([]); fail(e); } });
    return () => { alive = false; };
  }, [reportsOpen]); // eslint-disable-line react-hooks/exhaustive-deps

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
        {/* (Always here, empty until there's something to say: a live region is read when its words change, not when it arrives with them.) */}
        <div className="sr-only browser-announce" role="status" aria-live="polite">{announced}</div>
        {tabs.length > 0 && (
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
                role="combobox" aria-autocomplete="list" aria-controls="browser-suggestions" aria-expanded={suggestions.length > 0}
                aria-activedescendant={active >= 0 && suggestions[active] ? `browser-suggestion-${active}` : undefined}
                onChange={(e) => { setDraft(e.target.value); setEditing(true); setListed(true); }}
                onFocus={(e) => { e.target.select(); if (!quietFocus.current) focused(); }}
                onBlur={() => setListed(false)}
                onKeyDown={(e) => {
                  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && suggestions.length) {
                    e.preventDefault();
                    const step = e.key === "ArrowDown" ? 1 : -1;
                    // (-1 is the address as you typed it: past either end the choice goes back to it.)
                    setActive((a) => { const next = a + step; return next >= suggestions.length ? -1 : next < -1 ? suggestions.length - 1 : next; });
                  } else if (e.key === "Enter" && active >= 0 && suggestions[active]) {
                    e.preventDefault();
                    pick(suggestions[active].url);
                  } else if (e.key === "Escape" && (listed || editing)) {
                    e.preventDefault();
                    if (suggestions.length && listed) setListed(false);
                    else { setEditing(false); setProblem(""); }
                  }
                }} />
              <button type="button" className={cx("hist-icon browser-star", marked && "on")} aria-pressed={!!marked} disabled={!markable}
                aria-label={marked ? "Remove the bookmark" : "Bookmark this page"} title={marked ? `Remove the bookmark “${marked.title}”` : "Bookmark this page"}
                onClick={star}><Icon name="star" /></button>
              {suggestions.length > 0 && (
                <ul className="popover browser-suggestions" id="browser-suggestions" role="listbox" aria-label="Suggestions">
                  {suggestions.map((sg, i) => (
                    <li key={sg.url} id={`browser-suggestion-${i}`} role="option" aria-selected={i === active} className={i === active ? "mention-item active" : "mention-item"}
                      onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => pick(sg.url)}>
                      <span className="browser-suggestion-url">{sg.label}</span>
                      <small>{sg.kind === "server" ? `Dev server${sg.detail ? ` · ${sg.detail}` : ""}` : sg.detail ?? "Recent"}</small>
                    </li>
                  ))}
                </ul>
              )}
              <ViewportMenu emulation={front?.emulation} disabled={!front || locked} onChange={(c) => void look(c)} />
              <span className="browser-more" ref={moreMenu.box}>
                <button ref={moreToggle} type="button" className={cx("hist-icon browser-more-toggle", moreMenu.open && "on")} aria-expanded={moreMenu.open} aria-controls="browser-more-items"
                  aria-label={`Bug reports and developer tools${!devtools && errors ? `, ${errors} ${errors === 1 ? "error" : "errors"}` : ""}`} title="Bug reports and developer tools"
                  onClick={() => moreMenu.setOpen((o) => !o)}>
                  <Icon name="more" />
                  {!devtools && errors > 0 && <span className="browser-badge" aria-hidden="true">{errors > 99 ? "99+" : errors}</span>}
                </button>
                <span className={cx("browser-more-items", moreMenu.open && "open")} id="browser-more-items">
                  <button type="button" className={cx("hist-icon browser-record-toggle", recording && "on")} aria-pressed={!!recording} disabled={!front || !!front.crew || !!recording}
                    aria-label={recording ? "Recording a bug report" : "Record a bug report"}
                    title={recording ? "Recording: stop it from the bar above the page" : front?.crew ? `This is ${front.crew.name}'s tab: record on one of your own` : "Record what you do on this page as a bug report"}
                    onClick={() => { chosen(); void record(); }}><Icon name="record" /></button>
                  <input ref={importFile} type="file" accept=".zip,application/zip" hidden aria-label="A bug report's file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void importFrom(f); }} />
                  <LookbackMenu lookback={lookback} canReport={!!front && !front.crew} onReport={() => { setViewing(null); setLooking(true); }} onError={fail} onChosen={chosen} />
                  <span className="browser-shot" ref={reportsMenu.box}>
                    <button type="button" className="hist-icon" aria-label="Bug reports" aria-haspopup="menu" aria-expanded={reportsMenu.open} title="Bug reports: the ones you've recorded, and the ones sent to you"
                      onClick={() => reportsMenu.setOpen((o) => !o)}><Icon name="list" /></button>
                    {reportsMenu.open && (
                      <div className="popover browser-shot-menu browser-reports-menu" role="menu" aria-label="Bug reports">
                        {reports === null ? <div className="browser-look-head">Looking…</div>
                          : reports.length === 0 ? <div className="browser-look-head">No bug reports yet. Record one with the button beside this.</div>
                          : reports.map((r) => (
                            <button key={r.id} type="button" role="menuitem" className="mention-item" onClick={() => { reportsMenu.setOpen(false); chosen(); setViewing(r.id); }}>
                              <span>{r.title}</span>
                              <small>{when(r.created)} · {r.steps} {r.steps === 1 ? "step" : "steps"}{r.failed ? ` · ${r.failed} failed` : ""}{r.errors ? ` · ${r.errors} ${r.errors === 1 ? "error" : "errors"}` : ""}{r.from ? ` · ${r.from === "link" ? "sent in" : "imported"}` : ""}</small>
                            </button>
                          ))}
                        <div className="browser-reports-from" role="group" aria-label="From someone else">
                          <button type="button" role="menuitem" className="mention-item" title="A report someone recorded with the Outpost Recorder extension and sent you as a file" onClick={() => { reportsMenu.setOpen(false); chosen(); importFile.current?.click(); }}><span>Import a report…</span></button>
                          <button type="button" role="menuitem" className="mention-item" title="Make a one-time link someone without a key can send a report through" onClick={() => { reportsMenu.setOpen(false); chosen(); setAsking(true); }}><span>Ask for a bug report…</span></button>
                        </div>
                      </div>
                    )}
                  </span>
                  <button type="button" className={cx("hist-icon browser-devtools-toggle", devtools && "on")} aria-pressed={devtools} disabled={!front}
                    aria-label={`Developer tools${!devtools && errors ? `, ${errors} ${errors === 1 ? "error" : "errors"}` : ""}`}
                    title={devtools ? "Close the developer tools" : `The page's console and network${errors ? ` (${errors} ${errors === 1 ? "error" : "errors"})` : ""}`}
                    onClick={() => { chosen(); showDevtools(!devtools); }}>
                    <Icon name="code" />
                    {!devtools && errors > 0 && <span className="browser-badge" aria-hidden="true">{errors > 99 ? "99+" : errors}</span>}
                  </button>
                </span>
              </span>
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
            <BookmarksBar bookmarks={bookmarks} onOpen={(url, newTab) => void openMark(url, newTab)}
              onRename={(id, title) => void changeMarks(renameBookmark(id, title))}
              onRemove={(id) => void changeMarks(removeBookmark(id))}
              onMove={(id, to) => void changeMarks(moveBookmark(id, to))} />
            {problem && <div className="form-error browser-error" role="alert">{problem}</div>}
            {said && !problem && <div className="browser-said" role="status">{said}</div>}
            {unreachable && !state && <div className="form-error browser-error" role="alert">{unreachable}</div>}
            {state && <DriverBar state={state} front={front?.id} onState={setState} onShow={(id) => void choose(id)} onError={fail} />}
            {recording && <RecordBar recording={recording} front={front?.id} onShow={(id) => void choose(id)} onError={fail}
              onSaved={(r) => { setSaid(`Saved the bug report “${r.title}”.`); setViewing(r.id); }} />}
            {asking && <AskReport onClose={() => setAsking(false)} onError={fail} />}
            {looking && lookback && !recording && (
              <ReportForm label="Report what just happened" busy={lookBusy} wrong back="Cancel" onBack={() => setLooking(false)} onSave={(f) => void reportBack(f)} />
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
                  <BrowserView key={front.id} tab={front.id} frames={frames} dropped={dropped} onError={fail} onEscape={toAddress} locked={locked}
                    stopped={front.crashed ? "It crashed: reload it to use it." : front.dialog ? "It's showing a dialog: answer that to use the page." : undefined}
                    fixed={!!front.emulation && front.emulation.size !== "fit"} />
                  {devtools && <DevTools tab={front.id} lines={lines} requests={network} locked={locked} onClose={() => showDevtools(false)} onError={fail} />}
                </>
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
