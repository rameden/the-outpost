// What an expedition's file tools changed: the list, a diff, and Undo.

import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorText } from "../services/api.service.ts";
import { sendOnce } from "../services/sendonce.service.ts";
import { plural } from "../utils/format.ts";
import type { CheckpointDiff, UndoResult } from "../types/camp.ts";
import { ask } from "../components/Confirm.tsx";
import { complain } from "../components/StatusLine.tsx";
import { DiffTable } from "../components/DiffTable.tsx";
import { Button, ChangedFiles } from "../parts/parts.tsx";
import { rowCounts, sideBySide } from "../utils/diff.ts";

import { w } from "../utils/words.ts";
const STATE = { created: "added", modified: "changed", deleted: "removed" } as const;
const SAYS = { created: "created", modified: "changed", deleted: "deleted" };

// The server sends every file's diff as one text, as git prints it. Each file's part starts at its
// "--- " line (a file too large to keep has only that line and a note); what shell commands changed
// comes under a "# Changed by shell commands in …" line, which is shown over the files it covers.
export type FilePart = { path: string; text: string; note?: string; heading?: string };
export function fileParts(diff: string): FilePart[] {
  const parts: FilePart[] = [];
  let now: FilePart | null = null, heading: string | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("# ")) { heading = line.slice(2); now = null; continue; }
    if (line.startsWith("--- ")) { parts.push(now = { path: line.slice(4), text: "", heading }); heading = undefined; continue; }
    if (!now) { if (line.trim()) parts.push({ path: "", text: "", note: line, heading }), heading = undefined; continue; }
    if (line.startsWith("+++ ")) { if (line.slice(4) !== "/dev/null") now.path = line.slice(4); continue; }
    // Before the first hunk, anything else is said in words: too large to keep, couldn't be compared, a binary file.
    if (!now.text && !line.startsWith("@@")) { if (line.trim()) now.note = now.note ? `${now.note}\n${line}` : line; continue; }
    now.text += line + "\n";
  }
  if (heading) parts.push({ path: "", text: "", heading });
  // (the empty line between one file's part and the next isn't a line of either file)
  for (const p of parts) p.text = p.text.replace(/\n+$/, "\n");
  return parts;
}

export function Changes({ expId }: { expId: string }) {
  const [diff, setDiff] = useState<CheckpointDiff | null>(null);
  const [message, setMessage] = useState<string | null>("Loading…");
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    let gone = false;
    api<CheckpointDiff>(`/api/checkpoint?id=${encodeURIComponent(expId)}`).then(
      (d) => {
        if (gone) return;
        if (!d.files.length) return setMessage(d.undone ? "These changes were undone." : "Nothing is changed any more (the files match how they were before).");
        setDiff(d);
        setMessage(null);
      },
      (e) => { if (!gone) setMessage(errorText(e)); },
    );
    return () => { gone = true; };
  }, [expId]);

  async function undo() {
    if (!diff) return;
    const n = diff.files.length;
    if (!await ask({ title: `Put ${n} ${plural(n, "file")} back the way ${n === 1 ? "it was" : "they were"} before this ${w("expedition")}?`, action: "Put back", danger: true })) return;
    setUndoing(true);
    try {
      const r = await sendOnce<UndoResult>("/api/checkpoint/undo", { id: expId });
      setDiff(null);
      setMessage(`↩ Put back ${r.restored.length} ${plural(r.restored.length, "file")}.${r.skipped.length ? ` Left alone: ${r.skipped.join(", ")}.` : ""}`);
    } catch (e) { setUndoing(false); complain(errorText(e)); }
  }

  const parts = useMemo(() => fileParts(diff?.diff ?? "").map((p) => ({ ...p, rows: sideBySide(p.text) })), [diff]);
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<string>();
  // A file's row in the list brings its diff into view, in the box they scroll in.
  const show = (path: string) => {
    setShown(path);
    const at = parts.findIndex((p) => p.path === path);
    (box.current?.querySelector(`[data-part="${at}"]`) as HTMLElement | null)?.scrollIntoView?.({ block: "nearest" });
  };

  if (message !== null || !diff) return <div className="exp-changes"><div className="meta">{message}</div></div>;
  return (
    <div className="exp-changes">
      <ChangedFiles current={shown} onOpen={show} files={diff.files.map((f) => {
        const part = parts.find((p) => p.path === f.path);
        const n = part?.rows.length ? rowCounts(part.rows) : undefined;
        return { path: f.path, state: STATE[f.change], label: `${f.path}, ${SAYS[f.change]}`, title: `${SAYS[f.change]}: ${f.path}`, disabled: !part, add: n?.add, del: n?.del };
      })} />
      <div className="exp-diffs" ref={box}>
        {parts.map((p, i) => (
          <div key={i} data-part={i}>
            {p.heading && <div className="meta">{p.heading}</div>}
            {(p.path || p.note) && (
              <DiffTable path={p.path} rows={p.rows} layout="unified" label={`What changed in ${p.path}`}>
                {p.rows.length ? undefined : p.note ?? "Nothing to show."}
              </DiffTable>
            )}
          </div>
        ))}
      </div>
      <div className="card-actions" style={{ marginTop: 10 }}>
        <Button small variant="danger" disabled={undoing} onClick={undo}>Undo these changes</Button>
        <span className="meta">{`Covers the file tools, and commands run in a linked git repository. A file changed since this ${w("expedition")} ended is left alone.`}</span>
      </div>
    </div>
  );
}
