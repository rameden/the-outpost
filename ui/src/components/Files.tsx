// The Files flyout on the right of the page: the folders attached to where you are (the project's
// own, ones attached to the conversation or sitting in the message box), as a tree you can open.
//
// Folders load one level at a time as you open them. A file opens in a viewer; the @ beside a
// row puts a reference to it in your message. Files git reports as changed carry a letter
// (M modified, A added, U untracked), so you can see what the crew touched. When a conversation
// worked in its own worktree, the tree shows that worktree. Hide it with » or Ctrl+Shift+E. Its
// size is its zone's: drag the line beside it.
//
// While anything has changed, the foot of the drawer lists every changed file in one place
// (Changes.tsx): a section you can size, or fold down to a rail.

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, errorText, storeGet, storeSet, treeQuery } from "../services/api.service.ts";
import { cx } from "../utils/format.ts";
import type { Listing, TreeEntry } from "../types/camp.ts";
import { Drawer, Icon } from "./bits.tsx";
import { IconButton, LinkButton, Rail, Tree, type TreeNode } from "../parts/parts.tsx";
import type { RailSide } from "./Zones.tsx";
import { Presence } from "./Presence.tsx";
import { OverlayBoundary } from "./ErrorBoundary.tsx";
import { lazyView } from "../services/build.service.ts";
import { leave } from "../stores/unsaved.store.ts";
import { Changes, type Change } from "./Changes.tsx";

import { w } from "../utils/words.ts";

// What opens over the page from here is fetched apart from the page's first script, a moment after
// it's drawn (App.tsx's WARMED): the file viewer (App.tsx opens it too) and all the changed files.
export const FileViewer = lazyView(() => import("./FileViewer.tsx").then((m) => ({ default: m.FileViewer })));
export const FilesView = lazyView(() => import("./FilesView.tsx").then((m) => ({ default: m.FilesView })));

// path and branch: a worktree of that linked folder, shown in its place.
export type FileRoot = { link: string; path?: string; branch?: string };

const rootKey = (r: FileRoot) => `${r.link}|${r.path ?? ""}`;
const keyOf = (r: FileRoot, rel: string) => `${rootKey(r)}\n${rel}`;
const join = (rel: string, name: string) => (rel ? `${rel}/${name}` : name);
// How the crew (and your message) names a place in a linked folder.
// (A file the camp keeps itself, such as a crew member's output, is under camp/: FileRoot link "@camp".)
export const CAMP_FILES = "@camp";
export const refOf = (r: FileRoot, rel: string, dir: boolean) => (r.link === CAMP_FILES ? `camp/${rel}` : `links/${r.link}/${rel}${dir && rel ? "/" : ""}`);
export const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
export const isImage = (name: string) => /\.(png|jpe?g|gif|webp)$/i.test(name);

// What kind of thing a file or folder is, for the colour of its icon (see .fk-… in styles/notes.css).
// Folders are told apart by what they hold; files by what they're written in.
const FOLDERS: [RegExp, string][] = [
  [/^(node_modules|dist|build|out|coverage|target|vendor|\.next|\.turbo|\.cache|\.yarn|\.pnpm-store|__pycache__)$/i, "dim"],
  [/^\./, "config"],
  [/^(src|app|apps|lib|libs|packages|components|pages|server|client|api|core)$/i, "code"],
  [/^(tests?|__tests__|specs?|e2e|playwright|cypress|__mocks__|fixtures)$/i, "test"],
  [/^(docs?|documentation|wiki|notes)$/i, "doc"],
  [/^(public|static|assets|images?|img|icons|fonts|media)$/i, "media"],
  [/^(scripts?|bin|tools|ci|hooks)$/i, "script"],
  [/^(config|configs|settings|env|environments)$/i, "config"],
];
const FILES: [RegExp, string][] = [
  [/\.(test|spec)\.[cm]?[jt]sx?$|\.snap$/i, "test"],
  [/\.d\.ts$|\.[cm]?tsx?$/i, "ts"],
  [/\.[cm]?jsx?$/i, "js"],
  [/\.(json|jsonc|json5|ya?ml|toml|ini|xml|plist|csv|tsv)$/i, "data"],
  [/\.(md|mdx|markdown|txt|rst|adoc)$|^(readme|license|licence|changelog|notice|authors|contributing)(\..*)?$/i, "doc"],
  [/\.(css|scss|sass|less|styl|pcss)$/i, "style"],
  [/\.(html?|vue|svelte|astro|ejs|hbs|pug)$/i, "markup"],
  [/\.(png|jpe?g|gif|webp|svg|ico|avif|bmp|tiff?|mp4|mov|webm|mp3|wav|woff2?|ttf|otf|eot)$/i, "media"],
  [/\.(sh|bash|zsh|fish|ps1|bat|cmd)$|^(makefile|dockerfile|justfile|procfile)$/i, "script"],
  [/\.(py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|lua|ex|exs|erl|scala|dart|sql|graphql|gql|proto)$/i, "code"],
  [/\.(lock|log|map|min\.js|tsbuildinfo)$|-lock\.(json|ya?ml)$|^\.ds_store$/i, "dim"],
  [/^\.|\.(config|rc)\.[cm]?[jt]s$|rc$|\.(conf|cfg|env|editorconfig|properties)$/i, "config"],
];
export function kindOf(name: string, folder: boolean): string {
  for (const [re, kind] of folder ? FOLDERS : FILES) if (re.test(name)) return kind;
  return folder ? "folder" : "file";
}

