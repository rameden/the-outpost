// "Make this an eval": turns a finished run into a test case for the harness. One optional line
// says what should have happened (a thumbs-down note is offered as the start). The form sits under
// the run's footer, beside the feedback's own box.

import { useState } from "react";
import { errorText } from "../../services/api.service.ts";
import { sendOnce } from "../../services/sendonce.service.ts";
import { Button, Field, LinkButton, TextArea } from "../../parts/parts.tsx";
import type { Given } from "./useFeedback.tsx";

type Promoted = { ok: true; id: string; dir?: string; files?: number; warnings?: string[] };
export function useEvalForm(expId: string, given?: Given) {
  const [open, setOpen] = useState(false);
  const [expect, setExpect] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Promoted | null>(null);
  const start = () => { setExpect(given?.rating === "down" ? given.note ?? "" : ""); setError(""); setOpen(true); };
  async function save() {
    setBusy(true);
    setError("");
    try {
      const text = expect.trim();
      const r = await sendOnce<Promoted>("/api/evals/promote", { expedition: expId, ...(text ? { expect: text } : {}) });
      setDone(r);
      setOpen(false);
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  const button = (
    <LinkButton aria-expanded={open} title="Save this run as a test case, so future changes are checked against it" onClick={() => (open ? setOpen(false) : start())}>Make this an eval</LinkButton>
  );
  const below = open ? (
    <form className="fb-form" onSubmit={(ev) => { ev.preventDefault(); void save(); }}>
      <Field label="What should have happened?">
        <TextArea id={`eval-${expId}`} value={expect} rows={2} autoFocus placeholder="Optional" onChange={(ev) => setExpect(ev.target.value)} />
      </Field>
      {error && <div className="fb-error" role="alert">{error}</div>}
      <div className="fb-form-row">
        <Button small variant="quiet" onClick={() => setOpen(false)}>Cancel</Button>
        <Button type="submit" small variant="primary" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      </div>
    </form>
  ) : done ? (
    <div className="fb-saved fb-eval-done" role="status">
      <span>Saved as an eval in {done.dir ?? `camp/evals/${done.id}`}</span>
      <span>To run it again on today's code: npm run eval:replay</span>
      {(done.warnings ?? []).map((x, i) => <span key={i}>{x}</span>)}
    </div>
  ) : null;
  return { button, below };
}
