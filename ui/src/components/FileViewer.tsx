// One file, in a wide flyout from the right edge of the page: a Markdown file laid out to read
// (headings, lists, tables, checklists), with its source a tab away; an HTML file as the page it
// makes, or an SVG as its picture, likewise (PagePreview.tsx); any other text with line numbers
// and its code coloured by language; or the image, the video to play, or the PDF. "Changes" shows what's different since
// the last commit, old beside new.
//
// A text file in a linked folder is edited where it's shown (FileEditor.tsx), in a browser on the
// camp's own machine: Save, or ⌘S, writes it. A file that changed on disk since it was read isn't written over unless you say so, and
// anything that would drop changes you haven't saved asks first: closing it, and whatever else takes
// it off the page (stores/unsaved.store.ts).
//
// It opens from the Files tree, and from a file path in one of the crew's answers (where a line
// number, if the answer gave one, is scrolled to and marked): a file in a linked folder, or one
// the camp keeps itself, such as a crew member's output or a wiki page.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError, errorText, treeImageUrl, treePdfUrl, treeQuery, treeVideoUrl } from "../services/api.service.ts";
import { languageOf, useHighlighter } from "../utils/code.ts";
import { sideBySide } from "../utils/diff.ts";
import { DiffTable } from "./DiffTable.tsx";
import type { FilePreview } from "../types/camp.ts";
import { Banner, Button, Dot, Facts, ImageViewer, Sheet, Tabs } from "../parts/parts.tsx";
import { Markdown } from "./Markdown.tsx";
import { CAMP_FILES, refOf, sizeText, type FileRoot } from "./Files.tsx";
import { unsaved } from "../stores/unsaved.store.ts";
import { Dialog, Layer } from "./Dialog.tsx";
import { FileEditor } from "./FileEditor.tsx";
import { drawn, PagePreview, PdfPreview } from "./PagePreview.tsx";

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