function remembered(): string[] {
  try { const v = JSON.parse(storeGet("camp-files-open") ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}

// error: the last read of it failed. What it held when it was last read stays beside that.
type Folder = { entries?: TreeEntry[]; more?: number; error?: string; unmarked?: string };
// A row of the tree that opens something: a linked folder (root), a folder in it, or a file.
type Item = { kind: "root" | "dir" | "file"; root: FileRoot; rel: string; locked: boolean };
const MARKS: Record<string, string> = { "•": "Has changes inside", M: "Modified", A: "Added", U: "Untracked", D: "Deleted" };
// A row that only says something: loading, empty, an error, more than is shown.
const note = (id: string, label: string, icon: TreeNode["icon"], bad = false): TreeNode => ({ id, label, icon, className: bad ? "ft-say bad" : "ft-say" });

// The slim tab down the right edge that brings the flyout back.
export function FilesRail({ onShow, side = "end" }: { onShow: () => void; side?: RailSide }) {
  return <Rail side={side} icon="folder" label="Files" aria-label="Show files" title="Show files (Ctrl+Shift+E)" onClick={onShow} />;
}

// refreshKey: changes when the crew starts or finishes a run, so the tree is read again.
// rootExtra: something to show under a root's row (where a worktree's branch stands, from App).
export const FilesPanel = memo(function FilesPanel({ roots: asked, refreshKey = 0, away = false, onHide, onMention, rootExtra }: {
  roots: FileRoot[]; refreshKey?: number; away?: boolean; onHide: () => void; onMention: (path: string) => void; rootExtra?: (root: FileRoot) => ReactNode;
}) {
  const [dirs, setDirs] = useState<Record<string, Folder>>({});
  const [changed, setChanged] = useState<Record<string, Record<string, string>>>({});
  const [open, setOpen] = useState<Set<string>>(() => new Set(remembered())); // folders you opened
  const [shut, setShut] = useState<Set<string>>(new Set());                   // top folders you closed (they start open)
  const [swapped, setSwapped] = useState<Set<string>>(new Set());             // worktrees you asked to see the linked folder in place of
  const [tick, setTick] = useState(0);
  const [viewing, setViewing] = useState<{ root: FileRoot; rel: string; changes?: boolean } | null>(null);
  // Another file in place of the one that's open, which may have changes unsaved.
  const view = useCallback((next: { root: FileRoot; rel: string; changes?: boolean }) => leave(() => setViewing(next), { inPanel: true }), []);
  const closeViewing = useCallback(() => setViewing(null), []);
  const [allOpen, setAllOpen] = useState(false); // every change, in the files view
  const showAll = useCallback(() => setAllOpen(true), []);

  // A worktree stays the folder that's shown even when it can't be read: a read that failed says nothing about
  // where the files are, and a save would land in another folder. Only you put the linked folder in its place.
  const roots = useMemo(() => {
    const seen = new Set<string>();
    return asked.map((r) => (swapped.has(rootKey(r)) ? { link: r.link } : r)).filter((r) => !seen.has(rootKey(r)) && !!seen.add(rootKey(r)));
  }, [asked, swapped]);

  // Reads of one folder can overlap (coming back to the window while one hangs): only the last one asked for counts.
  const asks = useRef(new Map<string, number>());
  const load = useCallback(async (root: FileRoot, rel: string) => {
    const key = keyOf(root, rel), nth = (asks.current.get(key) ?? 0) + 1;
    asks.current.set(key, nth);
    try {
      const r = await api<Listing>(`/api/tree?${treeQuery(root.link, root.path, rel)}`);
      if (asks.current.get(key) !== nth) return;
      setDirs((d) => ({ ...d, [key]: { entries: r.entries, more: r.more, unmarked: r.unmarked } }));
      if (!rel && !r.unmarked) setChanged((c) => ({ ...c, [rootKey(root)]: r.changed ?? {} })); // git couldn't say: the marks stay as they were
    } catch (e) {
      if (asks.current.get(key) !== nth) return;
      setDirs((d) => ({ ...d, [key]: { ...d[key], error: errorText(e) } }));
    }
  }, []);

  // Read every folder that's open and on show; again when asked, when the crew starts or
  // finishes a run, and when you come back to the window.
  const stamp = `${tick}:${refreshKey}`;
  const read = useRef(new Map<string, string>());
  useEffect(() => {
    for (const r of roots) {
      const rk = rootKey(r);
      if (shut.has(rk)) continue;
      const shown = (rel: string) => rel.split("/").every((_, i, parts) => open.has(`${rk}\n${parts.slice(0, i + 1).join("/")}`));
      const rels = ["", ...[...open].filter((k) => k.startsWith(rk + "\n")).map((k) => k.slice(rk.length + 1)).filter(shown)];
      for (const rel of rels) {
        const key = keyOf(r, rel);
        if (read.current.get(key) === stamp) continue;
        read.current.set(key, stamp);
        void load(r, rel);
      }
    }
  }, [roots, open, shut, stamp, load]);
  useEffect(() => {
    const again = () => setTick((t) => t + 1);
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, []);

  // Open or close a folder, or a linked folder at the top (they start open).
  const toggle = useCallback((key: string) => {
    if (key.endsWith("\n")) return setShut((s) => { const n = new Set(s), rk = key.slice(0, -1); if (!n.delete(rk)) n.add(rk); return n; });
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(key)) n.add(key);
      storeSet("camp-files-open", JSON.stringify([...n].slice(-200)));
      return n;
    });
  }, []);

  // Every changed file in the folders on show, for the list at the foot of the drawer.
  const changes = useMemo(() => roots.flatMap((root): Change[] => Object.entries(changed[rootKey(root)] ?? {}).map(([path, mark]) => ({ root, path, mark }))), [roots, changed]);
  const openChange = useCallback((c: Change) => view({ root: c.root, rel: c.path, changes: true }), [view]);
  // A new folder in that list: open the tree down to it.
  const reveal = useCallback((c: Change) => {
    setShut((s) => { if (!s.has(rootKey(c.root))) return s; const n = new Set(s); n.delete(rootKey(c.root)); return n; });
    setOpen((s) => {
      const n = new Set(s);
      const parts = c.path.replace(/\/$/, "").split("/");
      for (let i = 1; i <= parts.length; i++) n.add(keyOf(c.root, parts.slice(0, i).join("/")));
      storeSet("camp-files-open", JSON.stringify([...n].slice(-200)));
      return n;
    });
  }, []);

  // The tree as the part draws it, and what each row that opens something is.
  const { nodes, items } = useMemo(() => {
    const items = new Map<string, Item>();
    const nodes: TreeNode[] = [];
    // A folder that's closed has one child it never shows, so it has the arrow that opens it.
    const shutUp = (key: string): TreeNode[] => [{ id: `${key}\nshut`, label: "" }];
    // The row's end: git's mark, then the @ that puts it in your message (its clicks and keys are its own,
    // not the row's).
    const end = (name: string, ref: string, mark: string | undefined, locked: boolean) => (
      <>
        {mark && <span className="ft-mark" title={MARKS[mark]}>{mark}</span>}
        {!locked && (
          <span className="ft-at" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <IconButton icon="at" label={`Mention ${name} in your message`} title={`Put ${ref} in your message`} onClick={() => onMention(ref)} />
          </span>
        )}
      </>
    );
    for (const root of roots) {
      const rk = rootKey(root);
      const marks = changed[rk] ?? {};
      const touched = new Set<string>(); // folders with a change somewhere inside
      const fresh: string[] = [];        // whole folders git doesn't know yet
      for (const p of Object.keys(marks)) {
        if (p.endsWith("/")) fresh.push(p);
        const parts = p.replace(/\/$/, "").split("/");
        for (let i = 1; i < parts.length; i++) touched.add(parts.slice(0, i).join("/"));
      }
      const markOf = (rel: string, dir: boolean) =>
        fresh.some((f) => (rel + "/").startsWith(f)) ? "U" : dir ? (touched.has(rel) ? "•" : undefined) : marks[rel];
      const inside = (rel: string): TreeNode[] => {
        const here = keyOf(root, rel);
        const f = dirs[here];
        if (!f) return [note(`${here}\nloading`, "Loading…", "clock")];
        const out: TreeNode[] = [];
        if (f.error) out.push(note(`${here}\nerror`, `Couldn't read this folder: ${f.error}`, "x", true));
        if (f.error && !f.entries) return out;
        if (f.unmarked) out.push(note(`${here}\nunmarked`, `Couldn't check what changed here: ${f.unmarked}`, "x", true));
        if (!f.entries?.length) out.push(note(`${here}\nempty`, "Empty", "folder"));
        for (const e of f.entries ?? []) {
          const at = join(rel, e.name), key = keyOf(root, at);
          const locked = !!e.secret || !!e.outside;
          const mark = markOf(at, e.dir);
          const ref = refOf(root, at, e.dir);
          items.set(key, { kind: e.dir ? "dir" : "file", root, rel: at, locked });
          out.push({
            id: key, label: e.name, icon: e.dir ? "folder" : isImage(e.name) ? "image" : "file", disabled: locked,
            className: cx("ft-row", locked && "locked", mark && mark !== "•" && `ft-${mark}`, `fk-${kindOf(e.name, e.dir)}`),
            title: e.secret ? `A secret (keys, .env, credentials): listed, but not opened here or by the ${w("crew")}`
              : e.outside ? "A link that leads outside this folder, so it isn't followed"
              : `${ref}${e.size != null ? ` · ${sizeText(e.size)}` : ""}`,
            meta: end(e.name, ref, mark, locked),
            children: e.dir && !locked ? (open.has(key) ? inside(at) : shutUp(key)) : undefined,
          });
        }
        if (f.more) out.push(note(`${here}\nmore`, `…and ${f.more} more, not shown`, "more"));
        return out;
      };
      const key = keyOf(root, ""), ref = refOf(root, "", true);
      const lost = !!root.path && !!dirs[key]?.error; // a worktree that couldn't be read
      items.set(key, { kind: "root", root, rel: "", locked: false });
      nodes.push({
        id: key, icon: "folder", className: "ft-row ft-root fk-root",
        label: <>{root.link}{root.branch && <span className="ft-branch"><Icon name="branch" />{root.branch}</span>}</>,
        title: `${root.path ?? ref}${root.branch ? ` (worktree on ${root.branch})` : ""}`,
        meta: end(root.link, ref, Object.keys(marks).length ? "•" : undefined, false),
        children: shut.has(rk) ? shutUp(key) : inside(""),
        under: rootExtra || lost ? (
          <div className="ft-stage">
            {rootExtra?.(root)}
            {lost && <LinkButton title={`${root.path} can't be read. If that worktree has been removed, see links/${root.link} instead.`} onClick={() => setSwapped((s) => new Set(s).add(rk))}>Show {root.link} itself instead</LinkButton>}
          </div>
        ) : undefined,
      });
    }
    return { nodes, items };
  }, [roots, dirs, changed, open, shut, rootExtra, onMention]);

  // Open folders, as the part keeps them: the linked folders you haven't closed, and the folders you opened.
  const expanded = useMemo(() => [...roots.filter((r) => !shut.has(rootKey(r))).map((r) => keyOf(r, "")), ...open], [roots, shut, open]);
  const onExpand = (ids: string[]) => {
    const now = new Set(ids), was = new Set(expanded);
    for (const id of [...expanded.filter((id) => !now.has(id)), ...ids.filter((id) => !was.has(id))]) if (items.has(id)) toggle(id);
  };
  const onSelect = (id: string) => {
    const it = items.get(id);
    if (it?.kind === "file" && !it.locked) view({ root: it.root, rel: it.rel });
  };
  // The folder the open file is in couldn't be read, so nothing is written there until it can.
  const unread = viewing ? dirs[keyOf(viewing.root, "")]?.error : undefined;
  const viewingKey = viewing && !viewing.changes ? keyOf(viewing.root, viewing.rel) : null;

  return (
    <Drawer icon="folder" label="Files" onHide={onHide} hideLabel="Hide the files" hideTitle="Hide the files (Ctrl+Shift+E)"
      tools={<IconButton icon="refresh" label="Refresh the files" title="Read the folders again" onClick={() => { setSwapped(new Set()); setTick((t) => t + 1); }} />}>
      <aside className="files" aria-label="Files">
        <div className="files-tree">
          <Tree label="Attached folders" items={nodes} expanded={expanded} onExpand={onExpand} onSelect={onSelect} selected={viewingKey} />
        </div>
        {changes.length > 0 && <Changes changes={changes} onOpen={openChange} onReveal={reveal} onMention={onMention} onShowAll={showAll} />}
        <Presence>{allOpen && <OverlayBoundary name="The changed files" onClose={() => setAllOpen(false)}>
          <FilesView changes={changes} onClose={() => setAllOpen(false)} onMention={onMention} onCommitted={() => setTick((t) => t + 1)} /></OverlayBoundary>}</Presence>
        <Presence>{viewing && <OverlayBoundary key={keyOf(viewing.root, viewing.rel)} name="This file" onClose={closeViewing}><FileViewer root={viewing.root} rel={viewing.rel} changes={viewing.changes} away={away} inPanel
          unread={unread} onReadAgain={() => void load(viewing.root, "")} onSaved={() => setTick((t) => t + 1)} onClose={closeViewing} onMention={(p) => { onMention(p); setViewing(null); }} /></OverlayBoundary>}</Presence>
      </aside>
    </Drawer>
  );
});
