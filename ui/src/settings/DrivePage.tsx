// Automatic work (Settings → Automatic work): the switches for what the outpost does without being asked.
// The morning brief and its time, the weekly retro, the ticket debrief, the night shift, the nightly
// restart, the nightly catch-up of the linked folders, and the watch on your pull requests, with the trigger that turns their feedback into work. Each says what
// it is in a line, with how it works behind a disclosure. Nothing here starts work that doesn't then
// wait for your OK. Activity keeps a summary of what's on, with a link here (AutomaticSummary).
// (Stats, the other page about the camp's own initiative, is StatsPage.tsx.)

import { useState, type ReactNode } from "react";
import { api, errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { Icon } from "../components/bits.tsx";
import { Banner, Button, Disclosure, LinkButton, Plate, PlateBody, SettingRow, Stamp, TimeInput, Toggle } from "../parts/parts.tsx";
import { leadName, nameNow, plural, weekRange, when } from "../utils/format.ts";
import type { CampState } from "../types/camp.ts";

import { w } from "../utils/words.ts";
import { useHome } from "../hooks/useHome.ts";
import { OfferCard } from "./OfferCard.tsx";

// The rest of what a switch does, one press away: the line above it says what it is.
function More({ children }: { children: ReactNode }) {
  return <div className="unasked-more"><Disclosure summary="How it works"><p className="pc-hint">{children}</p></Disclosure></div>;
}

// Where the nightly restart can't happen, and why (comesback.service.ts).
const NO_RESTART = {
  yes: "",
  branch: " Not while it runs on a feature branch: that would end the test and put it back on main.",
  no: " Nothing would start it again: it wasn't started from the star chart, or that chart has stopped since. It won't restart until the star chart starts it.",
};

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
      <p className="panel-note">What the {w("camp")} does before you ask, whenever it's running, with or without its page open. All of it prepares and proposes: nothing is kept or sent until you approve it.</p>
      {note && <Banner tone="bad" title={note} />}

      <SettingRow className={S.paused ? "pause-row on" : "pause-row"} label="Pause everything"
        help={S.paused
          ? <>Paused{S.paused.since ? ` since ${when(S.paused.since)}` : ""}{S.paused.reason ? ` (${S.paused.reason})` : ""}. Nothing new starts until you resume.</>
          : "Stop anything new from starting, here and in the background: scheduled jobs, triggers, queued and chained requests, goals, and everything on this page."}>
        <Toggle kind="switch" label={S.paused ? "Paused" : "Running"} checked={!!S.paused} disabled={busy === "pause"} onChange={(ev) => doing("pause", () => api("/api/pause", { on: ev.target.checked }))} />
        <More>Work that's already running is left to finish (Stop ends a run). Requests you send while paused wait in the queue. Pausing is a file, <code>camp/PAUSE</code>, so it also works from the terminal (<code>/pause</code> and <code>/resume</code> in <code>npm run cli</code>, or by making and deleting the file), and the background watcher honours it too.</More>
      </SettingRow>

      <SettingRow label="Morning brief" help="Each weekday, where your work stands: what's waiting on you, your tickets and your latest notes.">
        <Toggle kind="switch" label={d.brief ? "On, at" : "Off"} checked={d.brief} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { brief: ev.target.checked }))} />
        {d.brief && <TimeInput label="When the morning brief is written" value={d.briefAt} disabled={busy === "drive"} onChange={(v) => doing("drive", () => api("/api/drive", { briefAt: v }))} />}
        <Button small disabled={busy === "brief"} onClick={() => doing("brief", () => sendOnce("/api/brief", {}))}>{busy === "brief" ? "Writing…" : "Write one now"}</Button>
        <More>Written from the {w("camp")}'s record and one look at GitHub, Jira and Linear; no model is called. It lists what's waiting on you, your tickets, what's upcoming and your latest notes. It opens on Today, and goes to the inbox and your phone (without your notes).</More>
      </SettingRow>

      {d.brief && (
        <SettingRow label="AI news in the brief" help={<>The brief also lists up to six recent things in AI that could help this {w("camp")}.</>}>
          <Toggle kind="switch" label={d.briefNews ? "On" : "Off"} checked={!!d.briefNews} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { briefNews: ev.target.checked }))} />
          <More>News, new model and API features, best practices for agents, and trends, each with its link and a line on how it could help here. This part is a model call: once a day the smallest model searches the web (a few searches). Links aren't repeated from the last two weeks, and nothing changes because of them: they're for you to read.</More>
        </SettingRow>
      )}

      <SettingRow label="Weekly retro" help="On Friday afternoon, up to five things from the week worth keeping, for you to approve.">
        <Toggle kind="switch" label={d.retro ? "On" : "Off"} checked={d.retro} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { retro: ev.target.checked }))} />
        {projects.map((p) => (
          <Button key={p.id} small disabled={busy === `retro:${p.id}`} onClick={() => doing(`retro:${p.id}`, () => sendOnce("/api/retro", { id: p.id }))}>{busy === `retro:${p.id}` ? "Reading the week…" : `Hold ${p.name}'s now`}</Button>
        ))}
        <More>The smallest model reads what you asked for that week and what reviewers said on your pull requests, and proposes up to five things worth keeping. If you asked for the same kind of work three times or more in the last four weeks, it also drafts a how-to for it. Two small calls per project per week; nothing is kept until you approve it in the Inbox.</More>
        {home.retros.length > 0 && (
          <div className="unasked-more">
            {home.retros.map((r) => (
              <p className="pc-hint" key={`${r.project}:${r.week}`}>{r.name}, {weekRange(r.week)}: read {r.requests} {plural(r.requests, "request")} and {r.heard} reviewer {plural(r.heard, "comment")}, and proposed {r.proposed.length} {plural(r.proposed.length, "thing")} to keep.
                {r.proposed.length > 0 && <> <LinkButton inherit icon={false} onClick={() => onOpenSection("memory")}>Look them over</LinkButton></>}
                {r.skill && <> It drafted a how-to, <code>{r.skill}</code>, for work you kept asking for. <LinkButton inherit icon={false} onClick={() => onOpenSection("skills")}>Review the draft</LinkButton></>}</p>
            ))}
          </div>
        )}
      </SettingRow>

      <SettingRow label="Ticket debrief" help="When a ticket is done, what went well and what could have gone better, written on the ticket.">
        <Toggle kind="switch" label={d.debrief ? "On" : "Off"} checked={d.debrief} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { debrief: ev.target.checked }))} />
        <More>When a ticket is done (an Outpost ticket reaching Done, or a Jira ticket's or Linear issue's pull request merging), the smallest model reads how the {w("crew")} did on it (the plan, each {w("quest")} and how it ended, what reviews and checks caught, what you had to ask for twice) and writes what went well and what could have gone better on the ticket. It proposes up to four lessons for the {leadName()}, the {w("crew")} or the project. One small call per ticket; nothing is kept until you approve it in the Inbox.</More>
      </SettingRow>

      <SettingRow label="Night shift" help={<>While the {w("camp")} sits idle at night, it looks after memory: tidy-ups and rules for you to approve, unused notes archived.</>}>
        <Toggle kind="switch" label={d.night ? "On, from" : "Off"} checked={d.night === true} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { night: ev.target.checked }))} />
        {d.night && <>
          <TimeInput label="When the night shift may start" value={d.nightFrom ?? "01:00"} disabled={busy === "drive"} onChange={(v) => doing("drive", () => api("/api/drive", { nightFrom: v }))} />
          <span className="pc-meta">to</span>
          <TimeInput label="When the night shift stops" value={d.nightTo ?? "05:00"} disabled={busy === "drive"} onChange={(v) => doing("drive", () => api("/api/drive", { nightTo: v }))} />
        </>}
        <Button small disabled={busy === "night"} onClick={() => doing("night", () => sendOnce("/api/night", {}))}>{busy === "night" ? "Working…" : "Run it now"}</Button>
        <More>Off unless you turn it on. Between these hours, once the {w("camp")} has sat idle for half an hour, it drafts shorter versions of the memories that are getting full, and the rule engine looks for rules in your notes and feedback and over the rules in force. It archives notes nobody has used in 45 days (90 for a project's notes): recall still finds them, and you can undo that for 7 days or restore them from a place's Archived fold. It also notes what housekeeping could clear and unchecks the note checklists you've set to "Uncheck every night". Small changes to memory happen on their own and can be undone for 7 days; the rest wait for you to approve. It makes at most eight small model calls a night, and waits while your usage limit is used up.</More>
        {home.lastNight && <div className="unasked-more"><p className="pc-hint night-last">Last night shift, {when(home.lastNight.finished)}: {home.lastNight.line}</p></div>}
      </SettingRow>

      <SettingRow label="Nightly restart" help={<>Restarts this outpost once a day, so it's fresh for the morning. It never cuts a run off.{NO_RESTART[home.restart?.back ?? "yes"]}</>}>
        <Toggle kind="switch" label={d.restart ? "On, at" : "Off"} checked={d.restart === true} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { restart: ev.target.checked }))} />
        {d.restart && <TimeInput label="When the outpost restarts" value={d.restartAt ?? "04:00"} disabled={busy === "drive"} onChange={(v) => doing("drive", () => api("/api/drive", { restartAt: v }))} />}
        <More>Off unless you turn it on. The time is this machine's own. If something is going then (a run, one waiting for your answer, work in the queue, a background process, a command in the Terminal pane, the night shift), or you asked for something in the last half hour, it waits until that's over, for up to two hours, and otherwise leaves it for the next day. The page is away for a few seconds and comes back by itself. Conversations, the queue and what you've typed are kept; shells open in the Terminal pane are closed. The star chart starts the outpost again, on the code as you last updated it: a restart never updates Outpost.</More>
        {(home.restart?.last || home.restart?.skipped) && <div className="unasked-more"><p className="pc-hint">{[
          home.restart.last && `Last restarted ${when(home.restart.last)}.`,
          home.restart.skipped && `Not restarted ${when(home.restart.skipped.at)}: ${home.restart.skipped.why}.`,
        ].filter(Boolean).join(" ")}</p></div>}
      </SettingRow>

      <SettingRow label="Linked folders" help="Each night, brings the linked folders that are git repositories up to what their remotes have: the branch each is on, and main. Only ever a fast-forward.">
        <Toggle kind="switch" label={d.catchUp ? "On, at" : "Off"} checked={d.catchUp === true} disabled={busy === "drive"} onChange={(ev) => doing("drive", () => api("/api/drive", { catchUp: ev.target.checked }))} />
        {d.catchUp && <TimeInput label="When the linked folders are caught up" value={d.catchUpAt ?? "03:30"} disabled={busy === "drive"} onChange={(v) => doing("drive", () => api("/api/drive", { catchUpAt: v }))} />}
        <Button small disabled={busy === "catch-up"} onClick={() => doing("catch-up", () => sendOnce("/api/repos/catch-up", {}))}>{busy === "catch-up" ? "Catching up…" : "Catch up now"}</Button>
        <More>Off unless you turn it on. The time is this machine's own. Each folder is fetched, then the branch it's on is moved forward to the branch it follows, which changes the folder's files as a pull does, and main is moved forward too when the folder is on another branch. Nothing is merged, stashed, reset or pushed, and none of the repository's hooks run, so nothing is installed after it. A folder is left as it is, and says why here, when it has edits that aren't committed, commits its remote doesn't have, or a run working in it. A run in a worktree of its own holds nothing up. One folder alone can be caught up from its branch picker, under the message box.</More>
        {home.catchUp && <div className="unasked-more">
          <p className="pc-hint">Last caught up {when(home.catchUp.at)}{home.catchUp.by === "night" ? ", by the clock" : ""}: {home.catchUp.line}</p>
          {home.catchUp.folders.length > 0 && <Disclosure summary="What each folder said">
            {home.catchUp.folders.map((f) => <p key={f.link} className="pc-hint"><b>links/{f.link}</b>: {f.said.join(" ")}</p>)}
          </Disclosure>}
        </div>}
      </SettingRow>

      <SettingRow label="Your pull requests" help={<>The {w("camp")} follows the pull requests you opened in linked repositories. {home.pulls.error ? `They couldn't be read: ${home.pulls.error}` : home.pulls.fetched ? `Last read ${when(home.pulls.fetched)}: ${home.pulls.count} open.` : "They haven't been read yet."}</>}>
        <Toggle kind="switch" label={S.settings.prWatch ? "Watching" : "Not watching"} checked={S.settings.prWatch} disabled={busy === "watch"} onChange={(ev) => doing("watch", () => api("/api/pr-watch", { on: ev.target.checked }))} />
        <More>It follows them wherever their branches live, reading them again every ten minutes. One that needs you (review comments, a failed check, ready to merge) is listed in the Inbox.</More>
      </SettingRow>

      <SettingRow wide label="Feedback on a pull request starts work" help="A trigger per repository: new review comments or a failed check start work on them.">
        {watching.length > 0 && (
          <ul className="list">
            {watching.map((t) => (
              <li key={t.name}>
                <Plate title={<><Icon name="flag" /> {t.name}</>} stamp={<Stamp>{`links/${t.link}${t.describe ? " · descriptions kept current" : ""}`}</Stamp>}
                  foot={<Toggle kind="switch" label={t.enabled ? "On" : "Off"} checked={t.enabled} disabled={busy === t.name} onChange={(ev) => doing(t.name, () => api("/api/triggers", { name: t.name, action: ev.target.checked ? "enable" : "disable" }))} />}>
                  <PlateBody>{t.lastPoll ? `Checked ${when(t.lastPoll)}` : "Not checked yet"}{t.lastError ? ` · last check failed: ${t.lastError}` : ""}</PlateBody>
                </Plate>
              </li>
            ))}
          </ul>
        )}
        {home.offers.map((o) => <OfferCard key={o.key} offer={o} onDone={() => { void load(); refresh(); }} />)}
        {!watching.length && !home.offers.length && <p className="pc-hint">No repository has one yet. The {w("camp")} offers it here once it sees you bringing review comments in by hand.</p>}
        <p className="pc-hint">Change what a trigger says, or add one for issues, Jira tickets or Linear issues, under <LinkButton inherit icon={false} onClick={() => onOpenSection("jobs")}>Scheduled jobs</LinkButton>.</p>
        <More>New review comments or a failed check carry on the conversation that did the work. Nobody is at the page when it fires, so it runs as a scheduled job does: its plan goes ahead, and nothing that would need your yes is done (no push, no reply or post on GitHub): it's said in the report. It can also have the {nameNow("Scribe")} redraft the description after each push, put in its report for you to post.</More>
      </SettingRow>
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
    ["Nightly restart", d.restart ? `On, at ${d.restartAt ?? "04:00"}` : "Off", d.restart === true],
    ["Linked folders caught up", d.catchUp ? `On, at ${d.catchUpAt ?? "03:30"}` : "Off", d.catchUp === true],
    ["Your pull requests", S.settings.prWatch ? "Watching" : "Not watching", S.settings.prWatch],
  ];
  const triggers = (S.triggers ?? []).filter((t) => t.kind === "github-pr" && t.enabled).length;
  return (
    <div className="unasked-page auto-summary">
      <p className="panel-note">What the {w("camp")} does before you ask. The switches are in Settings. <LinkButton inherit icon={false} onClick={onOpen}>Open Settings, Automatic work</LinkButton></p>
      <ul className="auto-list" aria-label="Automatic work">
        {rows.map(([name, state, on]) => <li key={name}><b>{name}</b><span className={on ? "auto-on" : "meta"}>{state}</span></li>)}
        <li><b>Feedback on a pull request starts work</b><span className={triggers ? "auto-on" : "meta"}>{triggers ? `On for ${triggers} ${plural(triggers, "repository", "repositories")}` : "Off"}</span></li>
      </ul>
    </div>
  );
}