// changes: open at what's different since the last commit (from the list of changed files).
// onSaved: the file was written, so whatever lists it (the tree's change marks) can read again.
// inPanel: it was opened from the Files panel, and goes when that does.
// unread: why the folder it's in couldn't be read, while that's so. Nothing is written there until it can be
// (onReadAgain reads it).
// away: this browser isn't on the camp's own machine, where files are read and not edited.
export function FileViewer({ root, rel, line, changes: atChanges = false, away = false, inPanel = false, unread, onReadAgain, onClose, onMention, onSaved }: {
  root: FileRoot; rel: string; line?: number; changes?: boolean; away?: boolean; inPanel?: boolean; unread?: string; onReadAgain?: () => void;
  onClose: () => void; onMention: (path: string) => void; onSaved?: () => void;
}) {
  const [file, setFile] = useState<FilePreview | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  // A Markdown file opens laid out to read, and an HTML or SVG file drawn, unless you were sent to
  // a particular line of it.
  const markdown = isMarkdown(rel);
  const picture = drawn(rel);
  const tracked = root.link !== CAMP_FILES; // the camp's own files aren't in a repository you'd compare against
  const [mode, setMode] = useState<Mode>(atChanges && tracked ? "changes" : (markdown || picture) && !line ? "read" : "file");
  // Only text has changes to lay out: an image, or a file that isn't text, is shown as itself.
  const changes = mode === "changes" && (!file || "text" in file);
  const [diff, setDiff] = useState<{ diff: string; untracked: boolean } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const ref = refOf(root, rel, false);
  const where = treeQuery(root.link, root.path, rel);

  // The file is read once for each place it's opened at, and again when that failed and you ask.
  const [readings, setReadings] = useState(0);
  useEffect(() => {
    let gone = false;
    setError("");
    api<FilePreview>(`/api/tree/file?${where}`).then((f) => { if (!gone) setFile(f); }, (e) => { if (!gone) setError(errorText(e)); });
    return () => { gone = true; };
  }, [where, readings]);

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
  // Something that would drop unsaved changes (closing, a mention, going somewhere else) waits here for your
  // answer. A later one takes its place, and the one before it is told to stay.
  const [asking, setAsking] = useState(false);
  const held = useRef<((go: boolean) => void) | null>(null);
  const hold = useCallback((answer: (go: boolean) => void) => { const before = held.current; held.current = answer; setAsking(true); before?.(false); }, []);
  const answer = useCallback((go: boolean) => { const then = held.current; held.current = null; setAsking(false); then?.(go); }, []);
  // A picture's size, for the viewer's foot as the card has it ("1280 × 720"), read once the picture loads.
  const imageSrc = file && "image" in file ? treeImageUrl(root.link, root.path, rel) : null;
  const [imageSize, setImageSize] = useState("");
  useEffect(() => {
    setImageSize("");
    if (!imageSrc) return;
    const img = new Image();
    img.onload = () => setImageSize(`${img.naturalWidth} \u00d7 ${img.naturalHeight}`);
    img.src = imageSrc;
    return () => { img.onload = null; };
  }, [imageSrc]);

  const lines = useMemo(() => (current !== null ? current.replace(/\n$/, "").split("\n") : null), [current]);
  // The code, coloured by its language (told from the file's name), where it's one we know.
  const language = lines ? languageOf(rel) : null;
  const highlighter = useHighlighter(!!language);
  // The line an answer pointed at stays marked until you change the file under it.
  const marked = line && lines && !dirty && line >= 1 && line <= lines.length ? line : 0;

  const page = useMemo(() => (markdown && current !== null ? frontMatter(current) : null), [current, markdown]);
  // What changed is read the first time it's asked for (a tab, or being opened at it).
  // Not being able to read it is its own trouble: the file, and what you've typed, are still there.
  const [diffError, setDiffError] = useState("");
  const wantDiff = changes && !!file && !diff && !diffError;
  useEffect(() => {
    if (!wantDiff) return;
    let gone = false;
    api<{ diff: string; untracked: boolean }>(`/api/tree/diff?${where}`).then((d) => { if (!gone) setDiff(d); }, (e) => { if (!gone) setDiffError(errorText(e)); });
    return () => { gone = true; };
  }, [wantDiff, where]);
  const show = (m: Mode) => { setMode(m); setDiffError(""); };
  const rows = useMemo(() => (diff?.diff ? sideBySide(diff.diff) : []), [diff]);

  // Write what's typed. over: even though the file is no longer what was read.
  async function save(over = false): Promise<boolean> {
    if (!file || !("text" in file) || draft === null || saving || unread) return false;
    setSaving(true);
    setTrouble(null);
    try {
      const saved = await api<FilePreview>(`/api/tree/file?${where}`, { text: file.text.includes("\r\n") ? draft.replace(/\n/g, "\r\n") : draft, was: file.version, over });
      setFile(saved);
      setDraft((d) => (d === draft ? null : d)); // anything typed while it was being written is still unsaved
      setDiff(null);
      setDiffError("");
      onSaved?.();
      return true;
    } catch (e) {
      const now = e instanceof ApiError && e.status === 409 ? (e.data as { now?: FilePreview } | undefined)?.now : undefined;
      setTrouble({ error: errorText(e), now });
      return false;
    } finally { setSaving(false); }
  }
  function revert() { setDraft(null); setTrouble(null); }
  function takeTheirs(now: FilePreview) { setFile(now); setDiff(null); setDiffError(""); revert(); }
  // Closing or mentioning takes the viewer away: with changes unsaved, that waits to be told.
  const ask = (then: () => void) => { if (dirty) hold((go) => { if (go) then(); }); else then(); };
  // So does everything else on the page that would: it asks through the store, while there's something to lose.
  const saved = useRef<() => void>(() => {});
  useEffect(() => {
    if (!dirty) return;
    const off = unsaved({ inPanel, ask: hold });
    saved.current = off;
    return off;
  }, [dirty, inPanel, hold]);
  // Everything is saved (nothing was typed while it was being written): what was waiting goes ahead.
  useEffect(() => { if (asking && !dirty && !saving) answer(true); }, [asking, dirty, saving, answer]);
  const discard = () => { saved.current(); revert(); answer(true); };
  // ⌘S (Ctrl+S) saves, from anywhere in the viewer.
  const saveKeys = useRef<(ev: KeyboardEvent) => void>(() => {});
  saveKeys.current = (ev) => {
    if (!(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.key.toLowerCase() !== "s") return;
    if (!body.current?.closest('[role="dialog"]')?.contains(ev.target as Node)) return;
    ev.preventDefault();
    if (dirty) void save();
  };
  useEffect(() => {
    const keys = (ev: KeyboardEvent) => saveKeys.current(ev);
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, []);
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

  const close = () => ask(onClose);
  const tabs = lines ? [
    ...(markdown ? [{ id: "read", label: <span title="The page, laid out to read">Read</span> }] : []),
    ...(picture ? [{ id: "read", label: <span title="What it draws">Preview</span> }] : []),
    { id: "file", label: <span title={markdown || picture ? "The file as it's written, with line numbers" : undefined}>{markdown || picture ? "Source" : "File"}</span> },
    ...(tracked ? [{ id: "changes", label: <span title="What's different since the last commit">Changes</span> }] : []),
  ] : null;
  const shownAs = changes ? "changes" : mode === "changes" ? "" : mode;

  return (
    <Layer className="file-layer">
      <Sheet modal width={1120} no="File" onClose={close} closeLabel="Close the file" closeTitle="Close (Esc)"
        title={<span title={file?.abs}>{ref}</span>}
        meta={file ? [language && highlighter ? language.name : null, sizeText(file.size), lines ? `${lines.length} ${lines.length === 1 ? "line" : "lines"}` : null].filter((m): m is string => !!m) : undefined}
        actions={dirty ? <span className="file-dirty" role="img" aria-label="Unsaved changes" title="Unsaved changes"><Dot color="var(--accent)" /></span> : undefined}
        tabs={tabs ? <Tabs label="What to show" tabs={tabs} value={shownAs} onChange={(id) => show(id as Mode)} /> : undefined}
        foot={(
          <>
            {dirty ? <span className="file-unsaved">Unsaved changes</span>
              : away && tracked && base !== null && <span className="file-unsaved">Files are edited on the {w("camp")}'s own machine.</span>}
            <Button onClick={copy} disabled={!file}>{copied ? "Copied" : "Copy path"}</Button>
            <Button variant={dirty ? "outline" : "primary"} onClick={() => ask(() => onMention(ref))}>Mention in message</Button>
            {dirty && <Button onClick={revert}>Revert</Button>}
            {dirty && <Button variant="primary" disabled={saving || !!unread} title={unread ? "The folder can't be read, so nothing is saved there" : "Save (⌘S)"} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</Button>}
          </>
        )}>
        {unread && tracked && !away && (
          <Banner tone="bad" title={`This file's folder couldn't be read, so saving is off until it can be: ${unread}`}
            actions={onReadAgain && <Button small onClick={onReadAgain}>Try again</Button>} />
        )}
        {trouble && (
          <Banner tone="bad" title={trouble.now ? "This file changed on disk since you opened it, so your changes weren't saved." : trouble.error}
            actions={trouble.now && (
              <>
                <Button small onClick={() => takeTheirs(trouble.now!)}>Load it as it is now</Button>
                <Button small disabled={saving || !!unread} onClick={() => void save(true)}>Save mine over it</Button>
              </>
            )} />
        )}
        <div className="file-shown" ref={body}>
          {error ? <Banner tone="bad" title={`Couldn't read this file: ${error}`} actions={<Button small onClick={() => setReadings((n) => n + 1)}>Try again</Button>} />
            : !file ? <p className="ft-note">Loading…</p>
            : changes && diffError ? <Banner tone="bad" title={`Couldn't read what's changed: ${diffError}`} actions={<Button small onClick={() => setDiffError("")}>Try again</Button>} />
            : changes ? (
              <DiffTable path={ref} rows={rows} layout="split" label={diff?.untracked ? "A new file: every line is added" : "Changes since the last commit, old beside new"}>
                {!diff ? "Loading…"
                  : !rows.length ? (diff.untracked ? "This file is new and too large to lay out here." : "Nothing has changed in this file since the last commit.")
                  : undefined}
              </DiffTable>
            )
            : mode === "read" && page ? (
              <article className="file-page">
                {page.meta.length > 0 && <Facts items={page.meta} />}
                {page.body.trim() ? <Markdown text={page.body} /> : <p className="ft-note">This page is empty.</p>}
              </article>
            )
            : mode === "read" && picture && current !== null ? <PagePreview rel={rel} text={current} where={where} />
            : current !== null ? <FileEditor rel={rel} text={current} onChange={editable ? setDraft : undefined} highlighter={highlighter} marked={marked} />
            : "image" in file || "video" in file ? (
              // A picture or a film in the catalog's viewer: zoom and fit for a picture, its name at the foot.
              <ImageViewer label={rel} index={0} items={["image" in file
                ? { src: treeImageUrl(root.link, root.path, rel), alt: rel, caption: rel.split("/").pop(), meta: imageSize || undefined }
                : { src: treeVideoUrl(root.link, root.path, rel), alt: rel, kind: "video", caption: rel.split("/").pop() }]} />
            )
            : "pdf" in file ? <PdfPreview rel={rel} src={treePdfUrl(root.link, root.path, rel)} />
            : <p className="ft-note">{"tooLarge" in file ? `This file is ${sizeText(file.size)}, too large to show here.` : "This isn't a text file, so there's nothing to show."} The {w("crew")} can still read it.</p>}
        </div>
      </Sheet>
      {/* On the page itself: the panel this may be in can sit under whatever asked. */}
      {asking && createPortal(
        <Dialog title="Unsaved changes" onClose={() => answer(false)} foot={(
          <>
            <Button onClick={() => answer(false)}>Keep editing</Button>
            <Button disabled={saving} onClick={discard}>Discard them</Button>
            <Button variant="primary" disabled={saving || !!unread} onClick={async () => { if (!(await save())) answer(false); }}>{saving ? "Saving…" : "Save"}</Button>
          </>
        )}>
          <p>This file has changes you haven't saved.</p>
          <p className="file-asked">{ref}</p>
          {unread && <p>Its folder couldn't be read, so saving is off until it can be.</p>}
        </Dialog>, document.body)}
    </Layer>
  );
}
