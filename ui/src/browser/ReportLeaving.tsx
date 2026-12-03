// What leaves this machine from a bug report, shown before a ticket is drafted from it, with what
// you leave out (ReportCut, src/shared/reportcut.ts).
//
// Drafting sends nothing: the ticket is written here from the report alone and kept as an Outpost
// ticket. What's made from the report leaves later, when a crew member's model reads it: the
// ticket's text (when one works on it, or it's attached to a message), and the report itself
// through the crew's bug_report tool (its steps, what failed, and a picture when it asks), which
// the ticket points them to. Everything either would carry is shown here, as it would go
// (leavingOf, which a test holds to what the server builds), each with where it goes.
//
// You can leave out what you said happened or expected, a note, what was typed in a step, a failed
// request (or only what it sent and was answered), a console error (or only its stack), a picture,
// and parts of a picture: drag a box on it, or block out the whole of it from the keyboard. What
// you leave out is kept with the report by default (its cuts.json), so the crew's reading leaves
// out the same and the next draft starts from it; not kept, it's only the ticket's, and the crew
// can still read the whole report. One cut per report: adding to the kept one is free, putting
// something back asks first, since tickets drafted before say it's left out. Nothing here can put
// back what the report itself masked or never kept. The report isn't changed either way.

import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { BugReport, BugTicketDraft } from "../../../src/shared/bugreport.ts";
import { covers, isNoCut, leavingOf, MAX_BOXES, noCut, type CutBox, type Goes, type ReportCut, type Said } from "../../../src/shared/reportcut.ts";
import { Icon } from "../components/bits.tsx";
import { ask } from "../components/Confirm.tsx";
import { reportShotUrl } from "../services/api.service.ts";
import { draftReportTicket } from "../services/browser.service.ts";
import { cx, when } from "../utils/format.ts";
import { w } from "../utils/words.ts";

function Where({ goes }: { goes: Goes }) {
  if (!goes.ticket && !goes.crew) return <span className="browser-leave-where none">Stays here</span>;
  return <span className="browser-leave-where">{[goes.ticket && "Ticket", goes.crew && `${w("Crew")}'s reading`].filter(Boolean).join(" · ")}</span>;
}
// Said beside something left out that the crew can still read (Keep with the report is off).
const Still = ({ show }: { show: boolean }) => (show ? <small className="browser-leave-hint">Left out of the ticket; the {w("crew")} can still read it in the report.</small> : null);

// A box, and whether it goes.
function Check({ on, label, onChange, children, sub }: { on: boolean; label: string; onChange: (on: boolean) => void; children: ReactNode; sub?: boolean }) {
  return (
    <label className={cx("browser-leave-check", sub && "sub")}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      {children}
    </label>
  );
}

// One picture: whether it goes, and its boxes, drawn by dragging on it.
function Picture({ report, name, label, sent, boxes, goes, keep, onSent, onBoxes }: {
  report: BugReport; name: string; label: string; sent: boolean; boxes: CutBox[]; goes: Goes; keep: boolean; onSent: (on: boolean) => void; onBoxes: (b: CutBox[]) => void;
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
    if (full || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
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
  const whole = boxes.some((b) => b.x === 0 && b.y === 0 && b.w === wide && b.h === high);
  return (
    <li className={cx("browser-leave-picture", !sent && "out")}>
      <Check on={sent} label={`Send the picture: ${label}`} onChange={onSent}>
        <span className="browser-report-line">{label}</span>
        <Where goes={goes} />
      </Check>
      <Still show={!sent && !keep} />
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
          <div className="browser-leave-pictools">
            <small className="browser-leave-hint">{boxes.length ? `${boxes.length} blocked out, in grey, rounded out a little to the picture's grid.` : "Drag on the picture to block out part of it."}</small>
            {!whole && !full && <button type="button" className="btn small quiet" aria-label={`Block out the whole picture: ${label}`} onClick={() => onBoxes([...boxes, { x: 0, y: 0, w: wide, h: high }])}>Block out the whole picture</button>}
          </div>
        </>
      )}
    </li>
  );
}

