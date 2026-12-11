import { useEffect, useState } from "react";
import { eventsUrl } from "../services/api.service.ts";
import { handleEvent, type Connection } from "../services/camp.service.ts";
import { noteServerBuild } from "../services/build.service.ts";
import type { FeedStore } from "../feed/store.ts";
import type { CampEvent } from "../types/camp.ts";

// How long to wait before opening the stream again once the browser has given up on it: a
// second, two, five, then every ten for as long as the page is open.
const RETRY_MS = [1000, 2000, 5000];
const RETRY_STEADY_MS = 10_000;
const OFFLINE_AFTER_MS = 30_000;
const CLOSED = 2; // EventSource.CLOSED
// The camp sends a "ping" event every 20 seconds. Nothing at all for this long means the connection
// has died without the browser noticing (a laptop that slept, a network that changed): open a new one.
const SILENT_MS = 45_000;
const WATCH_MS = 10_000;

// The live stream. The server replays its saved feed after every (re)connect; events already
// applied are skipped by number. A different bootId means the camp restarted: start over. So does a
// hello that says the page missed events the replay no longer holds (it was away longer than the
// camp's buffer reaches): the feed is built again from the replay, as a reload would, the state is
// read again, and the open conversation too (App reads it again when the store's resets go up).
// Otherwise a run that finished meanwhile would only be closed below, as stopped, without its ending.
//
// A dropped connection the browser retries by itself. An error *answer* (the camp's port giving a
// 401 or 502 while it restarts) it doesn't: the stream is closed for good. So when that happens a
// new one is opened here, after a pause. A connection that has simply gone quiet, with no error at
// all, is told by the camp's pings stopping (see SILENT_MS). The camp keeps its link's token across restarts, so the
// same address works again once it's back.
export function useCampEvents(store: FeedStore, refresh: () => void): Connection {
  const [conn, setConn] = useState<Connection>("connecting");
  useEffect(() => {
    let bootId: string | null = null;
    let replaying = true; // the saved feed arrives right after hello; only new questions should ping
    let settle: ReturnType<typeof setTimeout> | undefined;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let giveUp: ReturnType<typeof setTimeout> | undefined; // not on trying: on saying "reconnecting"
    let tries = 0;
    let down = false;
    let gone = false;
    let heard = Date.now(); // when anything last came down the stream

    const markDown = () => {
      if (down) return;
      down = true;
      setConn("reconnecting");
      giveUp = setTimeout(() => setConn("offline"), OFFLINE_AFTER_MS);
    };
    // Drop the stream and open a new one now (it's been silent, or the network just came back).
    const reopen = () => {
      if (gone) return;
      es?.close();
      clearTimeout(retry);
      markDown();
      open();
    };
    const silent = () => Date.now() - heard > SILENT_MS;

    const open = () => {
      // Once connected, a new stream says how far the page had got (the browser's own retries say so
      // themselves, by the events' ids).
      const stream = new EventSource(eventsUrl(bootId ? store.getState().lastSeq : undefined));
      es = stream;
      heard = Date.now();
      stream.addEventListener("ping", () => { heard = Date.now(); });
      stream.addEventListener("hello", (m) => {
        heard = Date.now();
        const hello = JSON.parse((m as MessageEvent).data) as { bootId: string; build?: string | null; running?: string[]; missed?: boolean };
        if (bootId && (hello.bootId !== bootId || hello.missed)) store.reset();
        bootId = hello.bootId;
        noteServerBuild(hello.build);
        tries = 0;
        down = false;
        clearTimeout(giveUp);
        setConn("live");
        replaying = true;
        // Runs open here that the camp says have finished, though their end isn't in the replay (a
        // conversation moved to another outpost takes its runs' events with it). Once the replay has
        // had its say (it closes the ones it can, with their real outcome), close what's left. Only
        // runs already open now: one that starts meanwhile is live. After a reset there are none.
        const openNow = Object.keys(store.getState().open);
        const running = hello.running;
        clearTimeout(settle);
        settle = setTimeout(() => {
          replaying = false;
          if (running) store.closeRuns(openNow.filter((id) => !running.includes(id)));
        }, 1500);
        refresh();
      });
      stream.onmessage = (m) => { heard = Date.now(); handleEvent(store, JSON.parse(m.data) as CampEvent, { replaying, refresh }); };
      stream.onerror = () => {
        if (gone || stream !== es) return;
        markDown();
        // Still CONNECTING: the browser is retrying by itself. CLOSED: it won't, so we do.
        if (stream.readyState !== CLOSED) return;
        stream.close();
        clearTimeout(retry);
        retry = setTimeout(open, RETRY_MS[tries++] ?? RETRY_STEADY_MS);
      };
    };
    open();
    const watch = setInterval(() => { if (silent()) reopen(); }, WATCH_MS);
    const onOnline = () => reopen(); // the network is back: whatever the old connection was doing is no use now
    const onVisible = () => { if (document.visibilityState === "visible" && silent()) reopen(); };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      gone = true; es?.close(); clearTimeout(settle); clearTimeout(retry); clearTimeout(giveUp); clearInterval(watch);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [store, refresh]);
  return conn;
}
