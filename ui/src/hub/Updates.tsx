// The star chart's Updates panel: how far this checkout's main is behind what's been merged, the
// commits an update would bring, and the button that moves it forward (scripts/launch.ts,
// src/services/outposts/update.service.ts). What's running keeps the code it started with, so
// after an update the panel asks for a restart: the desktop app, or the job that keeps the chart
// running (scripts/keep/service.sh), starts it again by itself; under npm start it says how.
// With work going in an outpost, Update moves nothing yet: the panel says what's going, and asks.
// Where it can, the panel offers a restart at any time too: on an always-on machine reached
// from another one, it's the way to start Outpost again without going to that machine.

import { Banner, Button, Count, IconButton, Pill } from "../parts/parts.tsx";
import { UPDATE_UNDER_WORK, goingLine } from "../../../src/shared/going.ts";
import { plural } from "../utils/format.ts";
import { ago } from "./ago.ts";
import type { Updates } from "./hooks/useUpdates.ts";

// Why a restart is due: the checkout is at another commit (an update, or a pull by hand), what's
// built is of other code than what's here (an edit not committed, say), or packages came in since.
const restartWhy = (s: NonNullable<Updates["status"]>) =>
  s.running !== s.head ? "The code here has moved on since Outpost started: restart it to use the new code"
    : s.builds ? "Outpost isn't running a build of the code here now: restart it to use the new code"
    : "Packages were installed after Outpost started: restart it to use them";

// The header's button: "Updates", with how many are waiting, and that a restart is.
export function UpdatesButton({ u, pressed, onClick }: { u: Updates; pressed: boolean; onClick: () => void }) {
  const s = u.status;
  const waiting = s && !s.blocked ? s.behind : 0;
  const updates = `${waiting} ${plural(waiting, "update")} to Outpost`;
  const title = s?.unfinished ?? (s?.restart ? `${restartWhy(s)}${waiting ? `. ${updates} waiting` : ""}` : waiting ? updates : "Look for updates to Outpost");
  return (
    <Button small aria-pressed={pressed} onClick={onClick}
      title={title}>
      Updates
      {s?.unfinished ? <Pill tone="live">{s.underway ? "under way" : "unfinished"}</Pill> : <>{s?.restart && <Pill tone="live">restart</Pill>}{waiting ? <Count needs>{waiting}</Count> : null}</>}
    </Button>
  );
}

// What a restart does, and what it would cut off.
function RestartSays({ u }: { u: Updates }) {
  const runs = u.stops.reduce((n, x) => n + x.runs, 0);
  return <>
    <p className="hub-quiet">Restarting stops the star chart and the outposts it started, then starts them all again{u.stops.length ? `: ${u.stops.map((x) => x.name).join(", ")}` : ""}. It takes a minute or so.</p>
    {u.stopsUnread && <Banner tone="bad" title="What's going in the outposts couldn't be read, so a restart now might cut a run off.">{u.stopsUnread} Look again reads it once more.</Banner>}
    {runs > 0 && <Banner tone="bad" title={`${runs} ${plural(runs, "run")} ${runs === 1 ? "is" : "are"} going, and restarting now would cut ${runs === 1 ? "it" : "them"} off.`} />}
  </>;
}

