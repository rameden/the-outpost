// One file, in a wide flyout from the right edge of the page: a Markdown file laid out to read
// (headings, lists, tables, checklists), with its source a tab away; any other text with line
// numbers and its code coloured by language; or the image, or the video to play. "Changes" shows what's different since
// the last commit, old beside new.
//
// A text file in a linked folder is edited where it's shown (FileEditor.tsx), in a browser on the
// camp's own machine: Save, or ⌘S, writes it. A file that changed on disk since it was read isn't written over unless you say so, and
// closing with changes unsaved asks first.
//
// It opens from the Files tree, and from a file path in one of the crew's answers (where a line
// number, if the answer gave one, is scrolled to and marked): a file in a linked folder, or one
// the camp keeps itself, such as a crew member's output or a wiki page.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, ApiError, errorText, treeImageUrl, treeQuery, treeVideoUrl } from "../services/api.service.ts";
import { languageOf, useHighlighter } from "../utils/code.ts";
import { sideBySide } from "../utils/diff.ts";
import { DiffTable } from "./DiffTable.tsx";
import { cx } from "../utils/format.ts";
import type { FilePreview } from "../types/camp.ts";
import { Markdown } from "./Markdown.tsx";
import { Icon } from "./bits.tsx";
import { CAMP_FILES, isImage, kindOf, refOf, sizeText, type FileRoot } from "./Files.tsx";
import { Dialog } from "./Dialog.tsx";
import { FileEditor } from "./FileEditor.tsx";

