// A suggestion above the message box, on Today and on that project's new conversation page: most of
// your conversations are in one project and you haven't set a default, so offer to make it the one
// new chats start in. "Not now" puts it away for that project, in this browser.

import { useState } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { Button, WaitingList, WaitingRow } from "../parts/parts.tsx";

const KEY = "camp-default-hint-off";
const putAway = (): string[] => { try { const v = JSON.parse(storeGet(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

export function DefaultProjectHint({ project, onSet }: { project: { id: string; name: string }; onSet: (id: string) => void }) {
  const [off, setOff] = useState(putAway);
  if (off.includes(project.id)) return null;
  const dismiss = () => { const next = [...off, project.id]; storeSet(KEY, JSON.stringify(next)); setOff(next); };
  return (
    <div className="default-hint">
      <WaitingList label="Suggestion">
        <WaitingRow icon="folder" title={<>Most of your conversations are in <b>{project.name}</b>.</>} note="Start new chats there by default?"
          actions={<>
            <Button small variant="primary" onClick={() => onSet(project.id)}>Make it the default</Button>
            <Button small onClick={dismiss}>Not now</Button>
          </>} />
      </WaitingList>
    </div>
  );
}
