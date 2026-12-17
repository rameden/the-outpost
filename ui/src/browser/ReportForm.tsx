// The form a bug report is saved with: a title, what happened and what you expected. Stopping a
// recording asks it (RecordBar.tsx), and so does "Report what just happened" (LookbackBar.tsx),
// which also asks where it went wrong, since there was no recording to mark it in.

import { useState } from "react";
import { Button, Field, Input, TextArea } from "../parts/parts.tsx";

export type ReportFields = { title: string; actual: string; expected: string; wrong?: string };

export function ReportForm({ label, busy, wrong, back, onBack, onDiscard, onSave }: {
  label: string; busy: boolean; wrong?: boolean; back: string; onBack: () => void; onDiscard?: () => void; onSave: (form: ReportFields) => void;
}) {
  const [form, setForm] = useState<ReportFields>({ title: "", actual: "", expected: "", ...(wrong ? { wrong: "" } : {}) });
  return (
    <form className="browser-record stopping" aria-label={label} onSubmit={(e) => { e.preventDefault(); onSave(form); }}>
      <Field label="Title"><Input value={form.title} maxLength={120} placeholder="Named by what happened, if left empty" onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
      <Field label="What happened"><TextArea rows={2} value={form.actual} maxLength={2000} autoFocus onChange={(e) => setForm({ ...form, actual: e.target.value })} /></Field>
      <Field label="What you expected"><TextArea rows={2} value={form.expected} maxLength={2000} onChange={(e) => setForm({ ...form, expected: e.target.value })} /></Field>
      {wrong && (
        <Field label="Where it went wrong"><Input value={form.wrong ?? ""} maxLength={2000} placeholder="Marked at the end, where you are now"
          onChange={(e) => setForm({ ...form, wrong: e.target.value })} /></Field>
      )}
      <div className="browser-record-actions">
        <Button variant="quiet" small disabled={busy} onClick={onBack}>{back}</Button>
        {onDiscard && <Button variant="danger" small disabled={busy} onClick={onDiscard}>Discard</Button>}
        <Button type="submit" variant="primary" small disabled={busy}>Save report</Button>
      </div>
    </form>
  );
}
