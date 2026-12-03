// The Browser panel's toolbar: back, forward and reload, the address bar with its star and
// suggestions (useAddressBar.ts), the size menu (ViewportMenu.tsx), the … menu that holds the bug
// report buttons, copying the page's text (useCopyText.ts) and the developer tools' (folded into it
// where the panel is narrow: styles/browser.css), the camera (useScreenshot.ts) and "open in your
// own browser".

import { useRef } from "react";
import type { BrowserEmulation, BrowserTab } from "../../../src/shared/browser.ts";
import { Icon } from "../components/bits.tsx";
import { onMac } from "../config/shortcuts.ts";
import { usePopover } from "../hooks/usePopover.ts";
import { cx, when } from "../utils/format.ts";
import { keysFor } from "./copying.ts";
import { LookbackMenu } from "./LookbackMenu.tsx";
import { openable, type AddressBar } from "./useAddressBar.ts";
import type { BugReports } from "./useBugReports.ts";
import type { CopyText } from "./useCopyText.ts";
import type { Screenshot } from "./useScreenshot.ts";
import { ViewportMenu } from "./ViewportMenu.tsx";

type Props = {
  front: BrowserTab | null;
  locked: boolean; // a crew member is using the front tab
  problem: string;
  addr: AddressBar;
  reports: BugReports;
  copy: CopyText;
  shot?: Screenshot; // absent where there's no message box to attach a picture to
  devtools: boolean;
  errors: number;
  onDevtools: (open: boolean) => void;
  onHistory: (how: "back" | "forward" | "reload") => void;
  onLook: (change: Partial<BrowserEmulation>) => void;
  onError: (e: unknown) => void;
};

