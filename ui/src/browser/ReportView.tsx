// One bug report, in the browser in place of the page: its steps as a timeline, each with
// the picture taken after it, and the console and the requests the recording kept, with what
// failed marked and placed after the step it followed.
//
// "Draft a ticket" first shows what of the report would leave this machine, and where it would go
// (ReportLeaving), to leave out what shouldn't. Its own button asks the server for a ticket
// written from the report less what you left out (its steps, what you said happened and expected,
// the failing request or console error called out) and opens the ticket's own form with it:
// nothing is filed until you save it there. A ticket filed from the report is named here afterwards.

import { useEffect, useState } from "react";
import { isFailed, stepLine, type BugReport, type ReportStep } from "../../../src/shared/bugreport.ts";
import type { ReportCut } from "../../../src/shared/reportcut.ts";
import { Button, Disclosure, IconButton, ShotTimeline, Tabs, type Shot } from "../parts/parts.tsx";
import { ask } from "../components/Confirm.tsx";
import { reportShotUrl } from "../services/api.service.ts";
import { loadReport, removeReport } from "../services/browser.service.ts";
import { filedFrom, newTicket, showTicket, useTickets } from "../stores/tickets.store.ts";
import { cx, when } from "../utils/format.ts";
import { ReportLeaving } from "./ReportLeaving.tsx";

type Pane = "steps" | "console" | "network";
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };
// The step that had just been done when something happened `at` ms in.
const stepBefore = (steps: ReportStep[], at: number) => steps.filter((s) => s.at <= at && s.kind !== "note").at(-1)?.n ?? 0;

