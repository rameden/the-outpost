// Automatic work (Settings → Automatic work): the switches for what the outpost does without being asked.
// The morning brief and its time, the weekly retro, the ticket debrief, the night shift, and the
// watch on your pull requests, with the trigger that turns their feedback into work. Each says what
// it is in a line, with how it works behind a disclosure. Nothing here starts work that doesn't then
// wait for your OK. Activity keeps a summary of what's on, with a link here (AutomaticSummary).
// (Stats, the other page about the camp's own initiative, is StatsPage.tsx.)

import { useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Icon } from "../components/bits.tsx";
import { leadName, nameNow, plural, weekRange, when } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";

import { w } from "../utils/words.ts";
import { useHome } from "../hooks/useHome.ts";
import { OfferCard } from "./OfferCard.tsx";

// The rest of what a switch does, one press away: the line above it says what it is.
function More({ children }: { children: ReactNode }) {
  return <details className="set-more"><summary>How it works</summary><p>{children}</p></details>;
}

export function AutomaticPage({ S, refresh, onOpenSection }: { S: CampState; refresh: () => void; onOpenSection: (s: "memory" | "jobs" | "inbox" | "skills") => void }) {
  const { home, note, setNote, load } = useHome();
  const [busy, setBusy] = useState<string | null>(null);
  const doing = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key); setNote("");
    try { await work(); await load(); refresh(); } catch (e) { setNote(errorText(e)); }
    setBusy(null);
  };
  const projects = S.history.projects.filter((p) => p.id !== "general");
  const watching = (S.triggers ?? []).filter((t) => t.kind === "github-pr");
  if (!home) return <div className="meta" role="status">{note || "Loading…"}</div>;
  const d = home.drive;
  return (
    <div className="unasked-page">
      <p className="panel-note">What the {w("camp")} does before you ask, while {w("hq")} is open. All of it prepares and proposes: nothing is kept or sent until you approve it.</p>
      {note && <div className="meta bad" role="alert">{note}</div>}

      <div className={S.paused ? "set-row pause-row on" : "set-row pause-row"}>
        <div className="set-label"><b>Pause everything</b>
          <p>{S.paused
            ? <>Paused{S.paused.since ? ` since ${when(S.paused.since)}` : ""}{S.paused.reason ? ` (${S.paused.reason})` : ""}. Nothing new starts until you resume.</>
            : "Stop anything new from starting, here and in the background: scheduled jobs, triggers, queued and chained requests, goals, and everything on this page."}</p>
          <More>Work that's already running is left to finish (Stop ends a run). Requests you send while paused wait in the queue. Pausing is a file, <code>camp/PAUSE</code>, so it also works from the terminal (<code>/pause</code> and <code>/resume</code> in <code>npm run cli</code>, or by making and deleting the file), and the background watcher honours it too.</More></div>
        <div className="set-control unasked-control">
          <label className="switch"><input type="checkbox" checked={!!S.paused} disabled={busy === "pause"} onChange={(ev) => doing("pause", () => api("/api/pause", { on: ev.target.checked }))} /> {S.paused ? "Paused" : "Running"}</label>
        </div>
      </div>

      <div className="set-row">
        <div className="set-label"><b>Morning brief</b>
          <p>Each weekday, where your work stands: what's waiting on you, your tickets and your latest notes.</p>
          <More>Written from the {w("camp")}'s record and one look at GitHub, Jira and Linear; no model is called. It lists what's waiting on you, your tickets, what's upcoming and your latest notes. It opens on Today, and goes to the inbox and your phone (without your notes).</More></div>
        <div className="set-control unasked-control">
          <label className="switch"><input type="checkbox" checked={d.brief} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { brief: ev.target.checked }))} /> {d.brief ? "On, at" : "Off"}</label>
          {d.brief && <input type="time" aria-label="When the morning brief is written" value={d.briefAt} disabled={busy === "drive"} onChange={(ev) => ev.target.value && doing("drive", () => api("/api/drive", { briefAt: ev.target.value }))} />}
          <button type="button" className="btn small" disabled={busy === "brief"} onClick={() => doing("brief", () => api("/api/brief", {}))}>{busy === "brief" ? "Writing…" : "Write one now"}</button>
        </div>
      </div>

      {d.brief && (
        <div className="set-row">
          <div className="set-label"><b>AI news in the brief</b>
            <p>The brief also lists up to six recent things in AI that could help this {w("camp")}.</p>
            <More>News, new model and API features, best practices for agents, and trends, each with its link and a line on how it could help here. This part is a model call: once a day the smallest model searches the web (a few searches). Links aren't repeated from the last two weeks, and nothing changes because of them: they're for you to read.</More></div>
          <div className="set-control unasked-control">
            <label className="switch"><input type="checkbox" checked={!!d.briefNews} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { briefNews: ev.target.checked }))} /> {d.briefNews ? "On" : "Off"}</label>
          </div>
        </div>
      )}

      <div className="set-row">
        <div className="set-label"><b>Weekly retro</b>
          <p>On Friday afternoon, up to five things from the week worth keeping, for you to approve.</p>
          <More>The smallest model reads what you asked for that week and what reviewers said on your pull requests, and proposes up to five things worth keeping. If you asked for the same kind of work three times or more in the last four weeks, it also drafts a how-to for it. Two small calls per project per week; nothing is kept until you approve it in the Inbox.</More>
          {home.retros.map((r) => (
            <p key={`${r.project}:${r.week}`}>{r.name}, {weekRange(r.week)}: read {r.requests} {plural(r.requests, "request")} and {r.heard} reviewer {plural(r.heard, "comment")}, and proposed {r.proposed.length} {plural(r.proposed.length, "thing")} to keep.
              {r.proposed.length > 0 && <> <button type="button" className="linkish" onClick={() => onOpenSection("memory")}>Look them over</button></>}
              {r.skill && <> It drafted a how-to, <code>{r.skill}</code>, for work you kept asking for. <button type="button" className="linkish" onClick={() => onOpenSection("skills")}>Review the draft</button></>}</p>
          ))}
        </div>
        <div className="set-control unasked-control">
          <label className="switch"><input type="checkbox" checked={d.retro} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { retro: ev.target.checked }))} /> {d.retro ? "On" : "Off"}</label>
          {projects.map((p) => (
            <button key={p.id} type="button" className="btn small" disabled={busy === `retro:${p.id}`} onClick={() => doing(`retro:${p.id}`, () => api("/api/retro", { id: p.id }))}>{busy === `retro:${p.id}` ? "Reading the week…" : `Hold ${p.name}'s now`}</button>
          ))}
        </div>
      </div>

      <div className="set-row">
        <div className="set-label"><b>Ticket debrief</b>
          <p>When a ticket is done, what went well and what could have gone better, written on the ticket.</p>
          <More>When a ticket is done (an Outpost ticket reaching Done, or a Jira ticket's or Linear issue's pull request merging), the smallest model reads how the {w("crew")} did on it (the plan, each {w("quest")} and how it ended, what reviews and checks caught, what you had to ask for twice) and writes what went well and what could have gone better on the ticket. It proposes up to four lessons for the {leadName()}, the {w("crew")} or the project. One small call per ticket; nothing is kept until you approve it in the Inbox.</More>
        </div>
        <div className="set-control unasked-control">
          <label className="switch"><input type="checkbox" checked={d.debrief} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { debrief: ev.target.checked }))} /> {d.debrief ? "On" : "Off"}</label>
        </div>
      </div>

      <div className="set-row">
        <div className="set-label"><b>Night shift</b>
          <p>While the {w("camp")} sits idle at night, it looks after memory: tidy-ups and rules for you to approve, unused notes archived.</p>
          <More>Off unless you turn it on. Between these hours, once the {w("camp")} has sat idle for half an hour, it drafts shorter versions of the memories that are getting full, and the rule engine looks for rules in your notes and feedback and over the rules in force. It archives notes nobody has used in 45 days (90 for a project's notes): recall still finds them, and you can undo that for 7 days or restore them from a place's Archived fold. It also notes what housekeeping could clear and unchecks the note checklists you've set to "Uncheck every night". Small changes to memory happen on their own and can be undone for 7 days; the rest wait for you to approve. It makes at most eight small model calls a night, and waits while your usage limit is used up.</More>
          {home.lastNight && <p className="night-last">Last night shift, {when(home.lastNight.finished)}: {home.lastNight.line}</p>}
        </div>
        <div className="set-control unasked-control">
          <label className="switch"><input type="checkbox" checked={d.night === true} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { night: ev.target.checked }))} /> {d.night ? "On, from" : "Off"}</label>
          {d.night && <>
            <input type="time" aria-label="When the night shift may start" value={d.nightFrom ?? "01:00"} disabled={busy === "drive"} onChange={(ev) => ev.target.value && doing("drive", () => api("/api/drive", { nightFrom: ev.target.value }))} />
            <span className="meta">to</span>
            <input type="time" aria-label="When the night shift stops" value={d.nightTo ?? "05:00"} disabled={busy === "drive"} onChange={(ev) => ev.target.value && doing("drive", () => api("/api/drive", { nightTo: ev.target.value }))} />
          </>}
          <button type="button" className="btn small" disabled={busy === "night"} onClick={() => doing("night", () => api("/api/night", {}))}>{busy === "night" ? "Working…" : "Run it now"}</button>
        </div>
      </div>

      <div className="set-row">
        <div className="set-label"><b>Your pull requests</b>
          <p>The {w("camp")} follows the pull requests you opened in linked repositories. {home.pulls.error ? `They couldn't be read: ${home.pulls.error}` : home.pulls.fetched ? `Last read ${when(home.pulls.fetched)}: ${home.pulls.count} open.` : "They haven't been read yet."}</p>
          <More>It follows them wherever their branches live, reading them again every ten minutes. One that needs you (review comments, a failed check, ready to merge) is listed in the Inbox.</More></div>
        <div className="set-control unasked-control">
          <label className="switch"><input type="checkbox" checked={S.settings.prWatch} disabled={busy === "watch"} onChange={(ev) => doing("watch", () => api("/api/pr-watch", { on: ev.target.checked }))} /> {S.settings.prWatch ? "Watching" : "Not watching"}</label>
        </div>
      </div>

      <div className="set-row wide">
        <div className="set-label"><b>Feedback on a pull request starts work</b>
          <p>A trigger per repository: new review comments or a failed check start work on them.</p>
          <More>New review comments or a failed check carry on the conversation that did the work. Nobody is at the page when it fires, so it runs as a scheduled job does: its plan goes ahead, and nothing that would need your yes is done (no push, no reply or post on GitHub): it's said in the report. It can also have the {nameNow("Scribe")} redraft the description after each push, put in its report for you to post.</More></div>
        <div className="set-control">
          {watching.length > 0 && (
            <ul className="list">
              {watching.map((t) => (
                <li className="card" key={t.name}>
                  <div className="card-top"><span className="who"><Icon name="flag" /> {t.name}</span><span className="pill">links/{t.link}{t.describe ? " · descriptions kept current" : ""}</span></div>
                  <div className="meta">{t.lastPoll ? `Checked ${when(t.lastPoll)}` : "Not checked yet"}{t.lastError ? ` · last check failed: ${t.lastError}` : ""}</div>
                  <div className="card-actions">
                    <label className="switch"><input type="checkbox" checked={t.enabled} disabled={busy === t.name} onChange={(ev) => doing(t.name, () => api("/api/triggers", { name: t.name, action: ev.target.checked ? "enable" : "disable" }))} /> {t.enabled ? "On" : "Off"}</label>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {home.offers.map((o) => <OfferCard key={o.key} offer={o} onDone={() => { void load(); refresh(); }} />)}
          {!watching.length && !home.offers.length && <div className="meta">No repository has one yet. The {w("camp")} offers it here once it sees you bringing review comments in by hand.</div>}
          <div className="meta">Change what a trigger says, or add one for issues, Jira tickets or Linear issues, under <button type="button" className="linkish" onClick={() => onOpenSection("jobs")}>Scheduled jobs</button>.</div>
        </div>
      </div>
    </div>
  );
}

// What Activity shows of it: which of these are on, and the way to the switches.
export function AutomaticSummary({ S, onOpen }: { S: CampState; onOpen: () => void }) {
  const { home, note } = useHome();
  if (!home) return <div className="meta" role="status">{note || "Loading…"}</div>;
  const d = home.drive;
  const rows: [string, string, boolean][] = [
    ["Morning brief", d.brief ? `On, at ${d.briefAt}` : "Off", d.brief],
    ...(d.brief ? [["AI news in the brief", d.briefNews ? "On" : "Off", !!d.briefNews] as [string, string, boolean]] : []),
    ["Weekly retro", d.retro ? "On" : "Off", d.retro],
    ["Ticket debrief", d.debrief ? "On" : "Off", d.debrief],
    ["Night shift", d.night ? `On, from ${d.nightFrom ?? "01:00"} to ${d.nightTo ?? "05:00"}` : "Off", d.night === true],
    ["Your pull requests", S.settings.prWatch ? "Watching" : "Not watching", S.settings.prWatch],
  ];
  const triggers = (S.triggers ?? []).filter((t) => t.kind === "github-pr" && t.enabled).length;
  return (
    <div className="unasked-page auto-summary">
      <p className="panel-note">What the {w("camp")} does before you ask. The switches are in Settings. <button type="button" className="linkish" onClick={onOpen}>Open Settings, Automatic work</button></p>
      <ul className="auto-list" aria-label="Automatic work">
        {rows.map(([name, state, on]) => <li key={name}><b>{name}</b><span className={on ? "auto-on" : "meta"}>{state}</span></li>)}
        <li><b>Feedback on a pull request starts work</b><span className={triggers ? "auto-on" : "meta"}>{triggers ? `On for ${triggers} ${plural(triggers, "repository", "repositories")}` : "Off"}</span></li>
      </ul>
    </div>
  );
}
