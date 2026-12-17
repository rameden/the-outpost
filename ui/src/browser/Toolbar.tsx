// The browser's toolbar: back, forward and reload, the address bar with its star and
// suggestions (useAddressBar.ts), the size menu (ViewportMenu.tsx), the … menu that holds the bug
// report buttons, copying the page's text (useCopyText.ts) and the developer tools' (folded into it
// where the panel is narrow: styles/browser.css), the camera (useScreenshot.ts) and "open in your
// own browser".

import { useRef } from "react";
import type { BrowserEmulation, BrowserTab } from "../../../src/shared/browser.ts";
import { Icon, IconButton, Input, Menu, MenuItem, MenuSeparator, SuggestList } from "../parts/parts.tsx";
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
  const errorsBadge = !devtools && errors > 0 ? (errors > 99 ? "99+" : errors) : undefined;
  const errorsSaid = !devtools && errors ? `, ${errors} ${errors === 1 ? "error" : "errors"}` : "";
  return (
    <form className="browser-bar" onSubmit={(e) => void addr.go(e)}>
      <IconButton icon="chevronLeft" label="Back" disabled={!front?.canGoBack} onClick={() => onHistory("back")} />
      <IconButton icon="chevronRight" label="Forward" disabled={!front?.canGoForward} onClick={() => onHistory("forward")} />
      <IconButton icon="refresh" label="Reload" disabled={!front} onClick={() => onHistory("reload")} />
      <Input ref={addr.address} className="browser-address" aria-label="Address" value={addr.draft} placeholder="An address, like localhost:5173"
        spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" aria-invalid={!!problem || undefined}
        role="combobox" aria-autocomplete="list" aria-controls="browser-suggestions" aria-expanded={suggestions.length > 0}
        aria-activedescendant={active >= 0 && suggestions[active] ? `browser-suggestions-${active}` : undefined}
        onChange={addr.change} onFocus={addr.focus} onBlur={addr.blur} onKeyDown={addr.key} />
      <IconButton icon="star" className="browser-star" on={!!marked} aria-pressed={!!marked} disabled={!addr.markable}
        label={marked ? "Remove the bookmark" : "Bookmark this page"} title={marked ? `Remove the bookmark “${marked.title}”` : "Bookmark this page"}
        onClick={addr.star} />
      {suggestions.length > 0 && (
        <SuggestList id="browser-suggestions" kind="mention" label="Suggestions" active={active} onActive={addr.setActive}
          onPick={(s) => addr.pick(s.id)}
          items={suggestions.map((sg) => ({ id: sg.url, label: sg.label, icon: sg.kind === "server" ? "server" as const : "globe" as const,
            meta: sg.kind === "server" ? `Dev server${sg.detail ? ` · ${sg.detail}` : ""}` : sg.detail ?? "Recent" }))} />
      )}
      <ViewportMenu emulation={front?.emulation} disabled={!front || locked} onChange={onLook} />
      <span className="browser-more" ref={moreMenu.box}>
        <IconButton ref={moreToggle} icon="more" className="browser-more-toggle browser-errors" on={moreMenu.open} aria-expanded={moreMenu.open} aria-controls="browser-more-items"
          label={`Bug reports and developer tools${errorsSaid}`} title="Bug reports and developer tools" badge={errorsBadge}
          onClick={() => moreMenu.setOpen((o) => !o)} />
        <span className={cx("browser-more-items", moreMenu.open && "open")} id="browser-more-items">
          <IconButton icon="record" className="browser-record-toggle" on={!!recording} aria-pressed={!!recording} disabled={!front || !!front.crew || !!recording}
            label={recording ? "Recording a bug report" : "Record a bug report"}
            title={recording ? "Recording: stop it from the bar above the page" : front?.crew ? `This is ${front.crew.name}'s tab: record on one of your own` : "Record what you do on this page as a bug report"}
            onClick={() => { chosen(); void br.record(); }} />
          <Input ref={br.importFile} type="file" accept=".zip,application/zip" hidden aria-label="A bug report's file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void br.importFrom(f); }} />
          <LookbackMenu lookback={br.lookback} canReport={!!front && !front.crew} onReport={() => { br.setViewing(null); br.setLooking(true); }} onError={onError} onChosen={chosen} />
          <span className="browser-menu-at" ref={reportsMenu.box}>
            <IconButton icon="list" label="Bug reports" aria-haspopup="menu" aria-expanded={reportsMenu.open} title="Bug reports: the ones you've recorded, and the ones sent to you"
              onClick={() => reportsMenu.setOpen((o) => !o)} />
            {reportsMenu.open && (
              <Menu className="browser-menu browser-reports-menu" label="Bug reports">
                {reports === null ? <div className="browser-menu-note">Looking…</div>
                  : reports.length === 0 ? <div className="browser-menu-note">No bug reports yet. Record one with the button beside this.</div>
                  : reports.map((r) => (
                    <MenuItem key={r.id} className="browser-report-item" onClick={() => { reportsMenu.setOpen(false); chosen(); br.setViewing(r.id); }}>
                      <span>{r.title}</span>
                      <small>{when(r.created)} · {r.steps} {r.steps === 1 ? "step" : "steps"}{r.failed ? ` · ${r.failed} failed` : ""}{r.errors ? ` · ${r.errors} ${r.errors === 1 ? "error" : "errors"}` : ""}{r.from ? ` · ${r.from === "link" ? "sent in" : "imported"}` : ""}</small>
                    </MenuItem>
                  ))}
                <MenuSeparator />
                <div role="group" aria-label="From someone else">
                  <MenuItem title="A report someone recorded with the Outpost Recorder extension and sent you as a file" onClick={() => { reportsMenu.setOpen(false); chosen(); br.importFile.current?.click(); }}>Import a report…</MenuItem>
                  <MenuItem title="Make a one-time link someone without a key can send a report through" onClick={() => { reportsMenu.setOpen(false); chosen(); br.setAsking(true); }}>Ask for a bug report…</MenuItem>
                </div>
              </Menu>
            )}
          </span>
          <span className="browser-menu-at" ref={copyMenu.box}>
            <IconButton icon="copy" label="Copy text from the page" aria-haspopup="menu" aria-expanded={copyMenu.open}
              disabled={!front || copy.copying} aria-busy={copy.copying || undefined}
              title={`Copy the page's text (${keysFor(mac, "C", true)}), or what's selected in it (${keysFor(mac, "C")} in the page)`}
              onClick={() => copyMenu.setOpen((o) => !o)} />
            {copyMenu.open && (
              <Menu className="browser-menu" label="Copy">
                <MenuItem aria-keyshortcuts={mac ? "Shift+Meta+C" : "Control+Shift+C"} meta={keysFor(mac, "C", true)}
                  onClick={() => { copyMenu.setOpen(false); chosen(); void copy.copy("page"); }}>Copy page text</MenuItem>
                <MenuItem title="What's selected in the page: drag across text in it to select some" meta={`${keysFor(mac, "C")} in the page`}
                  onClick={() => { copyMenu.setOpen(false); chosen(); void copy.copy("selection"); }}>Copy selection</MenuItem>
              </Menu>
            )}
          </span>
          <IconButton icon="code" className="browser-errors" on={devtools} aria-pressed={devtools} disabled={!front}
            label={`Developer tools${errorsSaid}`} badge={errorsBadge}
            title={devtools ? "Close the developer tools" : `The page's console and network${errors ? ` (${errors} ${errors === 1 ? "error" : "errors"})` : ""}`}
            onClick={() => { chosen(); onDevtools(!devtools); }} />
        </span>
      </span>
      {shot && (
        <span className="browser-menu-at" ref={shot.shotMenu.box}>
          <IconButton icon="camera" label="Screenshot" disabled={!front || shot.shooting} aria-busy={shot.shooting || undefined}
            title="Attach a picture of what's showing to your message. Shift-click for the whole page."
            onClick={(e) => void shot.shoot(e.shiftKey)} />
          <IconButton icon="chevron" className="browser-shot-more" label="Screenshot options" aria-haspopup="menu" aria-expanded={shot.shotMenu.open}
            disabled={!front || shot.shooting} onClick={() => shot.shotMenu.setOpen((o) => !o)} />
          {shot.shotMenu.open && (
            <Menu className="browser-menu" label="Screenshot">
              <MenuItem onClick={() => void shot.shoot(false)}>Visible area</MenuItem>
              <MenuItem meta="Shift-click" onClick={() => void shot.shoot(true)}>Whole page</MenuItem>
            </Menu>
          )}
        </span>
      )}
      {front && openable(front.url)
        ? <a className="pc-iconbtn" href={front.url} target="_blank" rel="noreferrer" aria-label="Open in your own browser" title="Open this page in your own browser"><Icon name="link" /></a>
        : <span className="browser-bar-gap" aria-hidden="true" />}
      {front?.loading && <span className="browser-loading" role="progressbar" aria-label="Loading" />}
    </form>
  );
}
