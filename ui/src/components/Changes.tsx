// What has changed, at the foot of the Files drawer: every file git reports as changed in the
// folders on show, as a flat list (the tree above marks the same files, but there you have to go
// looking for them). It's there only while something has changed.
//
// Each row is a file: the folder it's in (dimmed, and the first thing to give way when there
// isn't room), its name, and what happened to it. Click one for what changed in it, old beside
// new; the @ puts it in your message. The box above the list narrows it to the paths that hold
// what you type.
//
// It starts at 30% of the drawer's height: drag the line above it to change that. Its header
// folds it down to a rail along the bottom of the drawer, which says how many files changed and
// how (a count beside each kind's letter: the drawer is too narrow to spell it out, so the words
// are in its tooltip), and opens it again. Both are remembered. The button at the rail's end (and
// in the section's header) opens every change in a window of its own (FilesView.tsx).

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { storeGet, storeSet } from "../services/api.service.ts";
import { ChangedFiles, IconButton, Input, Rail, type ChangedFile } from "../parts/parts.tsx";
import { DrawerHead, Icon } from "./bits.tsx";
import { refOf, type FileRoot } from "./Files.tsx";

// path: from the top of its folder. One that ends in / is a whole folder git doesn't know yet.
export type Change = { root: FileRoot; path: string; mark: string };

const WHAT: Record<string, string> = { M: "Modified", A: "Added", U: "New (git doesn't know it yet)", D: "Deleted" };
const DEFAULT_SHARE = 0.3, MIN_SHARE = 0.12, MAX_SHARE = 0.8;
const MAX_ROWS = 500; // drawn at once; the rest is counted, and the filter reaches all of it

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// How many changed, by what happened to them (a file git doesn't know yet counts as new).
export function changeCounts(changes: Change[]): { mark: string; n: number; what: string }[] {
  const n = (...marks: string[]) => changes.filter((c) => marks.includes(c.mark)).length;
  return [{ mark: "M", n: n("M"), what: "modified" }, { mark: "A", n: n("A", "U"), what: "new" }, { mark: "D", n: n("D"), what: "deleted" }].filter((k) => k.n > 0);
}
// The same in words: "8 files · 5 modified · 3 new".
export const changesSummary = (changes: Change[]) =>
  [count(changes.length, "file"), ...changeCounts(changes).map((k) => `${k.n} ${k.what}`)].join(" · ");

function rememberedShare(): number {
  const n = Number(storeGet("camp-changes-share"));
  return n >= MIN_SHARE && n <= MAX_SHARE ? n : DEFAULT_SHARE;
}

// What happened to a file, as ChangedFiles says it: added (a new file, or one git doesn't know yet),
// removed, or changed.
export const stateOf = (mark: string): ChangedFile["state"] => (mark === "D" ? "removed" : mark === "A" || mark === "U" ? "added" : "changed");
// The same as its letter beside a count (A, D or M, in ChangedFiles' colours): decoration, since the
// count's words are said elsewhere.
export function Letter({ mark }: { mark: string }) {
  const state = stateOf(mark);
  return <span className="ch-letter" data-state={state} aria-hidden="true">{state === "added" ? "A" : state === "removed" ? "D" : "M"}</span>;
}

// A path as a row shows it: the folder it's in (dimmed, and the first thing to give way when there
// isn't room), then its name.
export function PathName({ path }: { path: string }) {
  const folder = path.endsWith("/");
  const clean = path.replace(/\/$/, "");
  const cut = clean.lastIndexOf("/");
  const dir = cut < 0 ? "" : clean.slice(0, cut), name = clean.slice(cut + 1) + (folder ? "/" : "");
  return <>{dir && <span className="ch-dir">{dir}</span>}<span className="ch-name">{dir && <i>/</i>}{name}</span></>;
}

