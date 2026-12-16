// The weekly Rules report (camp/reports/rules/<monday>.md, written on Friday afternoons): a quiet fold
// above everyone's rules on the Memory page, shown only once there's a report. It opens the newest,
// rendered like the other reports; older weeks are in a small picker. Weeks are said month first.

import { useEffect, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Banner, Disclosure, Field, Select } from "../parts/parts.tsx";
import { Markdown } from "../components/Markdown.tsx";

type Week = { week: string; label: string };
type Report = Week & { text: string };

// This week's Monday, as the reports are named.
export function mondayOf(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function RulesReport({ now }: { now?: Date }) {
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [open, setOpen] = useState(false);
  const [week, setWeek] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    api<{ reports?: Week[] }>("/api/rules-reports")
      .then((r) => { if (live) { const list = r.reports ?? []; setWeeks(list); setWeek((w) => w || list[0]?.week || ""); } })
      .catch(() => { if (live) setWeeks([]); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!open || !week || report?.week === week) return;
    let live = true;
    setError("");
    api<Report>(`/api/rules-report?week=${encodeURIComponent(week)}`)
      .then((r) => { if (live) setReport(r); })
      .catch((e) => { if (live) { setReport(null); setError(errorText(e)); } });
    return () => { live = false; };
  }, [open, week, report?.week]);

  if (!weeks.length) return null;
  const newest = weeks[0];
  const title = newest.week === mondayOf(now) ? "This week's report" : `Rules report, ${newest.label}`;
  // The report's own heading names the week, which the fold and the picker already say.
  const body = report?.week === week ? report.text.replace(/^# .*\n+/, "") : "";
  return (
    <div className="rules-report">
      <Disclosure summary={title} open={open} onToggle={setOpen}>
        {open && (
          <div className="rules-report-body">
            {weeks.length > 1 && (
              <Field label="Week" className="rules-report-week">
                <Select aria-label="Which week's Rules report" value={week} onChange={(ev) => setWeek(ev.target.value)}>
                  {weeks.map((x) => <option key={x.week} value={x.week}>{x.label}</option>)}
                </Select>
              </Field>
            )}
            {error ? <Banner tone="bad" title={error} />
              : body ? <Markdown text={body} className="rules-report-text" />
              : <p className="meta">Loading…</p>}
          </div>
        )}
      </Disclosure>
    </div>
  );
}
