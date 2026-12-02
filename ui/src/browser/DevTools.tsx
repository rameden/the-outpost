// The devtools under the page: the front tab's Console and Network, as a real browser's would show
// them, for debugging what you're previewing. It opens from the toolbar's </> button (which shows
// the error count while it's closed), follows whichever tab is in front, and is as tall as you
// drag its top edge. Whether it's open, which half shows and its height are kept in this browser.
//
// Everything it shows came from the outpost's own Chrome over the browser's stream (useBrowser);
// a request's headers and body are asked for when you open its details. None of it is the crew's.

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { BrowserConsoleLine, BrowserRequest } from "../../../src/shared/browser.ts";
import { Icon } from "../components/bits.tsx";
import { storeGet, storeSet } from "../services/api.service.ts";
import { cx } from "../utils/format.ts";
import { ConsolePane } from "./ConsolePane.tsx";
import { DEVTOOLS_HEIGHT, DEVTOOLS_KEYS, errorCount } from "./devtools.ts";
import { NetworkPane } from "./NetworkPane.tsx";

export type DevToolsTab = "console" | "network";
export const devtoolsTabKept = (): DevToolsTab => (storeGet(DEVTOOLS_KEYS.tab) === "network" ? "network" : "console");
const heightKept = () => { const n = Number(storeGet(DEVTOOLS_KEYS.height)); return Number.isFinite(n) && n >= DEVTOOLS_HEIGHT.min ? n : DEVTOOLS_HEIGHT.fallback; };
const STEP = 24; // an arrow key on the edge

// tab: the front tab's id. locked: a crew member is using it, so nothing is run in it.
export function DevTools({ tab, lines, requests, locked, onClose, onError }: {
  tab: string; lines: BrowserConsoleLine[]; requests: BrowserRequest[]; locked: boolean; onClose: () => void; onError: (e: unknown) => void;
}) {
  const [shown, setShown] = useState<DevToolsTab>(devtoolsTabKept);
  const show = (t: DevToolsTab) => { setShown(t); storeSet(DEVTOOLS_KEYS.tab, t); };
  const errors = errorCount(lines);

  // Its height: dragged by the edge above it, never so tall the page has no room.
  const [height, setHeight] = useState(heightKept);
  const box = useRef<HTMLDivElement>(null);
  // (A panel not laid out yet, or not at all, has no height to go by.)
  const most = () => { const room = box.current?.parentElement?.clientHeight ?? 0; return room > 0 ? Math.max(DEVTOOLS_HEIGHT.min, room - 140) : Infinity; };
  const fit = (h: number) => Math.round(Math.min(most(), Math.max(DEVTOOLS_HEIGHT.min, h)));
  const keep = (h: number) => { setHeight(h); storeSet(DEVTOOLS_KEYS.height, String(h)); };
  const drag = useRef<{ y: number; h: number } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { y: e.clientY, h: height };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => { if (drag.current) setHeight(fit(drag.current.h - (e.clientY - drag.current.y))); };
  const up = () => { if (drag.current) { drag.current = null; keep(height); } };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === "ArrowUp" ? STEP : e.key === "ArrowDown" ? -STEP : 0;
    if (by) { e.preventDefault(); keep(fit(height + by)); }
    else if (e.key === "Home") { e.preventDefault(); const top = most(); if (Number.isFinite(top)) keep(top); }
    else if (e.key === "End") { e.preventDefault(); keep(DEVTOOLS_HEIGHT.min); }
  };
  // (The panel shrinking leaves it no taller than fits.)
  useEffect(() => { const h = fit(height); if (h !== height) setHeight(h); }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="browser-devtools" ref={box} style={{ height }} role="region" aria-label="Developer tools">
      <div className="browser-devtools-edge" role="separator" tabIndex={0} aria-orientation="horizontal" aria-label="Resize the developer tools"
        aria-valuenow={height} aria-valuemin={DEVTOOLS_HEIGHT.min} title="Drag to resize. Double-click to set it back."
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}
        onDoubleClick={() => keep(fit(DEVTOOLS_HEIGHT.fallback))} />
      <div className="browser-devtools-head">
        <div role="tablist" aria-label="Developer tools" className="browser-devtools-tabs">
          {(["console", "network"] as const).map((t) => (
            <button key={t} type="button" role="tab" id={`devtools-${t}`} aria-selected={shown === t} aria-controls={`devtools-${t}-pane`}
              className={cx("browser-devtools-tab", shown === t && "selected")} onClick={() => show(t)}>
              {t === "console" ? "Console" : "Network"}
              {t === "console" && errors > 0 && <span className="browser-devtools-count bad" aria-label={`${errors} ${errors === 1 ? "error" : "errors"}`}>{errors}</span>}
              {t === "network" && requests.length > 0 && <span className="browser-devtools-count" aria-hidden="true">{requests.length}</span>}
            </button>
          ))}
        </div>
        <button type="button" className="hist-icon" aria-label="Close the developer tools" title="Close the developer tools" onClick={onClose}><Icon name="x" /></button>
      </div>
      <div className="browser-devtools-body" role="tabpanel" id={`devtools-${shown}-pane`} aria-labelledby={`devtools-${shown}`}>
        {shown === "console"
          ? <ConsolePane tab={tab} lines={lines} locked={locked} onError={onError} />
          : <NetworkPane tab={tab} requests={requests} onError={onError} />}
      </div>
    </div>
  );
}
