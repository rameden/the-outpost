// The bar above the page while a bug report is being recorded (src/shared/bugreport.ts): how many
// steps so far, a note to put in where you are now, "Went wrong here" to mark the moment, and
// Stop, which asks what happened and what you expected before it saves the report (or discards it).
//
// The recording is the outpost's, not this window's: the browser's state carries it, so the bar
// shows in every window, and on another tab it offers to show the one being recorded.

import { useState } from "react";
import type { BrowserRecording, BugReportSummary } from "../../../src/shared/bugreport.ts";
import { Icon } from "../components/bits.tsx";
import { noteRecording, stopRecording } from "../services/browser.service.ts";

// front: the tab showing. onShow: bring a tab to the front. onSaved: the report it became.
export function RecordBar({ recording, front, onShow, onSaved, onError }: {
  recording: BrowserRecording; front?: string; onShow: (tab: string) => void; onSaved: (report: BugReportSummary) => void; onError: (e: unknown) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [form, setForm] = useState({ title: "", actual: "", expected: "" });
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e) { onError(e); }
    finally { setBusy(false); }
  };
  const add = (wrong: boolean) => run(async () => { await noteRecording(recording.tab, note, wrong); setNote(""); });
  const stop = (discard: boolean) => run(async () => {
    const r = await stopRecording(recording.tab, discard ? { discard: true } : form);
    setStopping(false);
    if (r.report) onSaved(r.report);
  });
  const steps = `${recording.steps} ${recording.steps === 1 ? "step" : "steps"}`;

  if (recording.tab !== front) {
    return (
      <div className="browser-record" role="status">
        <span className="browser-record-dot" aria-hidden="true" />
        <span className="browser-record-said">Recording another tab ({steps}).</span>
        <button type="button" className="btn small quiet" onClick={() => onShow(recording.tab)}>Show</button>
      </div>
    );
  }
  if (stopping) {
    return (
      <form className="browser-record stopping" aria-label="Save the bug report" onSubmit={(e) => { e.preventDefault(); void stop(false); }}>
        <label>Title<input value={form.title} maxLength={120} placeholder="Named by what happened, if left empty" onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
        <label>What happened<textarea rows={2} value={form.actual} maxLength={2000} autoFocus onChange={(e) => setForm({ ...form, actual: e.target.value })} /></label>
        <label>What you expected<textarea rows={2} value={form.expected} maxLength={2000} onChange={(e) => setForm({ ...form, expected: e.target.value })} /></label>
        <div className="browser-record-actions">
          <button type="button" className="btn small quiet" disabled={busy} onClick={() => setStopping(false)}>Keep recording</button>
          <button type="button" className="btn small danger" disabled={busy} onClick={() => void stop(true)}>Discard</button>
          <button type="submit" className="btn small primary" disabled={busy}>Save report</button>
        </div>
      </form>
    );
  }
  return (
    <div className="browser-record" role="status" aria-label={`Recording a bug report, ${steps}`}>
      <span className="browser-record-dot" aria-hidden="true" />
      <span className="browser-record-said">Recording · {steps}</span>
      <input className="browser-record-note" aria-label="A note for the recording" value={note} maxLength={2000} placeholder="Add a note here…"
        onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && note.trim()) { e.preventDefault(); void add(false); } }} />
      <button type="button" className="btn small quiet" disabled={busy || !note.trim()} title="Put this note into the recording where you are now" onClick={() => void add(false)}>Add note</button>
      <button type="button" className="btn small quiet browser-record-wrong" disabled={busy} title="Mark this moment as where it went wrong (with the note, if you wrote one)" onClick={() => void add(true)}><Icon name="flag" /> Went wrong here</button>
      <button type="button" className="btn small primary" disabled={busy} title="Stop, and save what was recorded as a bug report" onClick={() => setStopping(true)}>Stop</button>
    </div>
  );
}
