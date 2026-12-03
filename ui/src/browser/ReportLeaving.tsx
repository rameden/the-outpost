// What leaves this machine from a bug report, shown before a ticket is drafted from it, with what
// you leave out (ReportCut, src/shared/bugreport.ts).
//
// Drafting sends nothing: the ticket is written here from the report alone and kept as an Outpost
// ticket. What's made from the report leaves later, when a crew member's model reads it: the
// ticket's text (when one works on it, or it's attached to a message), and the report itself
// through the crew's bug_report tool (its steps, what failed, and a picture when it asks), which
// the ticket points them to. So each thing here says where it goes: the ticket, the crew's
// reading, or both.
//
// You can leave out a failed request (or only what it sent and was answered), a console error, a
// picture, and block out parts of a picture: drag a box on it. What you leave out of the ticket is
// left out of it now. Keep with the report stores the choices beside it (cuts.json), so the crew's
// reading leaves out the same and the next draft starts from them; without it the crew still reads
// the whole report, and the picture choices change nothing (a ticket has no pictures). Nothing here
// can put back what the report itself masked or never kept. The report isn't changed either way.

import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { errorLine, failedRequest, IN_READING, IN_TICKET, MAX_BOXES, shotsOf, stepLine, type BugReport, type BugTicketDraft, type CutBox, type ReportCut } from "../../../src/shared/bugreport.ts";
import { Icon } from "../components/bits.tsx";
import { reportShotUrl } from "../services/api.service.ts";
import { draftReportTicket } from "../services/browser.service.ts";
import { cx, when } from "../utils/format.ts";
import { w } from "../utils/words.ts";

const shotLabel = (report: BugReport, name: string) => {
  if (name === report.endShot) return "The page as it was left";
  const s = report.steps.find((x) => x.shot === name);
  return s ? `After step ${s.n}: ${stepLine(s)}` : name;
};
const answer = (r: BugReport["network"][number]) => (r.status ? `${r.status}${r.statusText ? ` ${r.statusText}` : ""}` : r.error || "no answer");
// Where one goes: into the ticket, and into the crew's reading of the report.
type Goes = { ticket: boolean; crew: boolean };

function Where({ goes }: { goes: Goes }) {
  if (!goes.ticket && !goes.crew) return <span className="browser-leave-where none">Stays here</span>;
  return <span className="browser-leave-where">{[goes.ticket && "Ticket", goes.crew && `${w("Crew")}'s reading`].filter(Boolean).join(" · ")}</span>;
}

// One picture: whether it goes, and its boxes, drawn by dragging on it.
function Picture({ report, name, sent, boxes, keep, goes, onSent, onBoxes }: {
  report: BugReport; name: string; sent: boolean; boxes: CutBox[]; keep: boolean; goes: Goes; onSent: (on: boolean) => void; onBoxes: (b: CutBox[]) => void;
}) {
  const img = useRef<HTMLImageElement>(null);
  const [drawing, setDrawing] = useState<{ x0: number; y0: number; box: CutBox } | null>(null);
  const [, setLoaded] = useState(false); // (once it has loaded, its own size is known)
  // The picture's own size, in its pixels (what a box is measured in): until it has loaded, the size the report says it was taken at.
  const wide = img.current?.naturalWidth || Math.round(report.viewport.width * (report.viewport.scale || 1)) || 1;
  const high = img.current?.naturalHeight || Math.round(report.viewport.height * (report.viewport.scale || 1)) || 1;
  const at = (e: ReactPointerEvent) => {
    const rect = img.current!.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / (rect.width || 1)) * wide), y = Math.round(((e.clientY - rect.top) / (rect.height || 1)) * high);
    return { x: Math.min(Math.max(x, 0), wide), y: Math.min(Math.max(y, 0), high) };
  };
  const span = (x0: number, y0: number, x1: number, y1: number): CutBox => ({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
  const full = boxes.length >= MAX_BOXES;
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!sent || full || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const p = at(e);
    setDrawing({ x0: p.x, y0: p.y, box: { x: p.x, y: p.y, w: 0, h: 0 } });
  };
  const move = (e: ReactPointerEvent) => { if (drawing) { const p = at(e); setDrawing({ ...drawing, box: span(drawing.x0, drawing.y0, p.x, p.y) }); } };
  const up = () => {
    if (!drawing) return;
    if (drawing.box.w >= 4 && drawing.box.h >= 4) onBoxes([...boxes, drawing.box]);
    setDrawing(null);
  };
  const style = (b: CutBox) => ({ left: `${(b.x / wide) * 100}%`, top: `${(b.y / high) * 100}%`, width: `${(b.w / wide) * 100}%`, height: `${(b.h / high) * 100}%` });
  const label = shotLabel(report, name);
  return (
    <li className={cx("browser-leave-picture", !sent && "out")}>
      <label className="browser-leave-check">
        <input type="checkbox" checked={sent} onChange={(e) => onSent(e.target.checked)} aria-label={`Send the picture: ${label}`} />
        <span className="browser-report-line">{label}</span>
        <Where goes={goes} />
      </label>
      {sent && (
        <>
          <div className="browser-leave-canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrawing(null)}
            title={full ? `At most ${MAX_BOXES} boxes on one picture` : "Drag to block out part of the picture"}>
            <img ref={img} src={reportShotUrl(report.id, name)} alt={label} draggable={false} loading="lazy" onLoad={() => setLoaded(true)} />
            {boxes.map((b, i) => (
              <span key={i} className="browser-leave-box" style={style(b)}>
                <button type="button" className="hist-icon" aria-label={`Remove box ${i + 1} on ${label}`} title="Remove this box" onClick={() => onBoxes(boxes.filter((_, j) => j !== i))}><Icon name="x" /></button>
              </span>
            ))}
            {drawing && <span className="browser-leave-box drawing" style={style(drawing.box)} />}
          </div>
          <small className="browser-leave-hint">
            {boxes.length ? `${boxes.length} blocked out (in grey, rounded out a little to the picture's grid). ` : "Drag on the picture to block out part of it. "}
            {!keep && `Without Keep with the report this changes nothing: a ticket has no pictures, and the ${w("crew")} sees the picture whole.`}
          </small>
        </>
      )}
    </li>
  );
}

