import { useEffect, useState } from "react";
import { eventsUrl } from "../services/api.service.ts";
import { handleEvent, type Connection } from "../services/camp.service.ts";
import type { FeedStore } from "../feed/store.ts";
import type { CampEvent } from "../types/camp.ts";

// How long to wait before opening the stream again once the browser has given up on it: a
// second, two, five, then every ten for as long as the page is open.
const RETRY_MS = [1000, 2000, 5000];
const RETRY_STEADY_MS = 10_000;
const OFFLINE_AFTER_MS = 30_000;
const CLOSED = 2; // EventSource.CLOSED

// The live stream. The server replays its saved feed after every (re)connect; events already
// applied are skipped by number. A different bootId means the camp restarted: start over.
//
// A dropped connection the browser retries by itself. An error *answer* (the camp's port giving a
// 401 or 502 while it restarts) it doesn't: the stream is closed for good. So when that happens a
// new one is opened here, after a pause. The camp keeps its link's token across restarts, so the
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

    const open = () => {
      const stream = new EventSource(eventsUrl());
      es = stream;
      stream.addEventListener("hello", (m) => {
        const hello = JSON.parse((m as MessageEvent).data) as { bootId: string };
        if (bootId && hello.bootId !== bootId) store.reset();
        bootId = hello.bootId;
        tries = 0;
        down = false;
        clearTimeout(giveUp);
        setConn("live");
        replaying = true;
        clearTimeout(settle);
        settle = setTimeout(() => { replaying = false; }, 1500);
        refresh();
      });
      stream.onmessage = (m) => handleEvent(store, JSON.parse(m.data) as CampEvent, { replaying, refresh });
      stream.onerror = () => {
        if (gone || stream !== es) return;
        if (!down) {
          down = true;
          setConn("reconnecting");
          giveUp = setTimeout(() => setConn("offline"), OFFLINE_AFTER_MS);
        }
        // Still CONNECTING: the browser is retrying by itself. CLOSED: it won't, so we do.
        if (stream.readyState !== CLOSED) return;
        stream.close();
        clearTimeout(retry);
        retry = setTimeout(open, RETRY_MS[tries++] ?? RETRY_STEADY_MS);
      };
    };
    open();
    return () => { gone = true; es?.close(); clearTimeout(settle); clearTimeout(retry); clearTimeout(giveUp); };
  }, [store, refresh]);
  return conn;
}
