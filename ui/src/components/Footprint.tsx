// What deleting a conversation takes with it, listed in its confirmation (cleanup.service.ts).

import type { Footprint } from "../types/camp.ts";
import { plural } from "../utils/format.ts";

const size = (bytes: number) => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
const SHOWN = 6;

export const footprintEmpty = (f: Footprint) => !f.worktrees.length && !f.files.length && !f.uploads.length && !f.records;

export function FootprintList({ f }: { f: Footprint }) {
  const unsure = f.unsure && <p className="meta">{f.unsure}</p>; // uploads it may have been sent, which stay
  // Files it made that have changed since its runs left them: someone's work now, so they stay.
  const changed = f.changed > 0 && <p className="meta">{f.changed} {plural(f.changed, "file")} it made {plural(f.changed, "has", "have")} changed since and {plural(f.changed, "stays", "stay")}.</p>;
  if (footprintEmpty(f)) return changed || unsure ? <>{changed}{unsure}</> : <p className="meta">It left nothing else behind.</p>;
  const upFiles = f.uploads.reduce((n, u) => n + u.files, 0);
  const upBytes = f.uploads.reduce((n, u) => n + u.bytes, 0);
  return (
    <div className="footprint">
      <p>These go with it:</p>
      <ul>
        {f.worktrees.map((w) => <li key={w.path}>Worktree <code>{w.path}</code> <span className="meta">(branch <code>{w.branch}</code> stays)</span></li>)}
        {f.files.slice(0, SHOWN).map((x) => <li key={x.abs}>File <code>{x.path}</code></li>)}
        {f.files.length > SHOWN && <li className="meta">and {f.files.length - SHOWN} more {plural(f.files.length - SHOWN, "file")}</li>}
        {upFiles > 0 && <li>{upFiles} uploaded {plural(upFiles, "file")} ({size(upBytes)}) nothing else uses</li>}
        {f.records > 0 && <li>{f.records} {plural(f.records, "record")} of its runs (transcripts and Undo copies)</li>}
      </ul>
      <p className="meta">Deleted for good. A worktree with uncommitted changes is left as it is, and files git tracks stay.</p>
      {changed}
      {unsure}
    </div>
  );
}
