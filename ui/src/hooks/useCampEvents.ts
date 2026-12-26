import { useEffect, useState } from "react";
import { CAMP_HEARD, eventsUrl } from "../services/api.service.ts";
import { handleEvent, type Connection } from "../services/camp.service.ts";
import { noteServerBuild } from "../services/build.service.ts";
import type { FeedStore } from "../feed/store.ts";
import type { CampEvent, SseHello, SseReplayDone } from "../types/camp.ts";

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
// Fallback if an older server never sends `replay_done`: long enough that slow replays finish on
// `replay_done` first, while ensuring live notifications and reconciliation aren't stuck forever.
const REPLAY_FALLBACK_MS = 30_000;

// The live stream. The server replays its saved feed after every (re)connect (to a page still on
// the same start of the camp, only what came after the last event it has); events already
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
    let replaying = true; // the saved feed arrives right after hello until replay_done; only live events notify
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let giveUp: ReturnType<typeof setTimeout> | undefined; // not on trying: on saying "reconnecting"
    let replayFallback: ReturnType<typeof setTimeout> | undefined;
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
      clearTimeout(replayFallback);
      markDown();
      open();
    };
    const silent = () => Date.now() - heard > SILENT_MS;

    const open = () => {
      // Once connected, a new stream says how far the page had got, and with which start of the camp
      // (the browser's own retries say both themselves, by the events' ids).
      const stream = new EventSource(bootId ? eventsUrl(store.getState().lastSeq, bootId) : eventsUrl());
      es = stream;
      heard = Date.now();
      // Per-connection reconciliation snapshot captured on hello and applied when this same
      // connection finishes replay (`replay_done`, or after REPLAY_FALLBACK_MS on an older server).
      let pendingClose: { openNow: string[]; running?: string[] } | null = null;
      const finishReplay = (running?: string[]) => {
        clearTimeout(replayFallback);
        replayFallback = undefined;
        replaying = false;
        const pending = pendingClose;
        pendingClose = null;
        const active = running ?? pending?.running;
        if (pending && active) store.closeRuns(pending.openNow.filter((id) => !active.includes(id)));
      };

      stream.addEventListener("ping", () => {
        if (gone || stream !== es) return;
        heard = Date.now();
      });
      stream.addEventListener("hello", (m) => {
        if (gone || stream !== es) return;
        heard = Date.now();
        const hello = JSON.parse((m as MessageEvent).data) as SseHello;
        if (bootId && (hello.bootId !== bootId || hello.missed)) store.reset();
        bootId = hello.bootId;
        noteServerBuild(hello.build);
        tries = 0;
        down = false;
        clearTimeout(giveUp);
        setConn("live");
        window.dispatchEvent(new Event(CAMP_HEARD)); // what waited for the camp (a note's save) goes now
        replaying = true;
        // Runs open here that the camp says have finished, though their end isn't in the replay (a
        // conversation moved to another outpost takes its runs' events with it). Remember them now
        // and reconcile once the server sends replay_done (so replay always closes the ones it can,
        // with their real outcome). Only runs already open now: one that starts meanwhile is live.
        pendingClose = { openNow: Object.keys(store.getState().open), running: hello.running };
        clearTimeout(replayFallback);
        replayFallback = setTimeout(() => {
          if (!gone && stream === es) finishReplay();
        }, REPLAY_FALLBACK_MS);
        refresh();
      });
      stream.addEventListener("replay_done", (m) => {
        if (gone || stream !== es) return;
        heard = Date.now();
        const done = JSON.parse((m as MessageEvent).data) as SseReplayDone;
        finishReplay(done.running);
      });
      stream.onmessage = (m) => {
        if (gone || stream !== es) return;
        heard = Date.now();
        handleEvent(store, JSON.parse(m.data) as CampEvent, { replaying, refresh });
      };
      stream.onerror = () => {
        if (gone || stream !== es) return;
        clearTimeout(replayFallback);
        replayFallback = undefined;
        pendingClose = null;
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
      gone = true; es?.close(); clearTimeout(replayFallback); clearTimeout(retry); clearTimeout(giveUp); clearInterval(watch);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [store, refresh]);
  return conn;
}
