// A reply's ADHD version: the button left of Note, on a finished run's footer. The first press
// has the smallest model rewrite the reply by the ADHD-style rules (adhdversion.service.ts on the
// server, which keeps it); the reply then shows that version, and pressing again shows the
// original. For replies written before ADHD-style replies were switched on, or with them off.
// A reply written ADHD-style gets the same button the other way round: its regular version,
// rewritten back to ordinary prose (the original stays the ADHD one: there was never another).
import { useState } from "react";
import { errorText } from "../services/api.service.ts";
import { SAME_TWICE, sendOnce } from "../services/sendonce.service.ts";
import { complain } from "../components/StatusLine.tsx";
import { IconButton } from "../parts/parts.tsx";

type Reply = { id: string; text: string };

// The mark beside who wrote an answer that's ADHD'ed (written that way, or shown in its ADHD version):
// small, bold and raised against the name, like a trademark.
export const AdhdBadge = ({ rewritten }: { rewritten: boolean }) => (
  <span className="adhd-mark" title={rewritten ? "Shown in its ADHD version, rewritten from the answer as written" : "Written with ADHD-style replies on"}>ADHD'ed</span>
);

// `written`: the reply was written ADHD-style, so the other version is the regular one.
export function useAdhdVersion(reply: Reply | undefined, written = false) {
  const [version, setVersion] = useState<{ of: string; text: string } | null>(null); // written for this reply text
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const ready = !!reply && version?.of === reply.text;

  async function press() {
    if (!reply || busy) return;
    if (on) return setOn(false);
    if (ready) return setOn(true);
    setBusy(true);
    try {
      const r = await sendOnce<{ text: string }>("/api/adhd-version", written ? { text: reply.text, regular: true } : { text: reply.text }, SAME_TWICE);
      setVersion({ of: reply.text, text: r.text });
      setOn(true);
    } catch (e) { complain(errorText(e)); } finally { setBusy(false); }
  }

  const shown = reply && on && ready ? { id: reply.id, text: version!.text } : null;
  const name = written ? "regular version" : "ADHD version";
  const label = busy ? `Writing the ${name}…` : on ? (written ? "Show the ADHD version" : "Show the original") : written ? "Regular version" : "ADHD version";
  const title = busy ? label : on ? "Show this answer as it was written"
    : written ? "Show this answer as a regular reply, rewritten from the ADHD-style one: the same facts in ordinary prose"
    : "Show this answer ADHD-style: next step first, numbered steps, no filler";
  const button = reply && (
    <IconButton icon="checklist" label={label} title={title} on={on} aria-pressed={on} disabled={busy} onClick={() => void press()} />
  );
  return { button, shown };
}
