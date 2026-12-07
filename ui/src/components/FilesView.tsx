// Every change in one window: the changed files on the left, by folder, and what changed in the
// one you pick on the right, old beside new (or in one column: the choice is remembered).
//
// It opens from the button on the Changes rail (Changes.tsx). The box narrows the list to the
// paths holding what you type, and the kind buttons to what happened to them. j and k step
// through the files, / goes to the box, Esc closes it. Each file has a box to tick: Commit puts
// the ticked files in a commit on the worktree's branch (feed/CommitDialog.tsx, the same dialog
// as the run's Commit button). Committing works in a run's worktree, not in your own checkout.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, errorText, treeQuery } from "../services/api.service.ts";
import { diffLayout } from "../stores/prefs.store.ts";
import { useHighlighter } from "../utils/code.ts";
import { diffCounts, sideBySide, unified } from "../utils/diff.ts";
import { changeKey, changeTree, kindOf, matches, rootKeyOf, splitPath, treeOrder, type Kind } from "../utils/changetree.ts";
import { cx } from "../utils/format.ts";
import { CommitDialog } from "../feed/CommitDialog.tsx";
import { Icon } from "./bits.tsx";
import { Dialog } from "./Dialog.tsx";
import { Mark, type Change } from "./Changes.tsx";
import { refOf } from "./Files.tsx";

type Diff = { diff: string; untracked: boolean } | { error: string };
type Highlight = { colourCode: (text: string, fileName: string) => string | null } | null;

const AT_ONCE = 4;         // diffs read at a time (the picked file's first, then the rest for their counts)
const MAX_READ = 300;      // files whose diffs are read for their counts; past that, only the one you pick
const MAX_COLOUR = 4000;   // lines coloured in one diff; a longer one shows plain
const KINDS: { kind: Kind; what: string }[] = [{ kind: "all", what: "All" }, { kind: "M", what: "Modified" }, { kind: "A", what: "New" }, { kind: "D", what: "Deleted" }];

// A deleted file and a whole new folder have no diff to read.
const readable = (c: Change) => c.mark !== "D" && !c.path.endsWith("/");
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Counts({ add, del }: { add: number; del: number }) {
  if (!add && !del) return null;
  return (
    <span className="fv-counts" aria-label={`${add} added, ${del} removed`}>
      {add > 0 && <span className="fv-add">+{add}</span>}{del > 0 && <span className="fv-del">−{del}</span>}
    </span>
  );
}

// One line of code, coloured by the file's language once the highlighter is here.
function Code({ text, html }: { text: string; html: string | null | undefined }) {
  return html ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <>{text}</>;
}

// A box for a folder: ticked when every file in it is, a dash when only some are.
function GroupBox({ label, all, some, onChange }: { label: string; all: boolean; some: boolean; onChange: (on: boolean) => void }) {
  return <input type="checkbox" className="fv-check" aria-label={label} checked={all} ref={(el) => { if (el) el.indeterminate = some && !all; }} onChange={(ev) => onChange(ev.target.checked)} />;
}

