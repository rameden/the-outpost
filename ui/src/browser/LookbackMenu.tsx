// The last five minutes (src/shared/bugreport.ts: BrowserLookback): the clock in the Browser
// panel's toolbar. Off, its menu turns it on. On, the clock is lit for as long as it keeps
// anything (so you can always see it's on), and its menu reports what just happened on the front
// tab, pauses it (dropping what it had) or turns it off.
//
// The buffer is the outpost's, not this window's: the browser's state carries it, so every window
// shows the same.

import type { BrowserLookback } from "../../../src/shared/bugreport.ts";
import { IconButton, Menu, MenuItem } from "../parts/parts.tsx";
import { usePopover } from "../hooks/usePopover.ts";
import { setLookback } from "../services/browser.service.ts";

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
    <span className="browser-menu-at" ref={menu.box}>
      <IconButton icon="clock" className="browser-lookback-toggle" on={keeping} aria-haspopup="menu" aria-expanded={menu.open}
        label={`The last five minutes: ${said.toLowerCase()}`}
        title={lookback ? `${said}. Report what just happened, pause, or turn it off.` : "Keep the last five minutes of your tabs, so a bug that already happened can still be reported"}
        onClick={() => menu.setOpen((o) => !o)} />
      {menu.open && (
        <Menu className="browser-menu browser-lookback-menu" label="The last five minutes">
          {!lookback ? (
            <>
              <div className="browser-menu-note">Keeps what you do on your own tabs, with pictures, the console and requests, in memory only. Nothing is saved until you report it.</div>
              <MenuItem onClick={() => void change({ on: true })}>Keep the last five minutes</MenuItem>
            </>
          ) : (
            <>
              <div className="browser-menu-note">{lookback.held ? "A recording is under way: it keeps everything itself. This starts again, empty, when it ends." : said}</div>
              <MenuItem disabled={!keeping || !canReport}
                title={canReport ? undefined : "Only your own tabs are kept, not this one"}
                onClick={() => { menu.setOpen(false); onChosen?.(); onReport(); }}>Report what just happened…</MenuItem>
              {lookback.paused
                ? <MenuItem onClick={() => void change({ paused: false })}>Resume</MenuItem>
                : <MenuItem disabled={!!lookback.held} meta="Drops what it has" onClick={() => void change({ paused: true })}>Pause</MenuItem>}
              <MenuItem onClick={() => void change({ on: false })}>Turn off</MenuItem>
            </>
          )}
        </Menu>
      )}
    </span>
  );
}
