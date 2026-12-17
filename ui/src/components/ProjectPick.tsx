// Which project a new conversation starts in, beside the message box: a quiet label that opens the
// list of projects (and "No project"). With no default set, a chat from Today starts outside every
// project; the list is also where you make one project the default, or stop having one.

import { useRef, useState } from "react";
import type { Project } from "../types/camp.ts";
import { Button, Menu, MenuItem, MenuLabel, MenuSeparator, Popover } from "../parts/parts.tsx";
import { cx } from "../utils/format.ts";

// current: the project this message would start in (undefined: none).
// defaultId: the default project, if you've set one. onDefault: make one the default (undefined: no default).
export function ProjectPick({ projects, current, defaultId, onPick, onDefault }: {
  projects: Project[]; current?: string; defaultId?: string;
  onPick: (id: string | undefined) => void; onDefault: (id: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const choices = projects.filter((p) => p.id !== "general");
  const name = (id?: string) => choices.find((p) => p.id === id)?.name;
  const now = name(current);
  return (
    <>
      <Button ref={button} variant="quiet" small icon="folder" className={cx("composer-label", now && "changed")} aria-haspopup="menu" aria-expanded={open} aria-label={`Project for this conversation: ${now ?? "none"}`}
        title={now ? `This conversation starts in ${now}, with its folders. Click to change.` : "This conversation starts outside any project. Click to start it in one."}
        onClick={() => setOpen((o) => !o)}><b>{now ?? "No project"}</b></Button>
      <Popover open={open} anchor={button} placement="top-start" onClose={() => setOpen(false)}>
        <Menu label="Project for this conversation">
          <MenuLabel>Start this conversation in</MenuLabel>
          <MenuItem checked={!now} meta={!defaultId ? "default" : undefined} onClick={() => onPick(undefined)}>No project</MenuItem>
          {choices.map((p) => (
            <MenuItem key={p.id} checked={p.id === current} meta={p.id === defaultId ? "default" : undefined} onClick={() => onPick(p.id)}>{p.name}</MenuItem>
          ))}
          {/* Make what's picked the default, or, when it already is, stop having one. */}
          {((current ?? "") !== (defaultId ?? "") || now) && <MenuSeparator />}
          {(current ?? "") !== (defaultId ?? "")
            ? <MenuItem onClick={() => onDefault(current)}>{now ? `Start new chats in ${now} by default` : "Start new chats outside any project by default"}</MenuItem>
            : now && <MenuItem onClick={() => onDefault(undefined)}>Stop starting new chats in {now}</MenuItem>}
        </Menu>
      </Popover>
    </>
  );
}
