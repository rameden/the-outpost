// The browser's bookmarks bar: a slim strip under the toolbar, one button per bookmark, in the
// outpost's order (bookmarks.store.ts on the server). Hidden while there are none.
//
// A click opens the bookmark in the front tab; ⌘/Ctrl-click or a middle click in a new tab. Each
// bookmark has a small menu (its arrow, or a right-click, Shift+F10 or the menu key) to rename, move left or right, or remove
// it; renaming turns its button into a field (Enter keeps the name, Escape doesn't). Dragging one
// onto another puts it in that one's place, marked by a straight line on the side it will land.

import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { BrowserBookmark } from "../../../src/shared/browser.ts";
import { Button, ContextMenu, IconButton, Input, Menu, MenuItem, Popover } from "../parts/parts.tsx";
import { cx } from "../utils/format.ts";

export type BookmarkActions = {
  onOpen: (url: string, newTab: boolean) => void;
  onRename: (id: string, title: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, to: number) => void;
};

export function BookmarksBar({ bookmarks, onOpen, onRename, onRemove, onMove }: { bookmarks: BrowserBookmark[] } & BookmarkActions) {
  const [menu, setMenu] = useState<{ id: string; from: HTMLElement } | null>(null); // opened from its arrow
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  if (!bookmarks.length) return null;
  const at = (id: string) => bookmarks.findIndex((b) => b.id === id);
  const shown = menu && bookmarks.find((b) => b.id === menu.id);
  // (A menu is placed on the window, so the strip, which scrolls sideways, doesn't cut it off. It closes itself on a pick.)
  const items = (b: BrowserBookmark) => (
    <>
      <MenuItem onClick={() => onOpen(b.url, true)}>Open in a new tab</MenuItem>
      <MenuItem onClick={() => setRenaming(b.id)}>Rename…</MenuItem>
      <MenuItem disabled={at(b.id) === 0} onClick={() => onMove(b.id, at(b.id) - 1)}>Move left</MenuItem>
      <MenuItem disabled={at(b.id) === bookmarks.length - 1} onClick={() => onMove(b.id, at(b.id) + 1)}>Move right</MenuItem>
      <MenuItem danger onClick={() => onRemove(b.id)}>Remove</MenuItem>
    </>
  );
  const opened = (e: MouseEvent, url: string) => onOpen(url, e.metaKey || e.ctrlKey || e.button === 1);

  // Where a dragged bookmark lands: in the place of the one it's dropped on, so the line is on
  // that one's far side when it's coming from the left, and its near side from the right.
  const side = (id: string) => (dragging && over === id && dragging !== id ? (at(dragging) < at(id) ? "after" : "before") : undefined);
  const drop = (id: string) => {
    if (dragging && dragging !== id) onMove(dragging, at(id));
    setDragging(null); setOver(null);
  };

  return (
    <div className="browser-marks">
      <div className="browser-marks-list" role="toolbar" aria-label="Bookmarks">
        {bookmarks.map((b) => (
          <span key={b.id} className={cx("browser-mark", side(b.id), dragging === b.id && "dragging")}
            draggable={renaming !== b.id}
            onDragStart={(e) => { setDragging(b.id); setMenu(null); e.dataTransfer?.setData("text/plain", b.url); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; }}
            onDragOver={(e) => { if (!dragging) return; e.preventDefault(); if (over !== b.id) setOver(b.id); }}
            onDragLeave={() => setOver((o) => (o === b.id ? null : o))}
            onDrop={(e) => { e.preventDefault(); drop(b.id); }}
            onDragEnd={() => { setDragging(null); setOver(null); }}>
            {renaming === b.id ? (
              <RenameField title={b.title} onDone={(title) => { setRenaming(null); if (title !== null && title !== b.title) onRename(b.id, title); }} />
            ) : (
              // (Not round the name being changed: a right-click there is the field's own.)
              <ContextMenu label={b.title} menu={items(b)}>
                <Button variant="quiet" small className="browser-mark-open" title={`${b.title}\n${b.url}\n⌘-click for a new tab`}
                  onClick={(e) => opened(e, b.url)} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); opened(e, b.url); } }}>{b.title}</Button>
                <IconButton icon="chevron" className="browser-mark-more" label={`More for ${b.title}`} title={`More for ${b.title}`} aria-haspopup="menu" aria-expanded={menu?.id === b.id}
                  onClick={(e) => { const from = e.currentTarget; setMenu((m) => (m?.id === b.id ? null : { id: b.id, from })); }} />
              </ContextMenu>
            )}
          </span>
        ))}
      </div>
      <Popover open={!!shown} anchor={menu?.from} placement="bottom-start" gap={2} onClose={() => setMenu(null)}>
        {shown && <Menu label={shown.title}>{items(shown)}</Menu>}
      </Popover>
    </div>
  );
}

// A bookmark's name, being changed: Enter or leaving the field keeps it, Escape doesn't (null).
function RenameField({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(title);
  const done = useRef(false);
  const finish = (t: string | null) => { if (done.current) return; done.current = true; onDone(t === null ? null : t.trim()); };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); finish(value); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); }
  };
  return (
    <Input className="browser-mark-name" aria-label="Bookmark name" value={value} autoFocus maxLength={120} spellCheck={false}
      onChange={(e) => setValue(e.target.value)} onKeyDown={key} onBlur={() => finish(value)} onFocus={(e) => e.target.select()} />
  );
}