export function Toolbar({ front, locked, problem, addr, reports: br, copy, shot, devtools, errors, onDevtools, onHistory, onLook, onError }: Props) {
  const { suggestions, active, marked } = addr;
  const { recording, reportsMenu, reports } = br;
  const moreMenu = usePopover(); // the … menu, where the panel is narrow
  // Something in the … menu was chosen: it closes, and the keyboard goes back to its button.
  const moreToggle = useRef<HTMLButtonElement>(null);
  const chosen = () => { if (!moreMenu.open) return; moreMenu.setOpen(false); moreToggle.current?.focus(); };
  const copyMenu = usePopover();
  const mac = onMac();
  return (
    <form className="browser-bar" onSubmit={(e) => void addr.go(e)}>
      <button type="button" className="hist-icon" aria-label="Back" title="Back" disabled={!front?.canGoBack} onClick={() => onHistory("back")}><Icon name="chevronLeft" /></button>
      <button type="button" className="hist-icon" aria-label="Forward" title="Forward" disabled={!front?.canGoForward} onClick={() => onHistory("forward")}><Icon name="chevronRight" /></button>
      <button type="button" className="hist-icon" aria-label="Reload" title="Reload" disabled={!front} onClick={() => onHistory("reload")}><Icon name="refresh" /></button>
      <input ref={addr.address} className="browser-address" aria-label="Address" value={addr.draft} placeholder="An address, like localhost:5173"
        spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" aria-invalid={!!problem || undefined}
        role="combobox" aria-autocomplete="list" aria-controls="browser-suggestions" aria-expanded={suggestions.length > 0}
        aria-activedescendant={active >= 0 && suggestions[active] ? `browser-suggestion-${active}` : undefined}
        onChange={addr.change} onFocus={addr.focus} onBlur={addr.blur} onKeyDown={addr.key} />
      <button type="button" className={cx("hist-icon browser-star", marked && "on")} aria-pressed={!!marked} disabled={!addr.markable}
        aria-label={marked ? "Remove the bookmark" : "Bookmark this page"} title={marked ? `Remove the bookmark “${marked.title}”` : "Bookmark this page"}
        onClick={addr.star}><Icon name="star" /></button>
      {suggestions.length > 0 && (
        <ul className="popover browser-suggestions" id="browser-suggestions" role="listbox" aria-label="Suggestions">
          {suggestions.map((sg, i) => (
            <li key={sg.url} id={`browser-suggestion-${i}`} role="option" aria-selected={i === active} className={i === active ? "mention-item active" : "mention-item"}
              onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => addr.setActive(i)} onClick={() => addr.pick(sg.url)}>
              <span className="browser-suggestion-url">{sg.label}</span>
              <small>{sg.kind === "server" ? `Dev server${sg.detail ? ` · ${sg.detail}` : ""}` : sg.detail ?? "Recent"}</small>
            </li>
          ))}
        </ul>
      )}
      <ViewportMenu emulation={front?.emulation} disabled={!front || locked} onChange={onLook} />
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
            onClick={() => { chosen(); void br.record(); }}><Icon name="record" /></button>
          <input ref={br.importFile} type="file" accept=".zip,application/zip" hidden aria-label="A bug report's file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void br.importFrom(f); }} />
          <LookbackMenu lookback={br.lookback} canReport={!!front && !front.crew} onReport={() => { br.setViewing(null); br.setLooking(true); }} onError={onError} onChosen={chosen} />
          <span className="browser-shot" ref={reportsMenu.box}>
            <button type="button" className="hist-icon" aria-label="Bug reports" aria-haspopup="menu" aria-expanded={reportsMenu.open} title="Bug reports: the ones you've recorded, and the ones sent to you"
              onClick={() => reportsMenu.setOpen((o) => !o)}><Icon name="list" /></button>
            {reportsMenu.open && (
              <div className="popover browser-shot-menu browser-reports-menu" role="menu" aria-label="Bug reports">
                {reports === null ? <div className="browser-look-head">Looking…</div>
                  : reports.length === 0 ? <div className="browser-look-head">No bug reports yet. Record one with the button beside this.</div>
                  : reports.map((r) => (
                    <button key={r.id} type="button" role="menuitem" className="mention-item" onClick={() => { reportsMenu.setOpen(false); chosen(); br.setViewing(r.id); }}>
                      <span>{r.title}</span>
                      <small>{when(r.created)} · {r.steps} {r.steps === 1 ? "step" : "steps"}{r.failed ? ` · ${r.failed} failed` : ""}{r.errors ? ` · ${r.errors} ${r.errors === 1 ? "error" : "errors"}` : ""}{r.from ? ` · ${r.from === "link" ? "sent in" : "imported"}` : ""}</small>
                    </button>
                  ))}
                <div className="browser-reports-from" role="group" aria-label="From someone else">
                  <button type="button" role="menuitem" className="mention-item" title="A report someone recorded with the Outpost Recorder extension and sent you as a file" onClick={() => { reportsMenu.setOpen(false); chosen(); br.importFile.current?.click(); }}><span>Import a report…</span></button>
                  <button type="button" role="menuitem" className="mention-item" title="Make a one-time link someone without a key can send a report through" onClick={() => { reportsMenu.setOpen(false); chosen(); br.setAsking(true); }}><span>Ask for a bug report…</span></button>
                </div>
              </div>
            )}
          </span>
          <span className="browser-shot" ref={copyMenu.box}>
            <button type="button" className="hist-icon browser-copy-toggle" aria-label="Copy text from the page" aria-haspopup="menu" aria-expanded={copyMenu.open}
              disabled={!front || copy.copying} aria-busy={copy.copying || undefined}
              title={`Copy the page's text (${keysFor(mac, "C", true)}), or what's selected in it (${keysFor(mac, "C")} in the page)`}
              onClick={() => copyMenu.setOpen((o) => !o)}><Icon name="copy" /></button>
            {copyMenu.open && (
              <div className="popover browser-shot-menu" role="menu" aria-label="Copy">
                <button type="button" role="menuitem" className="mention-item" aria-keyshortcuts={mac ? "Shift+Meta+C" : "Control+Shift+C"}
                  onClick={() => { copyMenu.setOpen(false); chosen(); void copy.copy("page"); }}><span>Copy page text</span><small>{keysFor(mac, "C", true)}</small></button>
                <button type="button" role="menuitem" className="mention-item" title="What's selected in the page: drag across text in it to select some"
                  onClick={() => { copyMenu.setOpen(false); chosen(); void copy.copy("selection"); }}><span>Copy selection</span><small>{keysFor(mac, "C")} in the page</small></button>
              </div>
            )}
          </span>
          <button type="button" className={cx("hist-icon browser-devtools-toggle", devtools && "on")} aria-pressed={devtools} disabled={!front}
            aria-label={`Developer tools${!devtools && errors ? `, ${errors} ${errors === 1 ? "error" : "errors"}` : ""}`}
            title={devtools ? "Close the developer tools" : `The page's console and network${errors ? ` (${errors} ${errors === 1 ? "error" : "errors"})` : ""}`}
            onClick={() => { chosen(); onDevtools(!devtools); }}>
            <Icon name="code" />
            {!devtools && errors > 0 && <span className="browser-badge" aria-hidden="true">{errors > 99 ? "99+" : errors}</span>}
          </button>
        </span>
      </span>
      {shot && (
        <span className="browser-shot" ref={shot.shotMenu.box}>
          <button type="button" className="hist-icon" aria-label="Screenshot" disabled={!front || shot.shooting} aria-busy={shot.shooting || undefined}
            title="Attach a picture of what's showing to your message. Shift-click for the whole page."
            onClick={(e) => void shot.shoot(e.shiftKey)}><Icon name="camera" /></button>
          <button type="button" className="hist-icon browser-shot-more" aria-label="Screenshot options" aria-haspopup="menu" aria-expanded={shot.shotMenu.open}
            disabled={!front || shot.shooting} onClick={() => shot.shotMenu.setOpen((o) => !o)}><Icon name="chevron" /></button>
          {shot.shotMenu.open && (
            <div className="popover browser-shot-menu" role="menu" aria-label="Screenshot">
              <button type="button" role="menuitem" className="mention-item" onClick={() => void shot.shoot(false)}><span>Visible area</span></button>
              <button type="button" role="menuitem" className="mention-item" onClick={() => void shot.shoot(true)}><span>Whole page</span><small>Shift-click</small></button>
            </div>
          )}
        </span>
      )}
      {front && openable(front.url)
        ? <a className="hist-icon" href={front.url} target="_blank" rel="noreferrer" aria-label="Open in your own browser" title="Open this page in your own browser"><Icon name="link" /></a>
        : <span className="hist-icon" aria-hidden="true" />}
      {front?.loading && <span className="browser-loading" role="progressbar" aria-label="Loading" />}
    </form>
  );
}
