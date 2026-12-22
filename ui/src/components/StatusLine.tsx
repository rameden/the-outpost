// What the page says back to you, just above the message box: "Queued (#2)", "Rated 👍", "Couldn't
// find that file". These lines also go into the feed, but only All runs shows them there (a
// conversation's view is its own runs and nothing else), so without this they were said to nobody.
//
// A plain line goes by itself after a few seconds. Something that went wrong stays until you
// dismiss it.

import { useEffect, useState } from "react";
import { StatusLine as Lines } from "../parts/parts.tsx";
import { errorText, LINK_ANSWERED, LINK_REFUSED, linkRefused, linkRefusedSaid } from "../services/api.service.ts";
import { hear, say } from "../services/bus.service.ts";
import type { FeedStore } from "../feed/store.ts";

const SHOWN_MS = 4000;
const KEPT = 3; // at most this many at once: the oldest makes way

// Say it in both places: the feed (All runs) and the line by the message box.
export function tell(store: FeedStore, text: string, error?: boolean) {
  store.addSys(text);
  say({ do: "tell", text, error, inFeed: true });
}

// The same line when there's no feed to hand: a failed save, a button that didn't work. It
// shows by the message box, and in Settings, until you dismiss it.
export function complain(text: string) {
  say({ do: "tell", text, error: true });
}

// Do the work, then what follows it; if the work fails, say why on that line.
export const tryIt = async (work: () => Promise<unknown>, then: () => void) => {
  try { await work(); then(); } catch (e) { complain(errorText(e)); }
};

type Line = { id: number; text: string; error: boolean; until: number };
let nextId = 1;

// skipFed: leave out lines the feed already shows (All runs).
export function StatusLine({ skipFed }: { skipFed?: boolean } = {}) {
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => hear((ask) => {
    if (ask.do !== "tell" || (skipFed && ask.inFeed)) return;
    const line = { id: nextId++, text: ask.text, error: !!ask.error, until: Date.now() + SHOWN_MS };
    setLines((list) => [...list, line].slice(-KEPT));
  }), [skipFed]);
  // Signed in with the key kept here after the link's was turned down: said by the first of these on the page.
  useEffect(() => {
    const say = () => {
      if (!linkRefused()) return;
      linkRefusedSaid();
      setLines((list) => [...list, { id: nextId++, text: `${LINK_REFUSED} You're still signed in with the one this browser had.`, error: true, until: 0 }]);
    };
    say();
    window.addEventListener(LINK_ANSWERED, say); // (the camp couldn't be asked as the page opened)
    return () => window.removeEventListener(LINK_ANSWERED, say);
  }, []);
  // One clock, for the plain line that's due to go first.
  const due = lines.find((l) => !l.error);
  useEffect(() => {
    if (!due) return;
    const t = setTimeout(() => setLines((list) => list.filter((l) => l.error || l.until > Date.now())), Math.max(0, due.until - Date.now()));
    return () => clearTimeout(t);
  }, [due]);
  // Always on the page, even when empty: a screen reader announces what appears inside it. The
  // catalog's StatusLine draws the lines; .status-line is where it sits.
  return (
    <div className="status-line">
      <Lines items={lines.map((l) => ({ id: l.id, text: l.text, tone: l.error ? "bad" : "info" }))} onDismiss={(id) => setLines((list) => list.filter((x) => x.id !== id))} />
    </div>
  );
}