import { w } from "../utils/words.ts";
export const isMarkdown = (name: string) => /\.(md|markdown|mdx)$/i.test(name);
// A Markdown file's opening block of "key: value" lines between --- rules (a wiki page's summary
// and the like): shown as a small table above the page, not as a stray rule and a run-on line.
export function frontMatter(text: string): { meta: [string, string][]; body: string } {
  const m = text.match(/^---\n([\s\S]*?)\n---\n*/);
  if (!m) return { meta: [], body: text };
  const meta = m[1].split("\n").flatMap((l): [string, string][] => { const kv = l.match(/^([A-Za-z][\w -]*):\s*(.*)$/); return kv && kv[2] ? [[kv[1], kv[2].replace(/^(["'])(.*)\1$/, "$2")]] : []; });
  return { meta, body: text.slice(m[0].length) };
}
type Mode = "read" | "file" | "changes";

const LINE = 19.5; // one line of code, in pixels: 13px at 1.5 (see .file-text)

// changes: open at what's different since the last commit (from the list of changed files).
// onSaved: the file was written, so whatever lists it (the tree's change marks) can read again.
// away: this browser isn't on the camp's own machine, where files are read and not edited.
export function FileViewer({ root, rel, line, changes: atChanges = false, away = false, onClose, onMention, onSaved }: {
  root: FileRoot; rel: string; line?: number; changes?: boolean; away?: boolean; onClose: () => void; onMention: (path: string) => void; onSaved?: () => void;
}) {
  const [file, setFile] = useState<FilePreview | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  // A Markdown file opens laid out to read, unless you were sent to a particular line of it.
  const markdown = isMarkdown(rel);
  const tracked = root.link !== CAMP_FILES; // the camp's own files aren't in a repository you'd compare against
  const [mode, setMode] = useState<Mode>(atChanges && tracked ? "changes" : markdown && !line ? "read" : "file");
  // Only text has changes to lay out: an image, or a file that isn't text, is shown as itself.
  const changes = mode === "changes" && (!file || "text" in file);
  const [diff, setDiff] = useState<{ diff: string; untracked: boolean } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const ref = refOf(root, rel, false);
  const where = treeQuery(root.link, root.path, rel);

  // The file is read once for each place it's opened at.
  useEffect(() => {
    let gone = false;
    api<FilePreview>(`/api/tree/file?${where}`).then((f) => { if (!gone) setFile(f); }, (e) => { if (!gone) setError(errorText(e)); });
    return () => { gone = true; };
  }, [where]);

  // The text as the page works with it: one kind of line ending (the file's own is put back on save).
  const base = file && "text" in file ? file.text.replace(/\r\n/g, "\n") : null;
  // What you've typed, once you have: a text file in a linked folder is edited where it's shown.
  const [draft, setDraft] = useState<string | null>(null);
  const editable = tracked && !away && base !== null;
  const current = draft ?? base;
  const dirty = draft !== null && draft !== base;
  const [saving, setSaving] = useState(false);
  // A save that didn't happen. now: the file as it is on disk, when that's why.
  const [trouble, setTrouble] = useState<{ error: string; now?: FilePreview } | null>(null);
  // What was asked for (closing, a mention) while changes were unsaved, held until you say.
  const [held, setHeld] = useState<{ then: () => void } | null>(null);

  const lines = useMemo(() => (current !== null ? current.replace(/\n$/, "").split("\n") : null), [current]);
  // The code, coloured by its language (told from the file's name), where it's one we know.
  const language = lines ? languageOf(rel) : null;
  const highlighter = useHighlighter(!!language);
  const coloured = useMemo(() => (lines && highlighter && !editable ? highlighter.colourCode(lines.join("\n"), rel) : null), [lines, rel, highlighter, editable]);
  const kind = `fk-${kindOf(rel.split("/").pop() ?? rel, false)}`;
  // The line an answer pointed at stays marked until you change the file under it.
  const marked = line && lines && !dirty && line >= 1 && line <= lines.length ? line : 0;

  // Opened at a line: bring it a little below the top.
  useEffect(() => {
    if (marked && !changes && body.current) body.current.scrollTop = Math.max(0, (marked - 4) * LINE);
  }, [marked, changes, file]);

  const page = useMemo(() => (markdown && current !== null ? frontMatter(current) : null), [current, markdown]);
  // What changed is read the first time it's asked for (a tab, or being opened at it).
  const wantDiff = changes && !!file && !diff;
  useEffect(() => {
    if (!wantDiff) return;
    let gone = false;
    api<{ diff: string; untracked: boolean }>(`/api/tree/diff?${where}`).then((d) => { if (!gone) setDiff(d); }, (e) => { if (!gone) setError(errorText(e)); });
    return () => { gone = true; };
  }, [wantDiff, where]);
  const show = setMode;
  const rows = useMemo(() => (diff?.diff ? sideBySide(diff.diff) : []), [diff]);

  // Write what's typed. over: even though the file is no longer what was read.
  async function save(over = false): Promise<boolean> {
    if (!file || !("text" in file) || draft === null || saving) return false;
    setSaving(true);
    setTrouble(null);
    try {
      const saved = await api<FilePreview>(`/api/tree/file?${where}`, { text: file.text.includes("\r\n") ? draft.replace(/\n/g, "\r\n") : draft, was: file.version, over });
      setFile(saved);
      setDraft((d) => (d === draft ? null : d)); // anything typed while it was being written is still unsaved
      setDiff(null);
      onSaved?.();
      return true;
    } catch (e) {
      const now = e instanceof ApiError && e.status === 409 ? (e.data as { now?: FilePreview } | undefined)?.now : undefined;
      setTrouble({ error: errorText(e), now });
      return false;
    } finally { setSaving(false); }
  }
  function revert() { setDraft(null); setTrouble(null); }
  function takeTheirs(now: FilePreview) { setFile(now); setDiff(null); revert(); }
  // Closing or mentioning takes the viewer away: with changes unsaved, that waits to be told.
  const ask = (then: () => void) => { if (dirty) setHeld({ then }); else then(); };
  function onKeys(ev: KeyboardEvent<HTMLElement>) {
    if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && ev.key.toLowerCase() === "s") { ev.preventDefault(); if (dirty) void save(); }
  }
  // Leaving the page altogether with changes unsaved: the browser asks.
  useEffect(() => {
    if (!dirty) return;
    const warn = (ev: BeforeUnloadEvent) => { ev.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function copy() {
    try { await navigator.clipboard.writeText(file?.abs ?? ref); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* no clipboard here */ }
  }

  return (
    <Dialog className="drawer file-view" backdropClass="file-fly-backdrop" label={ref} onClose={() => ask(onClose)} onKeyDown={onKeys}>
        <header className={cx("file-head", kind)}>
          <Icon name={isImage(rel) ? "image" : "file"} />
          <b title={file?.abs}>{ref}</b>
          {dirty && <span className="file-dirty" role="img" aria-label="Unsaved changes" title="Unsaved changes" />}
          {file && <small>{language && highlighter ? `${language.name} · ` : ""}{sizeText(file.size)}{lines ? ` · ${lines.length} ${lines.length === 1 ? "line" : "lines"}` : ""}</small>}
          {lines && (
            <div className="file-tabs" role="tablist" aria-label="What to show">
              {markdown && <button type="button" role="tab" aria-selected={mode === "read"} title="The page, laid out to read" onClick={() => show("read")}>Read</button>}
              <button type="button" role="tab" aria-selected={mode === "file"} title={markdown ? "The file as it's written, with line numbers" : undefined} onClick={() => show("file")}>{markdown ? "Source" : "File"}</button>
              {tracked && <button type="button" role="tab" aria-selected={changes} title="What's different since the last commit" onClick={() => show("changes")}>Changes</button>}
            </div>
          )}
          <button type="button" className="hist-icon" aria-label="Close the file" title="Close (Esc)" onClick={() => ask(onClose)}>×</button>
        </header>
        {trouble && (
          <div className="file-trouble" role="alert">
            <span>{trouble.now ? "This file changed on disk since you opened it, so your changes weren't saved." : trouble.error}</span>
            {trouble.now && <button type="button" className="btn" onClick={() => takeTheirs(trouble.now!)}>Load it as it is now</button>}
            {trouble.now && <button type="button" className="btn" onClick={() => void save(true)}>Save mine over it</button>}
          </div>
        )}
        <div className="file-body" ref={body}>
          {error ? <div className="form-error" role="alert">{error}</div>
            : !file ? <div className="ft-note">Loading…</div>
            : changes ? (
              !diff ? <div className="ft-note">Loading…</div>
                : !rows.length ? <div className="ft-note">{diff.untracked ? "This file is new and too large to lay out here." : "Nothing has changed in this file since the last commit."}</div>
                : (
                  <DiffTable rows={rows} layout="split" className="" label={diff.untracked ? "A new file: every line is added" : "Changes since the last commit, old beside new"} />
                )
            )
            : mode === "read" && page ? (
              <article className="file-page">
                {page.meta.length > 0 && <dl className="file-meta">{page.meta.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
                {page.body.trim() ? <Markdown text={page.body} /> : <div className="ft-note">This page is empty.</div>}
              </article>
            )
            : editable && current !== null ? <FileEditor rel={rel} text={current} onChange={setDraft} highlighter={highlighter} marked={marked} lineHeight={LINE} />
            : lines ? (
              <div className="file-text">
                {marked > 0 && <div className="file-mark" style={{ top: 10 + (marked - 1) * LINE }} aria-hidden="true" />}
                <pre className="file-nums" aria-hidden="true">{lines.map((_, i) => i + 1).join("\n")}</pre>
                {coloured !== null
                  ? <pre className="file-code hljs" dangerouslySetInnerHTML={{ __html: coloured }} />
                  : <pre className="file-code">{lines.join("\n")}</pre>}
              </div>
            )
            : "image" in file ? <img className="file-image" alt={rel} src={treeImageUrl(root.link, root.path, rel)} />
            : "video" in file ? <video className="file-video" controls preload="metadata" aria-label={rel} src={treeVideoUrl(root.link, root.path, rel)} />
            : <div className="ft-note">{"tooLarge" in file ? `This file is ${sizeText(file.size)}, too large to show here.` : "This isn't a text file, so there's nothing to show."} The {w("crew")} can still read it.</div>}
        </div>
        <div className="dialog-actions">
          {held ? (
            <>
              <span className="file-unsaved">This file has changes you haven't saved.</span>
              <button type="button" className="btn" onClick={() => setHeld(null)}>Keep editing</button>
              <button type="button" className="btn" onClick={() => { setHeld(null); revert(); held.then(); }}>Discard them</button>
              <button type="button" className="btn primary" disabled={saving} onClick={async () => { if (await save()) held.then(); setHeld(null); }}>{saving ? "Saving…" : "Save"}</button>
            </>
          ) : (
            <>
              {dirty ? <span className="file-unsaved">Unsaved changes</span>
                : away && tracked && base !== null && <span className="file-unsaved">Files are edited on the {w("camp")}'s own machine.</span>}
              <button type="button" className="btn" onClick={copy} disabled={!file}>{copied ? "Copied" : "Copy path"}</button>
              <button type="button" className={cx("btn", !dirty && "primary")} onClick={() => ask(() => onMention(ref))}>Mention in message</button>
              {dirty && <button type="button" className="btn" onClick={revert}>Revert</button>}
              {dirty && <button type="button" className="btn primary" disabled={saving} title="Save (⌘S)" onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>}
            </>
          )}
        </div>
    </Dialog>
  );
}