export function ReportLeaving({ report, kept, broken, onBack, onDrafted, onError }: {
  report: BugReport; kept?: ReportCut; broken?: boolean; onBack: () => void; onDrafted: (draft: BugTicketDraft, kept: ReportCut | undefined) => void; onError: (e: unknown) => void;
}) {
  const [cut, setCut] = useState<ReportCut>(() => ({ ...noCut(), ...(kept ?? {}) }));
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const l = leavingOf(report, cut, keep);
  // Leave one out (out) or put it back, in one of the cut's lists.
  const flip = (k: "requests" | "bodies" | "console" | "stacks" | "typed" | "notes", i: number, out: boolean) =>
    setCut((c) => ({ ...c, [k]: out ? [...new Set([...c[k], i])].sort((a, b) => a - b) : c[k].filter((x) => x !== i) }));
  const flipSaid = (which: Said, out: boolean) => setCut((c) => ({ ...c, said: out ? [...new Set([...c.said, which])] : c.said.filter((x) => x !== which) }));
  const flipShot = (name: string, out: boolean) => setCut((c) => ({ ...c, shots: out ? [...new Set([...c.shots, name])] : c.shots.filter((x) => x !== name) }));
  const still = (out: boolean) => out && !keep;

  const confirm = async () => {
    if (busy) return;
    const sent: ReportCut = {
      ...cut,
      bodies: cut.bodies.filter((i) => !cut.requests.includes(i)),
      stacks: cut.stacks.filter((i) => !cut.console.includes(i)),
      boxes: Object.fromEntries(Object.entries(cut.boxes).filter(([n, b]) => b.length && !cut.shots.includes(n))),
    };
    let replace = false;
    if (broken) {
      if (!(await ask({ title: "Start over?", body: "What was kept to leave out of this report couldn't be read, and tickets drafted from it before say some of it was left out. Drafting now puts in its place only what's left out here.", action: "Start over" }))) return;
      replace = true;
    } else if (kept && !isNoCut(kept) && (!keep || !covers(sent, kept))) {
      if (!(await ask({ title: "Put back what was left out?", body: `Tickets drafted from this report before say some of what you've ticked again, or no longer keep, is left out. Going ahead lets the ${w("crew")} read it.`, action: "Put it back", danger: true }))) return;
      replace = true;
    }
    setBusy(true);
    try { const r = await draftReportTicket(report.id, sent, keep, replace); onDrafted(r.draft, r.kept ? sent : undefined); } catch (e) { onError(e); }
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
        {broken && <p className="form-error" role="alert">What was kept to leave out of this report couldn't be read. Until you draft again, the {w("crew")} is shown none of what could be left out; drafting starts over from what's ticked here.</p>}
      </div>

      <section className="browser-leave-part" aria-label="The report">
        <h4>The report <Where goes={{ ticket: true, crew: true }} /></h4>
        <dl className="browser-report-said">
          <dt>Title</dt><dd>{l.head.title}</dd>
          <dt>Report</dt><dd><code>{l.head.id}</code>, recorded {when(l.head.created)}</dd>
          <dt>Started at</dt><dd className="browser-leave-url">{l.head.start}</dd>
          <dt>Ended at</dt><dd className="browser-leave-url">{l.head.end} <Where goes={{ ticket: false, crew: true }} /></dd>
        </dl>
        <ul className="browser-leave-list">
          {l.said.map((s) => (
            <li key={s.which} className={cx(s.out && "out")}>
              <Check on={!s.out} label={`Send ${s.which === "actual" ? "what happened" : "what was expected"}`} onChange={(on) => flipSaid(s.which, !on)}>
                <span className="browser-report-line"><b>{s.which === "actual" ? "What happened" : "Expected"}:</b> {s.text}</span>
                <Where goes={s.goes} />
              </Check>
              <Still show={still(s.out)} />
            </li>
          ))}
        </ul>
        <small className="browser-leave-hint">The title goes as it is: change the ticket's in its own form once it's drafted.</small>
      </section>

      <section className="browser-leave-part" aria-label="Steps">
        <h4>Steps</h4>
        <ol className="browser-leave-list">
          {l.steps.map((s) => (
            <li key={s.n} className={cx(s.note?.out && "out")}>
              {s.note ? (
                <Check on={!s.note.out} label={`Send the note at step ${s.n}`} onChange={(on) => flip("notes", s.i, !on)}>
                  <span className="browser-report-n">{s.n}</span><span className="browser-report-line">{s.line}</span><Where goes={s.goes} />
                </Check>
              ) : (
                <div className="browser-leave-check"><span className="browser-report-n">{s.n}</span><span className="browser-report-line">{s.line}</span><Where goes={s.goes} /></div>
              )}
              {s.page && <small className="browser-leave-url sub">on {s.page}</small>}
              {s.finds && <small className="browser-leave-url sub">the {w("crew")}'s test finds it by {s.finds.join(", ")}</small>}
              {s.typed && (
                <Check sub on={!s.typed.out} label={`Send what was typed at step ${s.n}`} onChange={(on) => flip("typed", s.i, !on)}>
                  <span className={cx("browser-report-line", s.typed.out && "struck")}>With what was typed: <code>{s.typed.text}</code></span><Where goes={s.typed.goes} />
                </Check>
              )}
              <Still show={still(!!s.note?.out || !!s.typed?.out)} />
            </li>
          ))}
        </ol>
        <small className="browser-leave-hint">A step's page, and what the {w("crew")}'s test finds an element by, go only in the {w("crew")}'s reading. What was typed into a password or card field was never kept: those steps say masked.</small>
      </section>

      <section className="browser-leave-part" aria-label="Requests">
        <h4>Requests that failed</h4>
        {l.requests.length ? (
          <ul className="browser-leave-list">
            {l.requests.map((r) => (
              <li key={r.i} className={cx(r.out && "out")}>
                <Check on={!r.out} label={`Send ${r.method} ${r.url}`} onChange={(on) => flip("requests", r.i, !on)}>
                  <span className="browser-report-line"><code>{r.method} {r.url} → {r.status}</code> <small>{r.type}</small></span>
                  <Where goes={r.goes} />
                </Check>
                {r.body && !r.out && (
                  <>
                    <Check sub on={!r.body.out} label={`Send what ${r.method} ${r.url} sent and was answered`} onChange={(on) => flip("bodies", r.i, !on)}>
                      <span className={cx(r.body.out && "struck")}>With what it sent and was answered</span><Where goes={r.body.goes} />
                    </Check>
                    <details className="browser-leave-body">
                      <summary>Show it</summary>
                      {r.body.sent !== undefined && <><small>Sent</small><pre>{r.body.sent}</pre></>}
                      {r.body.answered !== undefined && <><small>Answered</small><pre>{r.body.answered}</pre></>}
                    </details>
                  </>
                )}
                <Still show={still(r.out || !!r.body?.out)} />
              </li>
            ))}
          </ul>
        ) : <p className="browser-wait">No request failed: none goes.</p>}
      </section>

      <section className="browser-leave-part" aria-label="Console">
        <h4>Console errors</h4>
        {l.console.length ? (
          <ul className="browser-leave-list">
            {l.console.map((c) => (
              <li key={c.i} className={cx(c.out && "out")}>
                <Check on={!c.out} label={`Send the console line ${c.text.slice(0, 80)}`} onChange={(on) => flip("console", c.i, !on)}>
                  <span className="browser-report-line"><code>{c.text}</code></span>
                  <Where goes={c.goes} />
                </Check>
                {c.source && <small className="browser-leave-url sub">from {c.source}</small>}
                {c.stack && !c.out && (
                  <>
                    <Check sub on={!c.stack.out} label={`Send the stack of ${c.text.slice(0, 80)}`} onChange={(on) => flip("stacks", c.i, !on)}>
                      <span className={cx(c.stack.out && "struck")}>With its stack</span><Where goes={c.stack.goes} />
                    </Check>
                    <details className="browser-leave-body"><summary>Show it</summary><pre>{c.stack.text}</pre></details>
                  </>
                )}
                <Still show={still(c.out || !!c.stack?.out)} />
              </li>
            ))}
          </ul>
        ) : <p className="browser-wait">Nothing was logged as an error: no console line goes.</p>}
        {(l.others.requests > 0 || l.others.console > 0) && <small className="browser-leave-hint">{[l.others.requests && `${l.others.requests} other ${l.others.requests === 1 ? "request" : "requests"}`, l.others.console && `${l.others.console} other console ${l.others.console === 1 ? "line" : "lines"}`].filter(Boolean).join(" and ")} stay here: nothing made from the report has them.</small>}
      </section>

      <section className="browser-leave-part" aria-label="Pictures">
        <h4>Pictures</h4>
        {l.pictures.length ? (
          <ul className="browser-leave-list">
            {l.pictures.map((p) => (
              <Picture key={p.name} report={report} name={p.name} label={p.label} sent={!p.out} boxes={cut.boxes[p.name] ?? []} goes={p.goes} keep={keep}
                onSent={(on) => flipShot(p.name, !on)}
                onBoxes={(b) => setCut((c) => ({ ...c, boxes: { ...c.boxes, [p.name]: b } }))} />
            ))}
          </ul>
        ) : <p className="browser-wait">The report has no pictures.</p>}
        <small className="browser-leave-hint">Pictures aren't in a ticket: the {w("crew")} sees one when it asks. {!keep && "Not kept with the report, what you leave out of them here changes nothing. "}A picture is never taken while a masked field shows what it holds; the report doesn't say where anything else sensitive is.</small>
      </section>

      <div className="browser-leave-foot">
        <label className="browser-leave-keep">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          <span>Keep with the report: the {w("crew")}'s reading leaves out the same, and the next draft starts from it.</span>
        </label>
        {!keep && <small className="browser-leave-hint" role="status">Not kept: only the ticket leaves these out. The {w("crew")} will still be able to read the whole report.</small>}
        <div className="browser-report-actions">
          <button type="button" className="btn small quiet" onClick={onBack}>Back</button>
          <button type="button" className="btn small primary" disabled={busy} onClick={() => void confirm()}>{busy ? "Drafting…" : "Draft the ticket"}</button>
        </div>
      </div>
    </div>
  );
}