export function FilesView({ changes, onClose, onMention, onCommitted }: {
  changes: Change[]; onClose: () => void; onMention: (path: string) => void; onCommitted?: () => void;
}) {
  const [filter, setFilter] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [picked, setPicked] = useState<string | null>(null);   // the file on show (its key)
  const [shut, setShut] = useState<Set<string>>(new Set());    // folders you folded
  const [unticked, setUnticked] = useState<Set<string>>(new Set()); // files left out of a commit (all are in until you untick them)
  const [diffs, setDiffs] = useState<Record<string, Diff>>({});
  const [committing, setCommitting] = useState(false);
  const layout = diffLayout.use();
  const filterBox = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => changes.filter((c) => matches(c, filter, kind)), [changes, filter, kind]);
  const tree = useMemo(() => changeTree(shown), [shown]);
  const order = useMemo(() => treeOrder(tree), [tree]);
  const sel = order.find((c) => changeKey(c) === picked) ?? order[0] ?? null;
  const selKey = sel ? changeKey(sel) : "";
  const at = sel ? order.indexOf(sel) : -1;
  const several = tree.length > 1;

  // What changed is read again when the list of changes does (a commit, or the crew at work).
  const stamp = changes.map((c) => `${changeKey(c)}:${c.mark}`).join("\n");
  const [readFor, setReadFor] = useState(stamp);
  if (readFor !== stamp) { setReadFor(stamp); setDiffs({}); }
  const reading = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const want = [...(sel ? [sel] : []), ...changes.slice(0, MAX_READ)].filter((c) => readable(c) && !diffs[changeKey(c)] && !reading.current.has(changeKey(c)));
    for (const c of want.slice(0, Math.max(0, AT_ONCE - reading.current.size))) {
      const k = changeKey(c);
      reading.current.add(k);
      api<{ diff: string; untracked: boolean }>(`/api/tree/diff?${treeQuery(c.root.link, c.root.path, c.path)}`)
        .then((d): Diff => d, (e): Diff => ({ error: errorText(e) }))
        .then((d) => { reading.current.delete(k); if (alive.current) setDiffs((m) => ({ ...m, [k]: d })); });
    }
  }, [diffs, sel, changes]);

  const countsOf = (c: Change) => { const d = diffs[changeKey(c)]; return d && "diff" in d ? diffCounts(d.diff) : { add: 0, del: 0 }; };
  const sum = (cs: Change[]) => cs.reduce((t, c) => { const n = countsOf(c); return { add: t.add + n.add, del: t.del + n.del }; }, { add: 0, del: 0 });

  // Step to the next or previous file, opening its folder if it's folded.
  function step(by: number) {
    if (!order.length) return;
    const next = order[Math.min(order.length - 1, Math.max(0, at + by))];
    setPicked(changeKey(next));
    const g = `${rootKeyOf(next.root)}\n${splitPath(next.path).dir}/`;
    setShut((s) => { if (!s.has(g)) return s; const n = new Set(s); n.delete(g); return n; });
  }
  // The picked row comes into view, and takes the keyboard's focus if it was in the list already.
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[aria-current="true"]');
    row?.scrollIntoView?.({ block: "nearest" });
    if (row && list.current?.contains(document.activeElement) && document.activeElement?.matches(".fv-file .fv-open")) row.focus({ preventScroll: true });
  }, [selKey]);

  function onKeyDown(ev: KeyboardEvent<HTMLElement>) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.defaultPrevented) return;
    const t = ev.target as HTMLElement;
    if (t.matches?.('textarea, input:not([type="checkbox"])')) return; // typing in the box
    if (ev.key === "j") { ev.preventDefault(); step(1); }
    else if (ev.key === "k") { ev.preventDefault(); step(-1); }
    else if (ev.key === "/") { ev.preventDefault(); filterBox.current?.focus(); }
  }

  const tick = (keys: string[], on: boolean) => setUnticked((s) => { const n = new Set(s); for (const k of keys) { if (on) n.delete(k); else n.add(k); } return n; });
  const ticked = changes.filter((c) => !unticked.has(changeKey(c)));
  // A commit is on one worktree's branch: the ticked files have to be from one, and it has to be a worktree.
  const where = new Set(ticked.map((c) => rootKeyOf(c.root)));
  const target = where.size === 1 ? ticked[0].root : null;
  const why = !ticked.length ? "Tick the files to commit." : !target ? "Tick files from one folder: a commit is on one branch."
    : !target.path || !target.branch ? "Commit works in a run's worktree. This is your own checkout: commit there with git." : "";
  const sameRoot = target ? changes.filter((c) => rootKeyOf(c.root) === rootKeyOf(target)) : [];
  const everything = !!target && ticked.length === sameRoot.length;
  const total = sum(changes);
  const branch = tree.length === 1 && tree[0].root.branch ? `${tree[0].root.link} · ${tree[0].root.branch}` : null;

  return (
    <Dialog className="dialog fv" labelledBy="fv-title" onClose={onClose} onKeyDown={onKeyDown}>
      <header className="fv-head">
        <Icon name="diff" />
        <h2 id="fv-title">Changes</h2>
        <span className="fv-meta">
          <span>{plural(changes.length, "file")}</span>
          <Counts {...total} />
          {branch && <span className="ft-branch"><Icon name="branch" />{branch}</span>}
        </span>
        <span className="fv-tools">
          {order.length > 0 && (
            <span className="fv-pager">
              <button type="button" className="icon-btn" aria-label="Previous file" title="Previous file (k)" disabled={at <= 0} onClick={() => step(-1)}><Icon name="chevronLeft" /></button>
              <span aria-live="polite">File {at + 1} of {order.length}</span>
              <button type="button" className="icon-btn" aria-label="Next file" title="Next file (j)" disabled={at >= order.length - 1} onClick={() => step(1)}><Icon name="chevronRight" /></button>
            </span>
          )}
          <div className="file-tabs fv-layout" role="group" aria-label="Diff layout">
            <button type="button" aria-pressed={layout === "unified"} title="One column, as git prints it" onClick={() => diffLayout.set("unified")}>Unified</button>
            <button type="button" aria-pressed={layout === "split"} title="Old beside new" onClick={() => diffLayout.set("split")}>Split</button>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon name="x" /></button>
        </span>
      </header>
      {!changes.length ? (
        <div className="fv-empty"><Icon name="check" /><p>Nothing has changed: every file matches its last commit.</p></div>
      ) : (
        <div className="fv-cols">
          <section className="fv-list-pane" aria-label="Changed files">
            <label className="hist-search-row changes-filter fv-filter">
              <Icon name="search" />
              <input ref={filterBox} className="hist-search" type="search" placeholder="Filter files" aria-label="Filter the changed files" aria-keyshortcuts="/" value={filter} onChange={(ev) => setFilter(ev.target.value)} />
            </label>
            <div className="fv-kinds" role="group" aria-label="Show only">
              {KINDS.map((k) => {
                const n = k.kind === "all" ? changes.length : changes.filter((c) => kindOf(c.mark) === k.kind).length;
                if (k.kind !== "all" && !n) return null;
                return (
                  <button key={k.kind} type="button" className="fv-chip" aria-pressed={kind === k.kind} aria-label={`${k.what} (${n})`} onClick={() => setKind(k.kind)}>
                    {k.kind === "all" ? <span>All</span> : <Mark mark={k.kind} quiet />}{n}
                  </button>
                );
              })}
            </div>
            <div className="fv-tree" ref={list}>
              {!order.length && <div className="ft-note">Nothing matches{filter.trim() ? ` “${filter.trim()}”` : ""}.</div>}
              {tree.map((r) => (
                <div key={r.key} className="fv-root">
                  {several && <div className="ch-root"><Icon name="folder" />{r.root.link}{r.root.branch && <span className="ft-branch"><Icon name="branch" />{r.root.branch}</span>}</div>}
                  {r.groups.map((g) => {
                    const folded = shut.has(g.key);
                    const keys = g.files.map(changeKey), on = keys.filter((k) => !unticked.has(k)).length;
                    return (
                      <div key={g.key} role="group" aria-label={g.dir || r.root.link}>
                        {g.dir && (
                          <div className="fv-row fv-dir">
                            <GroupBox label={`Commit everything in ${g.dir}`} all={on === keys.length} some={on > 0} onChange={(v) => tick(keys, v)} />
                            <button type="button" className="fv-open" aria-expanded={!folded} onClick={() => setShut((s) => { const n = new Set(s); if (!n.delete(g.key)) n.add(g.key); return n; })}>
                              <span className="ft-twist"><Icon name={folded ? "chevronRight" : "chevron"} /></span>
                              <Icon name="folder" />
                              <span className="fv-name">{g.dir}</span>
                              <span className="fv-badge">{g.files.length}</span>
                              {folded && <Counts {...sum(g.files)} />}
                            </button>
                          </div>
                        )}
                        {!folded && g.files.map((c) => {
                          const k = changeKey(c), { name } = splitPath(c.path), here = k === selKey;
                          return (
                            <div key={k} className={cx("fv-row fv-file", g.dir && "fv-in", here && "sel")}>
                              <input type="checkbox" className="fv-check" aria-label={`Commit ${c.path}`} checked={!unticked.has(k)} onChange={(ev) => tick([k], ev.target.checked)} />
                              <button type="button" className="fv-open" aria-current={here || undefined} data-autofocus={here || undefined} title={c.path} onClick={() => setPicked(k)}>
                                <Mark mark={c.mark} />
                                <span className={cx("fv-name", c.mark === "D" && "fv-gone")}>{name}</span>
                                <Counts {...countsOf(c)} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            <footer className="fv-foot">
              <GroupBox label="Commit every changed file" all={ticked.length === changes.length} some={ticked.length > 0} onChange={(v) => tick(changes.map(changeKey), v)} />
              <span className="fv-picked">{`${ticked.length} of ${plural(changes.length, "file")}`}</span>
              <button type="button" className="btn small primary" disabled={!!why} title={why || `Commit ${everything ? "every changed file" : plural(ticked.length, "ticked file")} to ${target?.branch}`} onClick={() => setCommitting(true)}>
                Commit {ticked.length ? plural(ticked.length, "file") : ""}…
              </button>
            </footer>
          </section>
          {sel ? <DiffPane key={selKey} change={sel} diff={diffs[selKey]} layout={layout} onMention={(p) => { onMention(p); onClose(); }} /> : <section className="fv-diff-pane" aria-label="What changed" />}
        </div>
      )}
      {committing && target?.path && target.branch && (
        <CommitDialog w={{ link: target.link, path: target.path }} branch={target.branch} changed={sameRoot.length}
          paths={everything ? undefined : ticked.map((c) => c.path)}
          onClose={() => setCommitting(false)} onDone={() => { setCommitting(false); setUnticked(new Set()); onCommitted?.(); }} />
      )}
    </Dialog>
  );
}

// The picked file: its name, what changed in it, and the diff.
function DiffPane({ change: c, diff, layout, onMention }: { change: Change; diff: Diff | undefined; layout: "split" | "unified"; onMention: (path: string) => void }) {
  const { dir, name } = splitPath(c.path);
  const rows = useMemo(() => (diff && "diff" in diff && diff.diff ? sideBySide(diff.diff) : []), [diff]);
  const lines = useMemo(() => (layout === "unified" ? unified(rows) : []), [rows, layout]);
  const highlighter: Highlight = useHighlighter(rows.length > 0);
  // Each line coloured on its own: a diff is pieces of the file, not the whole of it.
  const colour = useMemo(() => {
    const cache = new Map<string, string | null>();
    const on = !!highlighter && rows.length <= MAX_COLOUR;
    return (text: string) => {
      if (!on || !text.trim()) return null;
      if (!cache.has(text)) cache.set(text, highlighter.colourCode(text, c.path));
      return cache.get(text);
    };
  }, [highlighter, rows, c.path]);
  const ref = refOf(c.root, c.path.replace(/\/$/, ""), c.path.endsWith("/"));
  const counts = diff && "diff" in diff ? diffCounts(diff.diff) : { add: 0, del: 0 };

  return (
    <section className="fv-diff-pane" aria-label={`What changed in ${c.path}`}>
      <div className="file-head fv-file-head">
        <Mark mark={c.mark} />
        <b title={ref}>{dir && <span className="fv-dim">{dir}/</span>}{name}</b>
        <Counts {...counts} />
        <small />
        {c.mark !== "D" && <button type="button" className="ft-at fv-at" aria-label={`Mention ${c.path} in your message`} title={`Put ${ref} in your message`} onClick={() => onMention(ref)}>@</button>}
      </div>
      <div className="file-body">
        {c.mark === "D" ? <div className="ft-note">This file was deleted. Its last committed copy is still in git.</div>
          : c.path.endsWith("/") ? <div className="ft-note">A new folder git doesn't know yet. Its files show here once git does.</div>
          : !diff ? <div className="ft-note">Loading…</div>
          : "error" in diff ? <div className="form-error" role="alert">{diff.error}</div>
          : !rows.length ? <div className="ft-note">{diff.untracked ? "This file is new and too large to lay out here." : "Nothing has changed in this file since the last commit."}</div>
          : layout === "split" ? (
            <div className="file-diff fv-split" role="table" aria-label={`Changes in ${name}, old beside new`}>
              {rows.map((r, i) => r.kind === "hunk" ? <div key={i} className="fd-hunk" role="row">⋯ {r.label}</div> : (
                <div key={i} className="fd-row" role="row">
                  <span className={cx("fd-n", r.kind === "changed" && r.left && "del")}>{r.left?.n ?? ""}</span>
                  <span className={cx("fd-t", r.kind === "changed" && (r.left ? "del" : "none"))} role="cell">{r.left ? <Code text={r.left.text} html={colour(r.left.text)} /> : ""}</span>
                  <span className={cx("fd-n", r.kind === "changed" && r.right && "add")}>{r.right?.n ?? ""}</span>
                  <span className={cx("fd-t", r.kind === "changed" && (r.right ? "add" : "none"))} role="cell">{r.right ? <Code text={r.right.text} html={colour(r.right.text)} /> : ""}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="file-diff fv-unified" role="table" aria-label={`Changes in ${name}, in one column`}>
              {lines.map((l, i) => l.kind === "hunk" ? <div key={i} className="fd-hunk" role="row">⋯ {l.text}</div> : (
                <div key={i} className={cx("fv-u-row", l.kind)} role="row">
                  <span className="fv-n">{l.old ?? ""}</span>
                  <span className="fv-n">{l.now ?? ""}</span>
                  <span className="fv-s" aria-hidden="true">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span>
                  <span className="fv-t" role="cell"><Code text={l.text} html={colour(l.text)} /></span>
                </div>
              ))}
            </div>
          )}
      </div>
    </section>
  );
}
