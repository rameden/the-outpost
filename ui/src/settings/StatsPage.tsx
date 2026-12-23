// Stats: the scoreboard (src/services/reports/reports.service.ts). How much of what you typed in a week was deciding
// something and how much was operating the pipeline, what the camp started by itself, how the
// pull requests went, and who on the crew did the work. It follows the chart rules the rest of
// the page keeps: figures wear text ink, one hue carries magnitude, a bar is thin, square at the
// baseline and rounded at the end that says how much, and every week is also there as a table.

import { useState } from "react";
import { Banner, BarList, Bone, EmptyState, Field, Select, Skeleton, SpecTable, Stat, StatRow } from "../parts/parts.tsx";
import { plural, weekRange, moneySaid, moneyShort } from "../utils/format.ts";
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

// Ranked bars on one baseline: a name, a bar, and its figure, largest first.
function Bars({ rows, label }: { rows: { name: string; n: number }[]; label: string }) {
  return <BarList label={label} items={rows.map((r) => ({ label: r.name, value: r.n }))} />;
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
        <Field label="Show">
          <Select value={project} onChange={(ev) => setProject(ev.target.value)}>
            <option value="">everything</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
      )}
      {note && <Banner tone="bad" title={note} />}
      {!home ? <Skeleton label="Counting…"><Bone w="22%" /><Bone h={72} /><Bone h={120} /></Skeleton> : !shown ? <EmptyState no="STATS 00" title="Nothing to count yet">Nothing has been asked of the {w("crew")} in the last five weeks, so there's nothing to count yet.</EmptyState> : (
        <>
          <div className="section-label">The week of {shown.week.label}</div>
          <StatRow label="The week in numbers">
            <Stat label="Requests you typed" value={String(shown.week.requests)} foot={versus(shown.week.requests, shown.before?.requests || undefined)} />
            <Stat label="Spent operating" value={`${shown.week.operating}%`} foot={versus(shown.week.operating, shown.before?.requests ? shown.before.operating : undefined, "%")} />
            <Stat label={`Started by ${outpostName()}`} value={String(shown.week.byMae)} foot={shown.week.byMae ? "runs a trigger began for you" : "nothing yet: no trigger is on"} />
            {shown.week.perTicket !== null && <Stat label="Requests per ticket" value={String(Math.round(shown.week.perTicket * 10) / 10)} foot="the typical ticket this week" />}
            <Stat label="Pull requests merged" value={String(shown.week.prs.merged)}
              foot={shown.week.prs.merged ? [shown.week.prs.rounds !== null ? `${shown.week.prs.rounds} ${plural(shown.week.prs.rounds, "round")} of review` : "", shown.week.prs.hoursToMerge !== null ? `${Math.round(shown.week.prs.hoursToMerge)} h open` : ""].filter(Boolean).join(", ") : `${shown.week.prs.opened} opened`} />
            <Stat label={`${w("Crew")} time`} value={hours(shown.week.seconds)} foot={`${moneySaid(shown.week.cost, shown.week.guessed)} at API prices`} />
          </StatRow>
          <p className="pc-hint">Spent operating is the share of what you typed that was running the pipeline (bringing in review feedback, asking for a write-up, saying go ahead) rather than deciding something. Lower is better.</p>
          <div className="stats-bars">
            <div>
              <span className="pc-label">What you asked for</span>
              <Bars label="What you asked for" rows={(Object.entries(shown.week.kinds) as [Kind, number][]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ name: KIND[k], n }))} />
            </div>
            <div>
              <span className="pc-label">Who did the work</span>
              <Bars label="Who did the work" rows={shown.week.crew.map((c) => ({ name: c.who, n: c.runs }))} />
            </div>
          </div>
          <div className="section-label">Week by week</div>
          <SpecTable columns={[
            { key: "week", label: "Week of" }, { key: "requests", label: "You typed", num: true }, { key: "operating", label: "Operating", num: true },
            { key: "started", label: `Started by ${outpostName()}`, num: true }, { key: "merged", label: "Merged", num: true },
            { key: "time", label: `${w("Crew")} time`, num: true }, { key: "used", label: "Used", num: true },
          ]} rows={[...home.board.weeks].reverse().map((k) => ({
            week: weekRange(k.week, false), requests: k.requests, operating: k.requests ? `${k.operating}%` : "–", started: k.byMae,
            merged: k.prs.merged, time: k.seconds ? hours(k.seconds) : "–", used: k.cost ? moneyShort(k.cost, k.guessed) : "–",
          }))} />
        </>
      )}
    </div>
  );
}
