import { useEffect, useState } from "react";
import { errorText } from "../services/api.service.ts";
import { when } from "../utils/format.ts";
import { holdDebrief, loadDebrief, type Debrief } from "../stores/tickets.store.ts";
import { ReadAloud } from "./ReadAloud.tsx";
import { Banner, Button, Spinner } from "../parts/parts.tsx";
import type { Tracker } from "../utils/tracker.ts";

import { w, many } from "../utils/words.ts";
const n = (count: number, word: string) => `${count} ${count === 1 ? word : many(word)}`;
// The debrief as it's read aloud: the same things in the same order as the page, in sentences.
export function debriefSpeech(d: Debrief): string {
  const say = (x: string) => (/[.!?]$/.test(x.trim()) ? x.trim() : `${x.trim()}.`);
  const list = (title: string, items: string[]) => (items.length ? [`${title}:`, ...items.map(say)] : []);
  return [
    `How the ${w("crew")} did. ${n(d.runs, w("expedition"))} and ${n(d.quests, w("quest"))}, costing $${d.cost.toFixed(2)}.`,
    ...list("Went well", d.well),
    ...list("Could have gone better", d.better),
    ...(!d.well.length && !d.better.length ? ["Nothing stood out either way."] : []),
    ...list("Lessons proposed", d.proposed.map((l) => `${l.name}: ${l.text}`)),
  ].join(" ");
}

// How the crew did on a ticket that's done: what the camp's debrief found, and the lessons it
// put in front of you. stamp: changes when the tickets are read again (a debrief just written says so).
// tracker: a Jira ticket or a Linear issue, which the camp only knows is done when its pull request merges,
// and which may never have been worked on here: nothing is shown for one with no debrief and no work on record.
export function TicketDebrief({ ticketKey, stamp, tracker }: { ticketKey: string; stamp?: unknown; tracker?: Tracker }) {
  const tracked = !!tracker;
  const [d, setD] = useState<Debrief | null>(null);
  const [worked, setWorked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let on = true;
    loadDebrief(ticketKey, tracker).then((r) => { if (on) { setD(r.debrief); setWorked(!!r.worked); } }).catch(() => { /* shown as not written yet */ });
    return () => { on = false; };
  }, [ticketKey, tracker, stamp]);
  async function hold() {
    setBusy(true); setError("");
    try { setD(await holdDebrief(ticketKey, tracker)); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  if (tracked && !d && !worked) return null;
  return (
    <section className="ticket-debrief" aria-label={`How the ${w("crew")} did`}>
      <div className="ticket-debrief__head">
        <h3 className="pc-ticket__h">How the {w("crew")} did</h3>
        {d && !busy && <ReadAloud text={debriefSpeech(d)} what="Debrief" />}
        <Button small disabled={busy} onClick={hold}>{busy ? "Reading the work…" : d ? "Debrief again" : "Debrief now"}</Button>
      </div>
      {error && <Banner tone="bad" title={error} />}
      {busy ? <Spinner label="Reading the work…" />
        : !d ? <p className="pc-ticket__none">Not debriefed yet. The {w("camp")} does it within a couple of minutes of {tracked ? "the ticket's pull request merging" : "a ticket being done"}, if debriefs are on (Settings).</p> : (
        <>
          <p className="pc-ticket__from">{n(d.runs, w("expedition"))} ({d.asks} typed by you) and {n(d.quests, w("quest"))}, costing ${d.cost.toFixed(2)}. Read {when(d.written)}.</p>
          {d.well.length > 0 || d.better.length > 0 || d.proposed.length > 0 ? (
            <dl>
              {d.well.length > 0 && <><dt>Went well</dt><dd><ul>{d.well.map((x, i) => <li key={i}>{x}</li>)}</ul></dd></>}
              {d.better.length > 0 && <><dt>Could have gone better</dt><dd><ul>{d.better.map((x, i) => <li key={i}>{x}</li>)}</ul></dd></>}
              {d.proposed.length > 0 && <><dt>Lessons proposed</dt><dd><ul>{d.proposed.map((l, i) => <li key={i}><b>{l.name}:</b> {l.text}</li>)}</ul></dd></>}
            </dl>
          ) : null}
          {!d.well.length && !d.better.length && <p className="pc-ticket__none">Nothing stood out either way.</p>}
          {d.proposed.length > 0 && <p className="pc-ticket__from">None is kept until you approve it, in Settings under Memory. Once kept, it's in every prompt that {w("crew")} member or project gets.</p>}
        </>
      )}
    </section>
  );
}
