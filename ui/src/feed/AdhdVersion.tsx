// A reply's ADHD version: the button left of Note, on a finished run's footer. The first press
// has the smallest model rewrite the reply by the ADHD-style rules (adhdversion.service.ts on the
// server, which keeps it); the reply then shows that version, and pressing again shows the
// original. For replies written before ADHD-style replies were switched on, or with them off.
import { useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { Icon } from "../components/bits.tsx";
import { complain } from "../components/StatusLine.tsx";
import { cx } from "../utils/format.ts";

type Reply = { id: string; text: string };

// The badge beside who wrote an answer that's ADHD'ed: written that way, or shown in its ADHD version.
export const AdhdBadge = ({ rewritten }: { rewritten: boolean }) => (
  <span className="adhd-badge" title={rewritten ? "Shown in its ADHD version, rewritten from the answer as written" : "Written with ADHD-style replies on"}>ADHD'ed</span>
);

export function useAdhdVersion(reply: Reply | undefined) {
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
      const r = await api<{ text: string }>("/api/adhd-version", { text: reply.text });
      setVersion({ of: reply.text, text: r.text });
      setOn(true);
    } catch (e) { complain(errorText(e)); } finally { setBusy(false); }
  }

  const shown = reply && on && ready ? { id: reply.id, text: version!.text } : null;
  const button = reply && (
    <button type="button" className={cx("icon-btn", on && "on")} aria-pressed={on} disabled={busy}
      aria-label={busy ? "Writing the ADHD version…" : on ? "Show the original" : "ADHD version"}
      title={busy ? "Writing the ADHD version…" : on ? "Show this answer as it was written" : "Show this answer ADHD-style: next step first, numbered steps, no filler"}
      onClick={() => void press()}>
      <Icon name="checklist" />
    </button>
  );
  return { button, shown };
}
