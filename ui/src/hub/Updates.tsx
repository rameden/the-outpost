// The star chart's Updates panel: how far this checkout's main is behind what's been merged, the
// commits an update would bring, and the button that moves it forward (scripts/launch.ts,
// src/services/outposts/update.service.ts). What's running keeps the code it started with, so
// after an update the panel asks for a restart: the desktop app starts again by itself; under
// npm start it says how.

import { Icon } from "../components/bits.tsx";
import { plural } from "../utils/format.ts";
import { ago } from "./ago.ts";
import type { Updates } from "./hooks/useUpdates.ts";

// The header's button: "Updates", with how many are waiting, or that a restart is.
export function UpdatesButton({ u, pressed, onClick }: { u: Updates; pressed: boolean; onClick: () => void }) {
  const s = u.status;
  const waiting = s && !s.blocked && !s.restart ? s.behind : 0;
  return (
    <button type="button" className="con-tool worded" aria-pressed={pressed} onClick={onClick}
      title={s?.restart ? "Outpost was updated: restart it to use the new code" : waiting ? `${waiting} ${plural(waiting, "update")} to Outpost` : "Look for updates to Outpost"}>
      Updates
      {s?.restart ? <span className="pill live">restart</span> : waiting ? <span className="pill live">{waiting}</span> : null}
    </button>
  );
}

export function UpdatesPanel({ u, onClose }: { u: Updates; onClose: () => void }) {
  const s = u.status;
  const runs = u.stops.reduce((n, x) => n + x.runs, 0);
  const canUpdate = !!s && !s.blocked && !s.error && s.behind > 0 && !s.restart;
  return (
    <aside className="con-panel hub-updates" aria-label="Updates">
      <header>
        <h3>Updates</h3>
        <button type="button" className="con-tool" title="Close (Esc)" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
      </header>
      <div className="con-panel-body" aria-live="polite">
        {!s ? <p className="con-text" role="status">Looking for updates…</p> : <>
          {u.result && <ul className="hub-update-did">{u.result.did.map((d) => <li key={d}>{d}</li>)}</ul>}
          {s.restart ? <>
            <p className="con-text"><b>Restart Outpost to use the update.</b> What's running still has the code it started with ({s.running.slice(0, 7)}); the checkout is now at {s.head.slice(0, 7)}.</p>
            {s.canRestart
              ? <p className="con-quiet">Restarting stops the star chart and the outposts it started, then opens Outpost again.{u.stops.length ? ` That's ${u.stops.map((x) => x.name).join(", ")}.` : ""}</p>
              : <p className="con-quiet">The star chart was started in a terminal: stop it there (Ctrl-C) and run <code>npm start</code> again. Outposts started elsewhere need starting again too.</p>}
            {runs > 0 && <p className="con-error" role="alert">{runs} {plural(runs, "run")} {runs === 1 ? "is" : "are"} going, and restarting now would cut {runs === 1 ? "it" : "them"} off.</p>}
            {u.result?.appAgain && <p className="con-quiet">{u.result.appAgain}</p>}
          </> : s.blocked ? (
            <p className="con-text">{s.blocked}</p>
          ) : s.error ? null : s.behind ? (
            <p className="con-text">{s.behind} {plural(s.behind, "update")} on {s.upstream} that this checkout doesn't have yet.</p>
          ) : (
            <p className="con-text">Outpost is up to date with {s.upstream}.</p>
          )}
          {s.error && <p className="con-error" role="alert">Couldn't reach {s.upstream || "the repository"}: {s.error}</p>}
          {s.commits.length > 0 && !s.restart && (
            <ul className="hub-update-list" aria-label="What an update brings">
              {s.commits.map((c) => <li key={c.sha}><span>{c.subject}</span><span className="con-quiet hub-mono">{c.sha} · {ago(Date.parse(c.when))}</span></li>)}
              {s.behind > s.commits.length && <li className="con-quiet">and {s.behind - s.commits.length} more</li>}
            </ul>
          )}
          <p className="con-quiet">{s.checked ? `Last looked ${ago(Date.parse(s.checked))}.` : ""} Updating moves this checkout's main forward to {s.upstream || "what's been merged"}, and installs packages when they changed. Nothing you've committed or edited is overwritten.</p>
        </>}
        {u.error && <p className="con-error" role="alert">{u.error}</p>}
      </div>
      <footer>
        {s?.restart && s.canRestart ? (
          <button type="button" className="btn primary" disabled={u.busy !== null} onClick={() => void u.restart()}>{u.busy === "restarting" ? "Restarting…" : runs ? "Restart anyway" : "Restart"}</button>
        ) : (
          <button type="button" className="btn primary" disabled={!canUpdate || u.busy !== null} onClick={() => void u.update()}>{u.busy === "updating" ? "Updating…" : "Update"}</button>
        )}
        <button type="button" className="btn" disabled={u.busy !== null} onClick={() => void u.check(true)}>{u.busy === "checking" ? "Looking…" : "Look again"}</button>
      </footer>
    </aside>
  );
}
