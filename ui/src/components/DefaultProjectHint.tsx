// A suggestion above the message box, on Today and on that project's new conversation page: most of
// your conversations are in one project and you haven't set a default, so offer to make it the one
// new chats start in. "Not now" puts it away for that project, in this browser.

import { useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { Icon } from "./bits.tsx";

const KEY = "camp-default-hint-off";
const putAway = (): string[] => { try { const v = JSON.parse(storeGet(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

export function DefaultProjectHint({ project, onSet }: { project: { id: string; name: string }; onSet: (id: string) => void }) {
  const [off, setOff] = useState(putAway);
  if (off.includes(project.id)) return null;
  const dismiss = () => { const next = [...off, project.id]; storeSet(KEY, JSON.stringify(next)); setOff(next); };
  return (
    <div className="waiting-list default-hint-list" role="group" aria-label="Suggestion">
      <div className="waiting-row default-hint">
        <Icon name="folder" />
        <span className="waiting-what">Most of your conversations are in <b>{project.name}</b>. Start new chats there by default?</span>
        <button type="button" className="btn small primary" onClick={() => onSet(project.id)}>Make it the default</button>
        <button type="button" className="btn small" onClick={dismiss}>Not now</button>
      </div>
    </div>
  );
}
