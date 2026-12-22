// Send a plan step that came back unfinished again, from its row: the same crew member, the same
// brief. While the run goes on it goes straight back out inside it, so a step that comes after it
// waits for it and the lead hears its report (quartermaster.service.ts, retryStep). Once the run is
// over it's a reply asking for the step again, which carries the run on. Shown on the latest try of
// a step only: once it's out again, the new row is the one that says how it stands.

import { useContext, useState } from "react";
import { Button } from "../../parts/parts.tsx";
import { complain } from "../../components/StatusLine.tsx";
import { errorText } from "../../services/api.service.ts";
import { SAME_TWICE, sendOnce } from "../../services/sendonce.service.ts";
import { crewName, leadName } from "../../utils/format.ts";
import { RunOf } from "../context/RunOf.tsx";
import type { QuestNode } from "../reducer.ts";

export function RetryStep({ quest }: { quest: QuestNode }) {
  const run = useContext(RunOf);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false); // (gone once sent: the step's new try, or the reply, says how it goes)
  const n = quest.step;
  if (!run || !n || quest.helper || sent) return null;
  // A later try of the same step is out or back: that row has the say now.
  const later = run.nodes.some((x) => x.kind === "quest" && x.step === n && x.id !== quest.id && (x.started ?? "") >= (quest.started ?? ""));
  if (later) return null;
  const who = crewName(quest.who);
  const live = run.end === null;
  async function retry() {
    setSending(true);
    try {
      if (live) await sendOnce("/api/retry-step", { id: run!.expId, step: n }, SAME_TWICE);
      else await sendOnce("/api/send", { text: `Step ${n} came back unfinished. Send ${who} out on it again, with the same brief.`, replyTo: run!.expId });
      setSent(true);
    } catch (e) {
      complain(errorText(e));
    } finally {
      setSending(false);
    }
  }
  const title = live ? `Send step ${n} again: ${who} goes back out with the same brief, and the ${leadName()} waits for it`
    : `Ask the ${leadName()} to send step ${n} again, with the same brief`;
  return (
    <Button small variant="quiet" icon="refresh" disabled={sending} onClick={retry} title={title} aria-label={`Send step ${n} again`} />
  );
}
