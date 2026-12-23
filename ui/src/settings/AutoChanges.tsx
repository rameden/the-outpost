// What memory's upkeep did on its own (the levels: keeping.service.ts, levels.service.ts), at the top of
// the Memory page: the last 7 days of automatic changes, each with an undo; the changes waiting out
// their 24 hours (from when you were first shown them), each with a way to stop it or apply it now; and
// the kinds and sources that are asking again since you undid or vetoed two of theirs, each with a way
// to let it act again.
// HoldNote goes round what a waiting card says the change is (children) and adds the line it carries
// when the levels decided on it; HeldLine is a held change in a list: what it is (children) and when it
// applies. Having either in front of you, the whole of it, is what starts its 24 hours (useShownHeld).

import { useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { useShownHeld } from "../hooks/useShownHeld.ts";
import type { CampState, Proposal } from "../types/camp.ts";
import { Banner, Button, SettingsNote, SettingsSub } from "../parts/parts.tsx";
import { dateTime, timeOfDay } from "../utils/format.ts";

type Auto = NonNullable<CampState["memoryAuto"]>;
// "today, 3:40 PM", or the date and time (month first).
const when = (iso: string) => (new Date(iso).toDateString() === new Date().toDateString() ? `today, ${timeOfDay(iso)}` : dateTime(iso));

const appliesWhen = (until?: string) => (until ? when(until) : "24 hours after you're first shown it,");

export function HeldLine({ id, until, says, className, children }: { id: string; until?: string; says: string; className?: string; children: ReactNode }) {
  const line = useShownHeld<HTMLSpanElement>(id, !until);
  return <span className={className} ref={line}>{children} <span className="meta">{`${says} ${appliesWhen(until)} unless you say no`}</span></span>;
}

export function HoldNote({ p, children }: { p: Proposal; children: ReactNode }) {
  const whole = useShownHeld<HTMLDivElement>(p.id, !!p.hold && !p.hold.until);
  if (p.hold) return <div className="mem-card" ref={whole}>{children}<p className="mem-wait-note upkeep-hold">Applies on its own {appliesWhen(p.hold.until)} unless you turn it down ({p.hold.why}).</p></div>;
  return <>{children}{p.mark && p.level === 3 && p.levelWhy && <p className="mem-wait-note">Put to you because {p.levelWhy}.</p>}</>;
}

export function AutoChanges({ auto, refresh }: { auto?: Auto; refresh: () => void }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!auto || (!auto.changes.length && !auto.held.length && !auto.breakers.length)) return null;
  const act = async (key: string, path: string, body: object) => {
    setBusy(key); setError("");
    try { await api(path, body); } catch (e) { setError(errorText(e)); }
    setBusy(""); refresh();
  };
  const live = auto.changes.filter((c) => !c.undone).length, unseen = auto.held.filter((h) => !h.until).length;
  return (
    <section className="upkeep-strip" aria-label="Changed on its own">
      <SettingsSub>Changed on its own <span className="meta">last 7 days{live ? ` · ${live}` : ""}{unseen ? ` · ${unseen} waiting for you to see ${unseen === 1 ? "it" : "them"}` : ""}</span></SettingsSub>
      {auto.setting === "off" && <SettingsNote>Changes on their own are off in Settings → Memory: everything asks you.</SettingsNote>}
      {auto.breakers.length > 0 && (
        <ul className="upkeep-list" aria-label="Asking again">
          {auto.breakers.map((b) => (
            <li key={b.key}>
              <span><b>{b.says}</b> <span className="meta">ask you again: you undid or turned down two of them this week.</span></span>
              <Button small disabled={!!busy} onClick={() => void act(b.key, "/api/memory/auto/raise", { key: b.key })}>Let it act on its own again</Button>
            </li>
          ))}
        </ul>
      )}
      {auto.held.length > 0 && (
        <ul className="upkeep-list" aria-label="Waiting out its 24 hours">
          {auto.held.map((h) => (
            <li key={h.id}>
              <HeldLine id={h.id} until={h.until} says={`· ${h.name} · applies`}>{h.says}</HeldLine>
              <span className="upkeep-acts">
                <Button small disabled={!!busy} onClick={() => void act(h.id, "/api/memory/proposal", { id: h.id, action: "dismiss" })}>Stop it</Button>
                <Button variant="quiet" small disabled={!!busy} onClick={() => void act(h.id, "/api/memory/proposal", { id: h.id, action: "approve" })}>Apply now</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {auto.changes.length > 0 && (
        <ul className="upkeep-list" aria-label="Automatic changes">
          {auto.changes.map((c) => (
            <li key={c.id} className={c.undone ? "undone" : undefined}>
              <span>{c.says} <span className="meta">· {c.name} · {when(c.time)}{c.how === "unvetoed" ? ", after 24 hours with no veto" : ""}</span></span>
              {c.undone ? <span className="meta">Undone{c.skillLeft ? `: ${c.skillLeft}` : ""}</span>
                : <Button small disabled={!!busy} aria-label={`Undo: ${c.says}`} onClick={() => void act(c.id, "/api/memory/auto/undo", { id: c.id })}>{busy === c.id ? "Undoing…" : "Undo"}</Button>}
            </li>
          ))}
        </ul>
      )}
      {error && <Banner tone="bad" title={error} />}
    </section>
  );
}
