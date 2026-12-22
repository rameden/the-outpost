// The files open with changes you haven't saved (components/FileViewer.tsx), and the one way to do
// anything that would take one of them off the page: leave(), which asks about it first.

import { useSyncExternalStore } from "react";

// inPanel: it's open from the Files panel, so it goes when the panel does. One opened over the page
// (from an answer, or the palette) doesn't.
// ask: puts the question on the page, and answers whether to go ahead.
type Unsaved = { inPanel: boolean; ask: (answer: (go: boolean) => void) => void };

const open: Unsaved[] = [];
const watchers = new Set<() => void>();
const changed = () => { for (const w of [...watchers]) w(); };

// A file has changes unsaved, until what this gives back is called.
export function unsaved(file: Unsaved): () => void {
  open.push(file);
  changed();
  return () => {
    const at = open.indexOf(file);
    if (at < 0) return;
    open.splice(at, 1);
    changed();
  };
}

// Do something that takes you away from what's open: at once when everything is saved, else once
// you've said what becomes of it.
// inPanel: only a file open in the Files panel (true), or over the page (false), would go; left out, either.
// stay: you'd rather keep editing.
export function leave(then: () => void, { inPanel, stay }: { inPanel?: boolean; stay?: () => void } = {}): void {
  const top = open.filter((f) => inPanel === undefined || f.inPanel === inPanel).at(-1);
  if (!top) return then();
  top.ask((go) => { if (go) leave(then, { inPanel, stay }); else stay?.(); });
}

// Whether a file in the Files panel has changes unsaved, so the panel isn't put away under it.
export function usePanelUnsaved(): boolean {
  return useSyncExternalStore(
    (on) => { watchers.add(on); return () => { watchers.delete(on); }; },
    () => open.some((f) => f.inPanel),
    () => false,
  );
}
