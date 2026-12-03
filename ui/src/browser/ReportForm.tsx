// The form a bug report is saved with: a title, what happened and what you expected. Stopping a
// recording asks it (RecordBar.tsx), and so does "Report what just happened" (LookbackBar.tsx),
// which also asks where it went wrong, since there was no recording to mark it in.

import { useState } from "react";

export type ReportFields = { title: string; actual: string; expected: string; wrong?: string };

export function ReportForm({ label, busy, wrong, back, onBack, onDiscard, onSave }: {
  label: string; busy: boolean; wrong?: boolean; back: string; onBack: () => void; onDiscard?: () => void; onSave: (form: ReportFields) => void;
}) {
  const [form, setForm] = useState<ReportFields>({ title: "", actual: "", expected: "", ...(wrong ? { wrong: "" } : {}) });
  return (
    <form className="browser-record stopping" aria-label={label} onSubmit={(e) => { e.preventDefault(); onSave(form); }}>
      <label>Title<input value={form.title} maxLength={120} placeholder="Named by what happened, if left empty" onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
      <label>What happened<textarea rows={2} value={form.actual} maxLength={2000} autoFocus onChange={(e) => setForm({ ...form, actual: e.target.value })} /></label>
      <label>What you expected<textarea rows={2} value={form.expected} maxLength={2000} onChange={(e) => setForm({ ...form, expected: e.target.value })} /></label>
      {wrong && (
        <label>Where it went wrong<input value={form.wrong ?? ""} maxLength={2000} placeholder="Marked at the end, where you are now"
          onChange={(e) => setForm({ ...form, wrong: e.target.value })} /></label>
      )}
      <div className="browser-record-actions">
        <button type="button" className="btn small quiet" disabled={busy} onClick={onBack}>{back}</button>
        {onDiscard && <button type="button" className="btn small danger" disabled={busy} onClick={onDiscard}>Discard</button>}
        <button type="submit" className="btn small primary" disabled={busy}>Save report</button>
      </div>
    </form>
  );
}
