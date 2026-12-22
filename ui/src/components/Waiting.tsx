// Chained requests that haven't started: each is waiting for another piece of work to finish.
// If the work it waited on was stopped or failed, it's held rather than started on the back of
// something that didn't land: start it anyway, or take it off.
//
// Chained is the list itself, with its buttons: it lives in the Inbox (Inbox.tsx), with everything
// else that waits on you. Waiting is the one line above the message box wherever you are, so a
// request you queued an hour ago isn't forgotten: how many there are, and the way to the Inbox.

import { useState } from "react";
import { errorText } from "../services/api.service.ts";
import { CAMP_SAYS, sendOnce } from "../services/sendonce.service.ts";
import { plural } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";
import { Banner, Button, WaitingList, WaitingRow } from "../parts/parts.tsx";
import { heldNote, RESTARTED } from "../utils/held.ts";
import { w } from "../utils/words.ts";
import { queueBehind } from "./StatusStack.tsx";

export const chainedOf = (S: CampState) => (S.queued ?? []).filter((q) => q.after);

export function Chained({ S, onOpen, refresh }: { S: CampState; onOpen: (id: string) => void; refresh: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const chained = chainedOf(S);
  if (!chained.length) return null;
  const all = [...S.running, ...S.queued];
  const act = async (path: string, id: string) => {
    setBusy(id); setError("");
    try { await sendOnce(path, { id }, CAMP_SAYS); refresh(); } catch (e) { setError(errorText(e)); }
    setBusy("");
  };
  return (
    <WaitingList>
      {chained.map((q) => {
        const before = all.find((w) => w.id === q.after);
        return (
          <WaitingRow key={q.id} held={!!q.held} title={q.task || q.label} onOpen={() => onOpen(q.id)}
            note={q.held ? heldNote(q.held) : `Starts when ${before?.task ? `"${before.task}"` : "the work before it"} has finished.`}
            actions={<>
              <Button small variant={q.held ? undefined : "primary"} disabled={busy === q.id} title="Start it without waiting any longer" onClick={() => act("/api/queue/release", q.id)}>{q.held ? "Start it anyway" : "Start now"}</Button>
              <Button small disabled={busy === q.id} title="Take it off the queue: it won't run" onClick={() => act("/api/stop", q.id)}>Take it off</Button>
            </>} />
        );
      })}
      {error && <Banner tone="bad" title={error} />}
    </WaitingList>
  );
}

// The line above the message box: what's chained, in a sentence, and the Inbox to start one or take it off.
// here: the run this conversation's queue lines up behind. That line is in the message box's own
// status stack (StatusStack.tsx), with its buttons, so it isn't counted again here.
export function Waiting({ S, onOpenInbox, here }: { S: CampState; onOpenInbox: () => void; here?: string | null }) {
  const shown = new Set(queueBehind(S.queued, here).map((q) => q.id));
  const chained = chainedOf(S).filter((q) => !shown.has(q.id));
  if (!chained.length) return null;
  const held = chained.filter((q) => q.held).length;
  const one = chained.length === 1 ? chained[0] : null;
  return (
    <WaitingList>
      <WaitingRow held={held > 0} title={one ? one.task || one.label : `${chained.length} chained requests are waiting to start`}
        note={held && chained.every((q) => !q.held || q.held === RESTARTED)
          ? `Waiting: the ${w("camp")} was restarted while ${held === 1 ? "the request before this was" : "the requests before them were"} running. ${held === 1 ? "It goes" : "They go"} once you resume that run, or start ${held === 1 ? "it" : "them"} anyway in the Inbox.`
          : held
          ? `${one ? "Held" : `${held} held`}: the work ${held === 1 ? "it was" : "they were"} waiting on didn't finish cleanly. Start ${held === 1 ? "it" : "them"} anyway or take ${held === 1 ? "it" : "them"} off in the Inbox.`
          : `${one ? "Starts" : "Each starts"} when the work before it has finished. Start ${plural(chained.length, "it", "one")} now or take ${plural(chained.length, "it", "one")} off in the Inbox.`}
        actions={<Button small title="Activity, Inbox: everything waiting on you" onClick={onOpenInbox}>Open the inbox</Button>} />
    </WaitingList>
  );
}