export function ReportLeaving({ report, kept, onBack, onDrafted, onError }: {
  report: BugReport; kept?: ReportCut; onBack: () => void; onDrafted: (draft: BugTicketDraft, kept: ReportCut | undefined) => void; onError: (e: unknown) => void;
}) {
  const [shots, setShots] = useState(() => new Set(kept?.shots ?? []));
  const [requests, setRequests] = useState(() => new Set(kept?.requests ?? []));
  const [bodies, setBodies] = useState(() => new Set(kept?.bodies ?? []));
  const [lines, setLines] = useState(() => new Set(kept?.console ?? []));
  const [boxes, setBoxes] = useState<Record<string, CutBox[]>>(() => ({ ...(kept?.boxes ?? {}) }));
  const [keep, setKeep] = useState(!!kept);
  const [busy, setBusy] = useState(false);
  const toggle = (set: Set<number>, put: (s: Set<number>) => void, i: number, out: boolean) => { const next = new Set(set); if (out) next.add(i); else next.delete(i); put(next); };

  // What fails, by its place in the report's lists: the only requests and console lines anything made from it carries.
  const failed = report.network.flatMap((r, i) => (failedRequest(r) ? [i] : []));
  const errors = report.console.flatMap((l, i) => (errorLine(l) ? [i] : []));
  // Where each goes: the ticket names the first few still sent; the crew's reading the first many,
  // of those still sent if the choices are kept, of all of them if not.
  const goesOf = (all: number[], out: Set<number>) => {
    const sent = all.filter((i) => !out.has(i));
    return (i: number): Goes => ({ ticket: !out.has(i) && sent.indexOf(i) < IN_TICKET, crew: keep ? !out.has(i) && sent.indexOf(i) < IN_READING : all.indexOf(i) < IN_READING });
  };
  const requestGoes = goesOf(failed, requests), lineGoes = goesOf(errors, lines);
  const pictures = shotsOf(report);
  const notes = report.steps.filter((s) => s.kind === "note" && !s.wrong);
  const others = report.network.length - failed.length, quiet = report.console.length - errors.length;

  const confirm = async () => {
    if (busy) return;
    const cut: ReportCut = {
      shots: pictures.filter((n) => shots.has(n)),
      requests: [...requests].sort((a, b) => a - b),
      bodies: [...bodies].filter((i) => !requests.has(i)).sort((a, b) => a - b),
      console: [...lines].sort((a, b) => a - b),
      boxes: Object.fromEntries(Object.entries(boxes).filter(([n, b]) => b.length && !shots.has(n))),
    };
    setBusy(true);
    try { const r = await draftReportTicket(report.id, cut, keep); onDrafted(r.draft, r.kept ? cut : undefined); } catch (e) { onError(e); }
    finally { setBusy(false); }
  };

  return (
    <div className="browser-leave" aria-label="What leaves this machine">
      <div className="browser-leave-intro">
        <b>What leaves this machine</b>
        <p>Drafting sends nothing: the ticket is written here from the report and kept as an Outpost ticket. What's below leaves later, when a {w("crew")} member's model reads it: the <b>ticket</b>'s text when one works on it, and the report itself through the <b>{w("crew")}'s reading</b> (<code>bug_report</code>), which the ticket points them to. Untick what shouldn't go.</p>
        {report.from && (
          <p className="browser-report-from">Not recorded here: {report.from.via === "link" ? "sent in through an upload link" : "imported from a file"}{report.from.name ? ` (${report.from.name})` : ""} on {when(report.from.at)}. The ticket leads with that, and fences what the sender wrote.</p>
        )}
      </div>

      <section className="browser-leave-part" aria-label="Text">
        <h4>Text <Where goes={{ ticket: true, crew: true }} /></h4>
        <dl className="browser-report-said">
          <dt>Title</dt><dd>{report.title}</dd>
          {report.actual && <><dt>What happened</dt><dd>{report.actual}</dd></>}
          {report.expected && <><dt>Expected</dt><dd>{report.expected}</dd></>}
          {notes.length > 0 && <><dt>Notes</dt><dd>{notes.map((s) => (s as { text: string }).text).join("\n")}</dd></>}
          <dt>Steps</dt><dd>{report.steps.length} steps, from {report.start.url}</dd>
        </dl>
        <small className="browser-leave-hint">These go as they are: change the ticket's in its own form once it's drafted. Typing into a masked field is never in them.</small>
      </section>

      <section className="browser-leave-part" aria-label="Requests">
        <h4>Requests that failed</h4>
        {failed.length ? (
          <ul className="browser-leave-list">
            {failed.map((i) => {
              const r = report.network[i], out = requests.has(i), body = !!(r.requestBody || r.responseBody);
              return (
                <li key={i} className={cx(out && "out")}>
                  <label className="browser-leave-check">
                    <input type="checkbox" checked={!out} onChange={(e) => toggle(requests, setRequests, i, !e.target.checked)} aria-label={`Send ${r.method} ${r.url}`} />
                    <span className="browser-report-line"><code>{r.method} {r.url} → {answer(r)}</code></span>
                    <Where goes={requestGoes(i)} />
                  </label>
                  {body && !out && (
                    <label className="browser-leave-check sub">
                      <input type="checkbox" checked={!bodies.has(i)} onChange={(e) => toggle(bodies, setBodies, i, !e.target.checked)} aria-label={`Send what ${r.method} ${r.url} sent and was answered`} />
                      <span>With what it sent and was answered{r.requestBody && r.responseBody ? "" : r.requestBody ? " (sent only)" : " (answer only)"}</span>
                    </label>
                  )}
                  {out && !keep && <small className="browser-leave-hint">Left out of the ticket; still in the {w("crew")}'s reading unless you keep this with the report.</small>}
                </li>
              );
            })}
          </ul>
        ) : <p className="browser-wait">No request failed: none goes.</p>}
      </section>

      <section className="browser-leave-part" aria-label="Console">
        <h4>Console errors</h4>
        {errors.length ? (
          <ul className="browser-leave-list">
            {errors.map((i) => {
              const l = report.console[i], out = lines.has(i);
              return (
                <li key={i} className={cx(out && "out")}>
                  <label className="browser-leave-check">
                    <input type="checkbox" checked={!out} onChange={(e) => toggle(lines, setLines, i, !e.target.checked)} aria-label={`Send the console line ${l.text.slice(0, 80)}`} />
                    <span className="browser-report-line"><code>{l.text}</code></span>
                    <Where goes={lineGoes(i)} />
                  </label>
                  {out && !keep && <small className="browser-leave-hint">Left out of the ticket; still in the {w("crew")}'s reading unless you keep this with the report.</small>}
                </li>
              );
            })}
          </ul>
        ) : <p className="browser-wait">Nothing was logged as an error: no console line goes.</p>}
        {(others > 0 || quiet > 0) && <small className="browser-leave-hint">{[others && `${others} other ${others === 1 ? "request" : "requests"}`, quiet && `${quiet} other console ${quiet === 1 ? "line" : "lines"}`].filter(Boolean).join(" and ")} stay here: nothing made from the report has them.</small>}
      </section>

      <section className="browser-leave-part" aria-label="Pictures">
        <h4>Pictures</h4>
        {pictures.length ? (
          <ul className="browser-leave-list">
            {pictures.map((n) => (
              <Picture key={n} report={report} name={n} sent={!shots.has(n)} boxes={boxes[n] ?? []} keep={keep}
                goes={{ ticket: false, crew: keep ? !shots.has(n) : true }}
                onSent={(on) => { const next = new Set(shots); if (on) next.delete(n); else next.add(n); setShots(next); }}
                onBoxes={(b) => setBoxes((was) => ({ ...was, [n]: b }))} />
            ))}
          </ul>
        ) : <p className="browser-wait">The report has no pictures.</p>}
        <small className="browser-leave-hint">A picture is never taken while a masked field shows what it holds, so there are no masked fields to block out here: the report doesn't say where anything else sensitive is.</small>
      </section>

      <div className="browser-leave-foot">
        <label className="browser-leave-keep">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          <span>Keep with the report: the {w("crew")}'s reading leaves out the same, and the next draft starts from it.{kept && !keep ? " Unticked, what was kept is dropped." : ""}</span>
        </label>
        <div className="browser-report-actions">
          <button type="button" className="btn small quiet" onClick={onBack}>Back</button>
          <button type="button" className="btn small primary" disabled={busy} onClick={() => void confirm()}>{busy ? "Drafting…" : "Draft the ticket"}</button>
        </div>
      </div>
    </div>
  );
}