export function ReportView({ id, onClose, onDeleted, onError }: { id: string; onClose: () => void; onDeleted: () => void; onError: (e: unknown) => void }) {
  const [report, setReport] = useState<BugReport | null>(null);
  const [kept, setKept] = useState<ReportCut | undefined>(undefined); // what was kept to leave out of it
  const [broken, setBroken] = useState(false); // ...and that couldn't be read
  const [leaving, setLeaving] = useState(false); // showing what would leave, before a ticket is drafted
  const [gone, setGone] = useState("");
  const [pane, setPane] = useState<Pane>("steps");
  const [picked, setPicked] = useState<string>(""); // the picture showing: a step's, or the end's
  const { tickets } = useTickets();
  useEffect(() => {
    let alive = true;
    setReport(null); setGone(""); setLeaving(false);
    loadReport(id).then((r) => {
      if (!alive) return;
      setReport(r.report); setKept(r.cut); setBroken(!!r.cutBroken);
      // It opens on where it went wrong, if you marked that; else on how the page was left.
      const wrong = r.report.steps.find((s) => s.kind === "note" && s.wrong);
      setPicked(wrong?.shot ?? r.report.endShot ?? r.report.steps.findLast((s) => s.shot)?.shot ?? "");
    }).catch((e) => { if (alive) setGone(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [id]);

  const head = (
    <div className="browser-report-head">
      <IconButton icon="chevronLeft" label="Back to the page" onClick={onClose} />
      <b>{report?.title ?? "Bug report"}</b>
    </div>
  );
  if (gone) return <section className="browser-report" aria-label="Bug report">{head}<div className="form-error browser-error" role="alert">{gone}</div></section>;
  if (!report) return <section className="browser-report" aria-label="Bug report">{head}<p className="browser-wait">Opening the report…</p></section>;

  const filed = filedFrom(tickets, report.id);
  const failed = report.network.filter(isFailed);
  const errors = report.console.filter((l) => l.level === "error");
  const remove = async () => {
    if (!(await ask({ title: "Delete this bug report?", body: "Its steps, pictures, console and requests are deleted. A ticket filed from it stays.", action: "Delete", danger: true }))) return;
    try { await removeReport(report.id); onDeleted(); } catch (e) { onError(e); }
  };

  // The pictures, in order, as the catalog's ShotTimeline: each step's that has one, and the page as it was left.
  // A click, a page change and the note that says where it went wrong carry the card's flags.
  const shots: Shot[] = [
    ...report.steps.filter((s) => s.shot).map((s) => ({ id: s.shot!, src: reportShotUrl(report.id, s.shot!), at: seconds(s.at), label: s.kind === "note" ? (s.wrong ? "Went wrong here" : "A note") : stepLine(s),
      flag: s.kind === "click" ? "click" as const : s.kind === "navigate" ? "nav" as const : s.kind === "note" && s.wrong ? "error" as const : undefined })),
    ...(report.endShot ? [{ id: report.endShot, src: reportShotUrl(report.id, report.endShot), at: seconds(report.duration), label: "As it was left" }] : []),
  ];
  return (
    <section className="browser-report" aria-label={`Bug report: ${report.title}`}>
      {head}
      <div className="browser-report-meta">
        <span>{when(report.created)} · {report.steps.length} {report.steps.length === 1 ? "step" : "steps"} over {seconds(report.duration)} · {report.viewport.width}×{report.viewport.height} · <code>{report.id}</code></span>
        <span className="browser-report-url" title={report.start.url}>{report.start.url}</span>
        {report.from && (
          <span className="browser-report-from">
            Not recorded here: {report.from.via === "link" ? "sent in through an upload link" : "imported from a file"}{report.from.name ? ` (${report.from.name})` : ""} on {when(report.from.at)}. It's someone else's account of a page, checked for its shape, not for its truth.
          </span>
        )}
      </div>
      {(report.actual || report.expected) && (
        <dl className="browser-report-said">
          {report.actual && <><dt>What happened</dt><dd>{report.actual}</dd></>}
          {report.expected && <><dt>Expected</dt><dd>{report.expected}</dd></>}
        </dl>
      )}
      <div className="browser-report-actions">
        {filed.map((t) => <Button key={t.key} variant="quiet" small title={t.title} onClick={() => showTicket(t.key)}>{t.key}</Button>)}
        <Button variant="primary" small aria-pressed={leaving} title="See what of the report would leave this machine, then write a ticket from it. Nothing is filed until you save it." onClick={() => setLeaving(true)}>{filed.length ? "Draft another ticket" : "Draft a ticket"}</Button>
        <Button variant="danger" small onClick={() => void remove()}>Delete</Button>
      </div>
      {leaving ? (
        <ReportLeaving report={report} kept={kept} broken={broken} onBack={() => setLeaving(false)} onError={onError}
          onDrafted={(draft, cut) => { setKept(cut); setBroken(false); setLeaving(false); newTicket(draft); }} />
      ) : <>
      {shots.length > 1 && <ShotTimeline label="Pictures" selected={picked} onSelect={setPicked} shots={shots} />}
      {picked && <img className="browser-report-shot" src={reportShotUrl(report.id, picked)} alt={picked === "end.jpg" ? "The page as you left it" : `The page after step ${parseInt(picked, 10)}`} />}
      <Tabs label="Bug report" value={pane} onChange={(p) => setPane(p as Pane)}
        tabs={([["steps", "Steps", report.steps.length, false], ["console", "Console", errors.length, true], ["network", "Network", failed.length, true]] as const).map(([p, label, n, bad]) => ({
          id: p, label: <>{label}{n > 0 && <span className={cx("pc-count", bad && "browser-count-bad")} aria-label={bad ? `${n} ${p === "console" ? (n === 1 ? "error" : "errors") : "failed"}` : undefined}>{n}</span>}</>,
        }))} />
      <div className="browser-report-body" role="tabpanel">
        {pane === "steps" && (
          <ol className="browser-report-steps">
            {report.steps.map((s) => (
              <li key={s.n} className={cx(s.kind === "note" && "note", s.kind === "note" && s.wrong && "wrong", s.shot && s.shot === picked && "picked")}>
                <Button variant="quiet" className="browser-report-step" disabled={!s.shot} aria-pressed={!!s.shot && s.shot === picked} title={s.shot ? "Show the page after this step" : undefined} onClick={() => s.shot && setPicked(s.shot)}>
                  <span className="browser-report-n">{s.n}</span>
                  <span className="browser-report-line">{stepLine(s)}</span>
                  <small>{seconds(s.at)}</small>
                </Button>
              </li>
            ))}
            {report.endShot && (
              <li className={cx("end", picked === report.endShot && "picked")}>
                <Button variant="quiet" className="browser-report-step" aria-pressed={picked === report.endShot} onClick={() => setPicked(report.endShot!)}>
                  <span className="browser-report-n">■</span><span className="browser-report-line">Stopped on {pathOf(report.end.url)}</span><small>{seconds(report.duration)}</small>
                </Button>
              </li>
            )}
            {report.cut && <li className="note"><span className="browser-report-line">It ran past the most steps a report holds: what came after isn't here.</span></li>}
          </ol>
        )}
        {pane === "console" && (report.console.length ? (
          <ul className="browser-report-lines">
            {report.console.map((l, i) => (
              <li key={i} className={l.level}>
                <small>{seconds(l.at)} · after step {stepBefore(report.steps, l.at)}</small>
                <pre>{l.text}{l.stack ? `\n${l.stack}` : ""}</pre>
                {l.source && <small>{l.source}</small>}
              </li>
            ))}
          </ul>
        ) : <p className="browser-wait">The page logged nothing while you recorded.</p>)}
        {pane === "network" && (report.network.length ? (
          <ul className="browser-report-lines">
            {report.network.map((r, i) => (
              <li key={i} className={isFailed(r) ? "error" : undefined}>
                <small>{seconds(r.at)} · after step {stepBefore(report.steps, r.at)} · {r.type}{r.ms !== undefined ? ` · ${r.ms} ms` : ""}</small>
                <pre>{r.method} {pathOf(r.url)} → {r.status ? `${r.status}${r.statusText ? ` ${r.statusText}` : ""}` : r.error ?? "no answer"}</pre>
                {(r.requestBody || r.responseBody) && (
                  <Disclosure summary="What was sent and answered">
                    {r.requestBody && <><small>Sent</small><pre>{r.requestBody}</pre></>}
                    {r.responseBody && <><small>Answered</small><pre>{r.responseBody}</pre></>}
                  </Disclosure>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="browser-wait">The page made no requests while you recorded.</p>)}
      </div>
      </>}
    </section>
  );
}