// onOpen: a file, at what changed in it. onReveal: a new folder, opened in the tree above.
// onShowAll: every change, in the files view.
export function Changes({ changes, onOpen, onReveal, onMention, onShowAll }: {
  changes: Change[]; onOpen: (c: Change) => void; onReveal: (c: Change) => void; onMention: (path: string) => void; onShowAll?: () => void;
}) {
  const [open, setOpen] = useState(() => storeGet("camp-changes") !== "closed");
  const [share, setShare] = useState(rememberedShare);
  const [filter, setFilter] = useState("");
  const box = useRef<HTMLElement>(null);

  const sorted = useMemo(() => [...changes].sort((a, b) => a.root.link.localeCompare(b.root.link) || a.path.localeCompare(b.path)), [changes]);
  const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? sorted.filter((c) => words.every((w) => c.path.toLowerCase().includes(w))) : sorted;
  const shown = hits.slice(0, MAX_ROWS);
  // With more than one folder on show, each folder's changes sit under its name.
  const several = new Set(sorted.map((c) => `${c.root.link}|${c.root.path ?? ""}`)).size > 1;
  const summary = changesSummary(changes);

  const toggle = () => setOpen((on) => { storeSet("camp-changes", on ? "closed" : "open"); return !on; });

  // Drag the line above the section: it's worked out from where the drag started, as a share of
  // the drawer's height, so it keeps its proportion when the drawer changes size.
  const resize = (px: number, total: number) => {
    const next = Math.min(MAX_SHARE, Math.max(MIN_SHARE, px / Math.max(1, total)));
    setShare(next);
    return next;
  };
  const sizes = () => ({ own: box.current?.getBoundingClientRect().height ?? 0, total: box.current?.parentElement?.getBoundingClientRect().height ?? 0 });
  function startDrag(ev: ReactPointerEvent<HTMLElement>) {
    ev.preventDefault();
    const from = ev.clientY, { own, total } = sizes();
    let last = share;
    const move = (m: PointerEvent) => { last = resize(own - (m.clientY - from), total); };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); storeSet("camp-changes-share", String(+last.toFixed(4))); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  }
  function onLineKey(ev: KeyboardEvent<HTMLElement>) {
    const step = { ArrowUp: 16, ArrowDown: -16 }[ev.key];
    if (!step) return;
    ev.preventDefault();
    const { own, total } = sizes();
    // Where the page has no sizes to measure, a step is a fixed share.
    const next = total > 0 ? resize(own + step, total) : resize(share + Math.sign(step) * 0.04, 1);
    storeSet("camp-changes-share", String(+next.toFixed(4)));
  }

  const all = onShowAll && (
    <IconButton icon="expand" className="changes-all" aria-haspopup="dialog" label="See every change" title="See every change, with its diff" onClick={onShowAll} />
  );
  if (!open) {
    return (
      <div className="changes-rail-row">
        <Rail side="flat" icon="diff" className="changes-rail" aria-label={`Show the changed files (${summary})`} title={`${summary}\n\nShow the changed files.`} onClick={toggle}
          count={changes.length} label={<>Changes<span className="rail-counts">{changeCounts(changes).map((k) => <i key={k.mark}><Letter mark={k.mark} />{k.n}</i>)}</span></>} />
        {all}
      </div>
    );
  }
  // With more than one folder on show, each folder's changes are a list under its name.
  const groups: { key: string; root: FileRoot; files: Change[] }[] = [];
  for (const c of shown) {
    const key = `${c.root.link}|${c.root.path ?? ""}`;
    if (groups.at(-1)?.key !== key) groups.push({ key, root: c.root, files: [] });
    groups.at(-1)!.files.push(c);
  }
  const byKey = new Map(shown.map((c) => [`${c.root.link}|${c.root.path ?? ""}\n${c.path}`, c]));
  const pick = (key: string) => {
    const c = byKey.get(key);
    if (!c || c.mark === "D") return;
    if (c.path.endsWith("/")) onReveal(c); else onOpen(c);
  };
  const row = (c: Change): ChangedFile => {
    const folder = c.path.endsWith("/");
    const clean = c.path.replace(/\/$/, "");
    const ref = refOf(c.root, clean, folder);
    const gone = c.mark === "D";
    return {
      path: `${c.root.link}|${c.root.path ?? ""}\n${c.path}`, state: stateOf(c.mark), name: <PathName path={c.path} />, disabled: gone,
      label: `${clean}${folder ? "/" : ""}: ${(WHAT[c.mark] ?? "Changed").toLowerCase()}`,
      title: gone ? `${ref}\nDeleted, so there's nothing to open.` : folder ? `${ref}\nA new folder: show it in the tree above.` : `${ref}\nShow what changed in it.`,
      after: gone ? undefined : <IconButton icon="at" className="ch-at" label={`Mention the changed ${folder ? "folder" : "file"} ${clean} in your message`} title={`Put ${ref} in your message`} onClick={() => onMention(ref)} />,
    };
  };
  return (
    <>
      <div className="changes-line" role="separator" tabIndex={0} aria-orientation="horizontal" aria-label="Resize the changed files" title="Drag to resize"
        aria-valuenow={Math.round(share * 100)} aria-valuemin={MIN_SHARE * 100} aria-valuemax={MAX_SHARE * 100}
        onPointerDown={startDrag} onKeyDown={onLineKey} />
      <section className="changes" aria-label="Changed files" ref={box} style={{ flexBasis: `${+(share * 100).toFixed(2)}%` }}>
        <DrawerHead icon="diff" label="Changes" hideLabel="Hide the changed files" hideTitle="Fold the changed files down to a rail" onHide={toggle}>{all}</DrawerHead>
        <Input className="changes-filter" type="search" placeholder="Filter" aria-label="Filter the changed files" value={filter} onChange={(ev) => setFilter(ev.target.value)} />
        <div className="changes-sum" aria-live="polite">
          {words.length ? `${hits.length} of ${count(changes.length, "changed file")}` : count(changes.length, "changed file")}
        </div>
        <div className="changes-list">
          {groups.map((g) => (
            <div key={g.key} className="ch-group">
              {several && <div className="ch-root"><Icon name="folder" />{g.root.link}{g.root.branch && <span className="ft-branch"><Icon name="branch" />{g.root.branch}</span>}</div>}
              <ChangedFiles files={g.files.map(row)} onOpen={pick} />
            </div>
          ))}
          {!hits.length && <p className="ft-note">Nothing matches “{filter.trim()}”.</p>}
          {hits.length > shown.length && <p className="ft-note">…and {hits.length - shown.length} more: type in the filter to find them.</p>}
        </div>
      </section>
    </>
  );
}