export function UpdatesPanel({ u, onClose }: { u: Updates; onClose: () => void }) {
  const s = u.status;
  const runs = u.stops.reduce((n, x) => n + x.runs, 0);
  // What an update left can be finished with the repository out of reach, but not while it's still going.
  // With a restart due it waits for that one, unless what's built isn't of the code here: code that
  // doesn't build is got past by updating to the commit that mends it.
  const pastBuild = !!s?.restart && !!s.builds?.needed.length && s.behind > 0;
  const canUpdate = !!s && !s.underway && (!!s.unfinished || (!s.error && !s.blocked && s.behind > 0 && (!s.restart || pastBuild)));
  return (
    <aside className="hub-panel hub-updates" aria-label="Updates">
      <header>
        <h3>Updates</h3>
        <IconButton icon="x" label="Close" title="Close (Esc)" onClick={onClose} />
      </header>
      <div className="hub-panel-body" aria-live="polite">
        {!s ? <p className="hub-text" role="status">Looking for updates…</p> : <>
          {u.result && <ul className="hub-update-did">{u.result.did.map((d) => <li key={d}>{d}</li>)}</ul>}
          {s.unfinished ? (
            <p className="hub-text"><b>{s.unfinished}</b></p>
          ) : s.restart ? <>
            <p className="hub-text"><b>Restart Outpost to use the new {s.running !== s.head || s.builds ? "code" : "packages"}.</b> {s.running === s.head ? s.builds?.says ?? "What's running started before its packages were installed." : <>What's running still has the code it started with ({s.running.slice(0, 7)}); the checkout is now at {s.head.slice(0, 7)}.{s.builds && ` ${s.builds.says}`}</>}</p>
            {s.behind > 0 && !s.blocked && <p className="hub-text">{s.behind} {plural(s.behind, "update")} on {s.upstream} that this checkout doesn't have yet.{!pastBuild && " Restart first, then update."}</p>}
            {s.canRestart
              ? <RestartSays u={u} />
              : s.cantRestart ? <p className="hub-quiet">{s.cantRestart}</p>
              : <p className="hub-quiet">The star chart was started in a terminal: stop it there (Ctrl-C) and run <code>npm start</code> again. Outposts started elsewhere need starting again too.</p>}
            {u.result?.appAgain && <p className="hub-quiet">{u.result.appAgain}</p>}
          </> : s.blocked ? (
            <p className="hub-text">{s.blocked}</p>
          ) : s.error ? null : s.behind ? (
            <p className="hub-text">{s.behind} {plural(s.behind, "update")} on {s.upstream} that this checkout doesn't have yet.</p>
          ) : (
            <p className="hub-text">Outpost is up to date with {s.upstream}.</p>
          )}
          {s.error && <Banner tone="bad" title={`Couldn't reach ${s.upstream || "the repository"}:`}>{s.error}</Banner>}
          {s.commits.length > 0 && (!s.restart || pastBuild) && (
            <ul className="hub-update-list" aria-label="What an update brings">
              {s.commits.map((c) => <li key={c.sha}><span>{c.subject}</span><span className="hub-quiet hub-mono">{c.sha} · {ago(Date.parse(c.when))}</span></li>)}
              {s.behind > s.commits.length && <li className="hub-quiet">and {s.behind - s.commits.length} more</li>}
            </ul>
          )}
          <p className="hub-quiet">{s.checked ? `Last looked ${ago(Date.parse(s.checked))}.` : ""} Updating moves this checkout's main forward to {s.upstream || "what's been merged"}, installs packages when they changed, and builds what Outpost runs when it next starts. Nothing you've committed or edited is overwritten.</p>
          {!s.restart && !s.unfinished && s.canRestart && !u.going && <RestartSays u={u} />}
          {/* No Restart to offer, and a terminal isn't why: said whenever it's so, not only when an update waits on one (where it's said above). */}
          {s.cantRestart && (s.unfinished || !s.restart) && <p className="hub-quiet">{s.cantRestart}</p>}
        </>}
        {u.going && <Banner tone="bad" title={`${goingLine(u.going)}.`}>{UPDATE_UNDER_WORK}</Banner>}
        {u.error && <Banner tone="bad" title={u.error} />}
      </div>
      <footer>
        {/* "Not now" stands where Update was, so a second click of it isn't the go-ahead. */}
        {u.going ? <>
          <Button onClick={u.notNow}>Not now</Button>
          <Button variant="primary" disabled={!canUpdate || u.busy !== null} onClick={() => void u.update(true)}>Update anyway</Button>
        </> : <>
          {s?.restart && s.canRestart && !s.unfinished && !pastBuild ? (
            <Button variant="primary" disabled={u.busy !== null} onClick={() => void u.restart()}>{u.busy === "restarting" ? "Restarting…" : runs ? "Restart anyway" : "Restart"}</Button>
          ) : (<>
            <Button variant="primary" disabled={!canUpdate || u.busy !== null} onClick={() => void u.update()}>{u.busy === "updating" || s?.underway ? "Updating…" : s?.unfinished ? "Update again" : "Update"}</Button>
            {s?.canRestart && !s.unfinished && <Button disabled={u.busy !== null} onClick={() => void u.restart()}>{u.busy === "restarting" ? "Restarting…" : runs ? "Restart anyway" : "Restart"}</Button>}
          </>)}
          <Button disabled={u.busy !== null} onClick={() => void u.check(true)}>{u.busy === "checking" ? "Looking…" : "Look again"}</Button>
        </>}
      </footer>
    </aside>
  );
}
