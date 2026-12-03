// The last five minutes (src/shared/bugreport.ts: BrowserLookback): the clock in the Browser
// panel's toolbar. Off, its menu turns it on. On, the clock is lit for as long as it keeps
// anything (so you can always see it's on), and its menu reports what just happened on the front
// tab, pauses it (dropping what it had) or turns it off.
//
// The buffer is the outpost's, not this window's: the browser's state carries it, so every window
// shows the same.

import type { BrowserLookback } from "../../../src/shared/bugreport.ts";
import { Icon } from "../components/bits.tsx";
import { usePopover } from "../hooks/usePopover.ts";
import { setLookback } from "../services/browser.service.ts";
import { cx } from "../utils/format.ts";

// canReport: the front tab is yours (a crew member's isn't kept). onReport: open the report's form.
// onChosen: something in its menu was chosen (the menu it sits in may close too).
export function LookbackMenu({ lookback, canReport, onReport, onError, onChosen }: {
  lookback?: BrowserLookback; canReport: boolean; onReport: () => void; onError: (e: unknown) => void; onChosen?: () => void;
}) {
  const menu = usePopover();
  const keeping = !!lookback && !lookback.paused && !lookback.held;
  const change = async (o: { on?: boolean; paused?: boolean }) => {
    menu.setOpen(false);
    onChosen?.();
    try { await setLookback(o); } catch (e) { onError(e); }
  };
  const said = !lookback ? "Off" : lookback.paused ? "Paused" : lookback.held ? "Held while recording" : "Keeping the last five minutes";
  return (
    <span className="browser-shot" ref={menu.box}>
      <button type="button" className={cx("hist-icon browser-lookback-toggle", keeping && "on", lookback?.paused && "paused")} aria-haspopup="menu" aria-expanded={menu.open}
        aria-label={`The last five minutes: ${said.toLowerCase()}`}
        title={lookback ? `${said}. Report what just happened, pause, or turn it off.` : "Keep the last five minutes of your tabs, so a bug that already happened can still be reported"}
        onClick={() => menu.setOpen((o) => !o)}>
        <Icon name="clock" />
        {keeping && <span className="browser-lookback-dot" aria-hidden="true" />}
      </button>
      {menu.open && (
        <div className="popover browser-shot-menu browser-lookback-menu" role="menu" aria-label="The last five minutes">
          {!lookback ? (
            <>
              <div className="browser-look-head">Keeps what you do on your own tabs, with pictures, the console and requests, in memory only. Nothing is saved until you report it.</div>
              <button type="button" role="menuitem" className="mention-item" onClick={() => void change({ on: true })}><span>Keep the last five minutes</span></button>
            </>
          ) : (
            <>
              <div className="browser-look-head">{lookback.held ? "A recording is under way: it keeps everything itself. This starts again, empty, when it ends." : said}</div>
              <button type="button" role="menuitem" className="mention-item" disabled={!keeping || !canReport}
                title={canReport ? undefined : "Only your own tabs are kept, not this one"}
                onClick={() => { menu.setOpen(false); onChosen?.(); onReport(); }}><span>Report what just happened…</span></button>
              {lookback.paused
                ? <button type="button" role="menuitem" className="mention-item" onClick={() => void change({ paused: false })}><span>Resume</span></button>
                : <button type="button" role="menuitem" className="mention-item" disabled={!!lookback.held} onClick={() => void change({ paused: true })}><span>Pause</span><small>Drops what it has</small></button>}
              <button type="button" role="menuitem" className="mention-item" onClick={() => void change({ on: false })}><span>Turn off</span></button>
            </>
          )}
        </div>
      )}
    </span>
  );
}
