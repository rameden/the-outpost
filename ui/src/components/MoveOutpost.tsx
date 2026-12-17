// "Move to another outpost…" in a conversation's menu (History): pick one of the other outposts on
// this machine, see what moving does, and confirm. The outposts and whether this conversation can
// go come from this outpost's own server (src/services/outposts/handover.service.ts); the page sends back only the id it was
// given. When it can't go (work in flight, a worktree, an open pull request, a confidential
// project), the dialog says why instead of offering the move.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, errorText } from "../services/api.service.ts";
import type { History as HistoryData } from "../types/camp.ts";
import { Confirm } from "./Confirm.tsx";
import { Toggle } from "../parts/parts.tsx";

type Choice = { id: string; name: string; running: boolean };
type Choices = { outposts: Choice[]; refusal?: string };

export function MoveOutpost({ id, title, onMoved, onClose }: {
  id: string; title: string;
  onMoved: (history: HistoryData, to: string) => void;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<Choices>(`/api/conversation/outposts?id=${encodeURIComponent(id)}`)
      .then((c) => { if (live) { setChoices(c); setTo(c.outposts.length === 1 ? c.outposts[0].id : null); } })
      .catch((e) => { if (live) setFailed(errorText(e)); });
    return () => { live = false; };
  }, [id]);

  const picked = choices?.outposts.find((o) => o.id === to);
  const go = async () => {
    if (!picked || busy) return;
    setBusy(true);
    try {
      const r = await api<{ history: HistoryData; to: string }>("/api/conversation/move-outpost", { id, to: picked.id });
      onMoved(r.history, r.to);
    } catch (e) { setFailed(errorText(e)); setBusy(false); }
  };

  const none = choices && !choices.outposts.length;
  const why = failed ?? choices?.refusal ?? (none ? "There's no other outpost on this machine yet. Make one from the star chart first." : null);
  return createPortal(
    <div className="confirm-host">
      <Confirm title={`Move "${title}" to another outpost?`} action={busy ? "Moving…" : "Move"} busy={busy} ready={!!picked && !why} onConfirm={go} onCancel={onClose}>
        {!choices && !failed && <p className="meta">Looking for the other outposts…</p>}
        {why && <p role="alert">{why}</p>}
        {choices && !why && (
          <>
            <fieldset className="move-outposts">
              <legend>Move it to</legend>
              {choices.outposts.map((o) => (
                <Toggle key={o.id} kind="radio" name="move-outpost" checked={to === o.id} onChange={() => setTo(o.id)}
                  label={<>{o.name} <span className="pc-meta">{o.running ? "running" : "not running"}</span></>} />
              ))}
            </fieldset>
            {picked && (
              <>
                <p>The whole conversation, with its attachments, goes to {picked.name}, into its General project, and leaves this outpost.</p>
                <p>{picked.running ? `${picked.name} is running, so it will be there within a minute.` : `${picked.name} isn't running, so it will be there when you next start it.`}</p>
                <p className="meta">Its usage and cost stay recorded in this outpost, where they were spent. The folders it used here don't go with it.</p>
              </>
            )}
          </>
        )}
      </Confirm>
    </div>,
    document.body,
  );
}
