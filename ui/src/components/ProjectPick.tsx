// Which project a new conversation starts in, beside the message box: a quiet label that opens the
// list of projects (and "No project"). With no default set, a chat from Today starts outside every
// project; the list is also where you make one project the default, or stop having one.

import type { Project } from "../types/camp.ts";
import { Icon } from "./bits.tsx";
import { inWindow, usePopover } from "../hooks/usePopover.ts";

// current: the project this message would start in (undefined: none).
// defaultId: the default project, if you've set one. onDefault: make one the default (undefined: no default).
export function ProjectPick({ projects, current, defaultId, onPick, onDefault }: {
  projects: Project[]; current?: string; defaultId?: string;
  onPick: (id: string | undefined) => void; onDefault: (id: string | undefined) => void;
}) {
  const { open, setOpen, box } = usePopover();
  const choices = projects.filter((p) => p.id !== "general");
  const name = (id?: string) => choices.find((p) => p.id === id)?.name;
  const now = name(current);
  const choose = (id: string | undefined) => { onPick(id); setOpen(false); };
  return (
    <span className="model-pick project-pick" ref={box}>
      <button type="button" className={now ? "work-btn changed" : "work-btn"} aria-haspopup="menu" aria-expanded={open} aria-label={`Project for this conversation: ${now ?? "none"}`}
        title={now ? `This conversation starts in ${now}, with its folders. Click to change.` : "This conversation starts outside any project. Click to start it in one."}
        onClick={() => setOpen((o) => !o)}><Icon name="folder" /><b>{now ?? "No project"}</b></button>
      {open && (
        <div className="popover model-menu project-menu" ref={inWindow} role="menu" aria-label="Project for this conversation">
          <div className="menu-label">Start this conversation in</div>
          <button type="button" role="menuitemradio" aria-checked={!now} className="mention-item" onClick={() => choose(undefined)}>
            <span>No project</span>{!defaultId && <small>default</small>}{!now && <Icon name="check" />}
          </button>
          {choices.map((p) => (
            <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === current} className="mention-item" onClick={() => choose(p.id)}>
              <span>{p.name}</span>{p.id === defaultId && <small>default</small>}{p.id === current && <Icon name="check" />}
            </button>
          ))}
          {/* Make what's picked the default, or, when it already is, stop having one. */}
          {(current ?? "") !== (defaultId ?? "")
            ? <button type="button" role="menuitem" className="mention-item project-default" onClick={() => { onDefault(current); setOpen(false); }}>
                <span>{now ? `Start new chats in ${now} by default` : "Start new chats outside any project by default"}</span>
              </button>
            : now && <button type="button" role="menuitem" className="mention-item project-default" onClick={() => { onDefault(undefined); setOpen(false); }}>
                <span>Stop starting new chats in {now}</span>
              </button>}
        </div>
      )}
    </span>
  );
}
