// A crew member on a page, said in the conversation: under the stretch of steps whose latest call
// is one of the browser's (browser_open, browser_read…), a small picture of their tab and the two
// ways to it, "Open the browser" and "Take over". The picture is asked for every two seconds while
// the step is going and the row is on screen (the server's /api/browser/thumb: a picture, not a
// place among the tab's watchers), and stays as it last was once the step ends. A step that ended
// before this page saw it has no picture to show, so no row. The browser's own view (BrowserView)
// is never drawn here: that would change the size the tab is drawn at.

import { useEffect, useRef, useState, type RefObject } from "react";
import { browserThumbUrl, errorText } from "../services/api.service.ts";
import { frontTab, takeOver } from "../services/browser.service.ts";
import { CREW_BROWSING, OPEN_BROWSER, say } from "../services/bus.service.ts";
import { nameNow } from "../utils/format.ts";
import type { FeedNode } from "./reducer.ts";

export const THUMB_EVERY_MS = 2000;

// (The Claude Code runtime names its tools mcp__camp__browser_open.)
const ofBrowser = (tool: string) => /(^|__)browser_/.test(tool);

// The tab a stretch of steps is on: its latest tool call's, when that is one of the browser's and
// says which tab. (The call that opens a crew member's first tab can't say: there's no tab yet.)
export function browsingOf(nodes: FeedNode[]): { tab: string; who: string } | null {
  const last = nodes.findLast((n) => n.kind === "tool");
  return last?.kind === "tool" && ofBrowser(last.tool) && last.tab ? { tab: last.tab, who: last.who } : null;
}

// Whether an element is on screen (true where the browser can't say).
function useOnScreen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !ref.current) return;
    const io = new IntersectionObserver((entries) => setSeen(entries.some((e) => e.isIntersecting)));
    io.observe(ref.current);
    return () => io.disconnect();
  }, [ref]);
  return seen;
}

export function BrowsingRow({ tab, who, running }: { tab: string; who: string; running: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  const seen = useOnScreen(row);
  const [shot, setShot] = useState<string | null>(null);
  const [closed, setClosed] = useState<string | null>(null); // the tab the server said has closed
  const [taking, setTaking] = useState(false);
  const kept = useRef<string | null>(null);
  const gone = closed === tab;

  useEffect(() => {
    if (!running || !seen || gone) return;
    let off = false, asking = false;
    const take = async () => {
      if (asking) return; // (a slow picture is waited for, not asked for again)
      asking = true;
      try {
        const r = await fetch(browserThumbUrl(tab));
        if (off) return;
        if (r.status === 404) return setClosed(tab);
        if (!r.ok) return;
        const url = URL.createObjectURL(await r.blob());
        if (off) return URL.revokeObjectURL(url);
        if (kept.current) URL.revokeObjectURL(kept.current);
        kept.current = url;
        setShot(url);
      } catch { /* the server is away: the last picture stays, and the next turn asks again */ }
      finally { asking = false; }
    };
    void take();
    const timer = setInterval(take, THUMB_EVERY_MS);
    // They opened a page just now: its picture is asked for without waiting for the next turn.
    window.addEventListener(CREW_BROWSING, take);
    return () => { off = true; clearInterval(timer); window.removeEventListener(CREW_BROWSING, take); };
  }, [tab, running, seen, gone]);
  useEffect(() => () => { if (kept.current) URL.revokeObjectURL(kept.current); }, []);

  const live = running && !gone;
  if (!shot && !live) return null;

  const open = () => {
    window.dispatchEvent(new Event(OPEN_BROWSER));
    if (!gone) frontTab(tab).catch(() => { /* closed since: the browser opens on what there is */ });
  };
  const take = async () => {
    setTaking(true);
    try { await takeOver(tab); open(); }
    catch (e) { say({ do: "tell", text: errorText(e), error: true }); }
    finally { setTaking(false); }
  };
  const name = nameNow(who);
  return (
    <div className="browsing" ref={row}>
      {shot ? <img className="browsing-shot" src={shot} alt={`${name}'s page`} /> : <div className="browsing-shot waiting" aria-hidden="true" />}
      <div className="browsing-side">
        <div className="browsing-says">
          {live ? <><span className="pill live">Live</span> {name} is on a page in the browser.</>
            : gone ? `${name}'s tab has closed. This is the last picture of it.`
            : `${name} was on this page when the step ended.`}
        </div>
        <div className="browsing-actions">
          <button type="button" className="btn small" onClick={open}>Open the browser</button>
          {live && <button type="button" className="btn small" disabled={taking} title={`Take the page from ${name}: they wait until you give it back`} onClick={take}>Take over</button>}
        </div>
      </div>
    </div>
  );
}
