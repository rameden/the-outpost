// Stats: the scoreboard (src/services/reports/reports.service.ts). How much of what you typed in a week was deciding
// something and how much was operating the pipeline, what the camp started by itself, how the
// pull requests went, and who on the crew did the work. It follows the chart rules the rest of
// the page keeps: figures wear text ink, one hue carries magnitude, a bar is thin, square at the
// baseline and rounded at the end that says how much, and every week is also there as a table.

import { useState } from "react";
import { money, plural, weekRange } from "../utils/format.ts";
import type { CampState, Kind, WeekScore } from "../types/camp.ts";

import { w } from "../utils/words.ts";
import { outpostName } from "../config/outpost.ts";
import { useHome } from "../hooks/useHome.ts";
export const KIND: Record<Kind, string> = {
  work: "Building and changing", feedback: "Bringing in review feedback", writeup: "Asking for a write-up",
  goahead: "Saying “go ahead”", question: "Asking how something is", review: "Asking for a review",
};
// The week the numbers are shown for: this one once it has anything in it, otherwise the last that had.
export function shownWeek(weeks: WeekScore[]): { week: WeekScore; before?: WeekScore } | null {
  for (let i = weeks.length - 1; i >= 0; i--) if (weeks[i].requests || weeks[i].byMae) return { week: weeks[i], before: weeks[i - 1] };
  return null;
}
const hours = (seconds: number) => (seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${(seconds / 3600).toFixed(1)} h`);
const versus = (now: number, was: number | undefined, unit = "") => (was === undefined ? "" : now === was ? "same as the week before" : `${now > was ? "up" : "down"} from ${was}${unit} the week before`);

// One headline number: what it is, the figure, and how it compares with the week before.
function Tile({ label, value, note, title }: { label: string; value: string; note?: string; title?: string }) {
  return (
    <div className="home-tile" title={title}>
      <div className="home-tile-label">{label}</div>
      <div className="home-tile-value">{value}</div>
      {note && <div className="home-tile-note">{note}</div>}
    </div>
  );
}

// Ranked bars on one baseline: a name, a bar, and its figure, largest first.
function Bars({ rows, total, unit }: { rows: { name: string; n: number }[]; total: number; unit: string }) {
  const most = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="home-bars" role="list">
      {rows.map((r) => (
        <div className="home-bar-row" role="listitem" key={r.name} title={`${r.name}: ${r.n} ${plural(r.n, unit)}${total ? ` (${Math.round((100 * r.n) / total)}%)` : ""}`}>
          <span className="home-bar-name">{r.name}</span>
          <span className="home-bar-track"><span className="home-bar" style={{ width: `${(100 * r.n) / most}%` }} /></span>
          <span className="home-bar-n">{r.n}</span>
        </div>
      ))}
    </div>
  );
}

export function StatsPage({ S }: { S: CampState }) {
  const [project, setProject] = useState("");
  const { home, note } = useHome(project || undefined);
  const projects = S.history.projects.filter((p) => p.id !== "general");
  const shown = home ? shownWeek(home.board.weeks) : null;
  return (
    <div className="stats-page">
      <p className="panel-note">How much of what you type is deciding something, and how much is operating the pipeline: counted from the {w("camp")}'s own record, week by week. What kind a request is, is read from how it's worded: a rough sort, good for a trend.</p>
      {projects.length > 0 && (
        <label className="stats-pick">Show{" "}
          <select value={project} onChange={(ev) => setProject(ev.target.value)}>
            <option value="">everything</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
      {note && <div className="meta bad" role="alert">{note}</div>}
      {!home ? <div className="meta">Counting…</div> : !shown ? <div className="meta">Nothing has been asked of the {w("crew")} in the last five weeks, so there's nothing to count yet.</div> : (
        <>
          <div className="section-label">The week of {shown.week.label}</div>
          <div className="home-tiles">
            <Tile label="Requests you typed" value={String(shown.week.requests)} note={versus(shown.week.requests, shown.before?.requests || undefined)} />
            <Tile label="Spent operating" value={`${shown.week.operating}%`} note={versus(shown.week.operating, shown.before?.requests ? shown.before.operating : undefined, "%")}
              title="The share of what you typed that was running the pipeline (bringing in review feedback, asking for a write-up, saying go ahead) rather than deciding something. Lower is better." />
            <Tile label={`Started by ${outpostName()}`} value={String(shown.week.byMae)} note={shown.week.byMae ? "runs a trigger began for you" : "nothing yet: no trigger is on"} />
            {shown.week.perTicket !== null && <Tile label="Requests per ticket" value={String(Math.round(shown.week.perTicket * 10) / 10)} note="the typical ticket this week" />}
            <Tile label="Pull requests merged" value={String(shown.week.prs.merged)}
              note={shown.week.prs.merged ? [shown.week.prs.rounds !== null ? `${shown.week.prs.rounds} ${plural(shown.week.prs.rounds, "round")} of review` : "", shown.week.prs.hoursToMerge !== null ? `${Math.round(shown.week.prs.hoursToMerge)} h open` : ""].filter(Boolean).join(", ") : `${shown.week.prs.opened} opened`} />
            <Tile label={`${w("Crew")} time`} value={hours(shown.week.seconds)} note={`${money(shown.week.cost)} at API prices`} />
          </div>
          <div className="home-breakdown">
            <div>
              <div className="home-sub">What you asked for</div>
              <Bars unit="request" total={shown.week.requests} rows={(Object.entries(shown.week.kinds) as [Kind, number][]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ name: KIND[k], n }))} />
            </div>
            <div>
              <div className="home-sub">Who did the work</div>
              <Bars unit="run" total={shown.week.crew.reduce((n, c) => n + c.runs, 0)} rows={shown.week.crew.map((c) => ({ name: c.who, n: c.runs }))} />
            </div>
          </div>
          <div className="section-label">Week by week</div>
          <table className="payoff stats-weeks">
            <thead><tr><th scope="col">Week of</th><th scope="col">You typed</th><th scope="col">Operating</th><th scope="col">Started by {outpostName()}</th><th scope="col">Merged</th><th scope="col">{w("Crew")} time</th><th scope="col">Used</th></tr></thead>
            <tbody>
              {[...home.board.weeks].reverse().map((w) => (
                <tr key={w.week}><th scope="row">{weekRange(w.week, false)}</th><td>{w.requests}</td><td>{w.requests ? `${w.operating}%` : "–"}</td><td>{w.byMae}</td><td>{w.prs.merged}</td><td>{w.seconds ? hours(w.seconds) : "–"}</td><td>{w.cost ? money(w.cost) : "–"}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
