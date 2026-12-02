// The browser's bookmarks bar: a slim strip under the toolbar, one button per bookmark, in the
// outpost's order (bookmarks.store.ts on the server). Hidden while there are none.
//
// A click opens the bookmark in the front tab; ⌘/Ctrl-click or a middle click in a new tab. Each
// bookmark has a small menu (its arrow, or a right-click) to rename, move left or right, or remove
// it; renaming turns its button into a field (Enter keeps the name, Escape doesn't). Dragging one
// onto another puts it in that one's place, marked by a straight line on the side it will land.

import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { BrowserBookmark } from "../../../src/shared/browser.ts";
import { Icon } from "../components/bits.tsx";
import { useDismiss } from "../hooks/usePopover.ts";
import { cx } from "../utils/format.ts";

export type BookmarkActions = {
  onOpen: (url: string, newTab: boolean) => void;
  onRename: (id: string, title: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, to: number) => void;
};

export function BookmarksBar({ bookmarks, onOpen, onRename, onRemove, onMove }: { bookmarks: BrowserBookmark[] } & BookmarkActions) {
  const [menu, setMenu] = useState<{ id: string; left: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  useDismiss(!!menu, () => setMenu(null), menuBox, ".browser-mark-more");

  if (!bookmarks.length) return null;
  const at = (id: string) => bookmarks.findIndex((b) => b.id === id);
  const shown = menu && bookmarks.find((b) => b.id === menu.id);

  // The menu opens under the bookmark: it sits outside the strip, which scrolls sideways and would cut it off.
  const openMenu = (id: string, from: HTMLElement) => {
    const left = from.closest(".browser-mark")!.getBoundingClientRect().left - (box.current?.getBoundingClientRect().left ?? 0);
    setMenu((m) => (m?.id === id ? null : { id, left: Math.max(0, left) }));
  };
  const act = (fn: () => void) => { setMenu(null); fn(); };
  const opened = (e: MouseEvent, url: string) => onOpen(url, e.metaKey || e.ctrlKey || e.button === 1);

  // Where a dragged bookmark lands: in the place of the one it's dropped on, so the line is on
  // that one's far side when it's coming from the left, and its near side from the right.
  const side = (id: string) => (dragging && over === id && dragging !== id ? (at(dragging) < at(id) ? "after" : "before") : undefined);
  const drop = (id: string) => {
    if (dragging && dragging !== id) onMove(dragging, at(id));
    setDragging(null); setOver(null);
  };

  return (
    <div className="browser-marks" ref={box}>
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
              <>
                <button type="button" className="browser-mark-open" title={`${b.title}\n${b.url}\n⌘-click for a new tab`}
                  onClick={(e) => opened(e, b.url)} onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); opened(e, b.url); } }}
                  onContextMenu={(e) => { e.preventDefault(); openMenu(b.id, e.currentTarget); }}>{b.title}</button>
                <button type="button" className="browser-mark-more" aria-label={`More for ${b.title}`} aria-haspopup="menu" aria-expanded={menu?.id === b.id}
                  onClick={(e) => openMenu(b.id, e.currentTarget)}><Icon name="chevron" /></button>
              </>
            )}
          </span>
        ))}
      </div>
      {shown && (
        <div ref={menuBox} className="popover browser-mark-menu" role="menu" aria-label={shown.title} style={{ left: menu.left }}>
          <button type="button" role="menuitem" className="mention-item" onClick={() => act(() => onOpen(shown.url, true))}><span>Open in a new tab</span></button>
          <button type="button" role="menuitem" className="mention-item" onClick={() => act(() => setRenaming(shown.id))}><span>Rename…</span></button>
          <button type="button" role="menuitem" className="mention-item" disabled={at(shown.id) === 0} onClick={() => act(() => onMove(shown.id, at(shown.id) - 1))}><span>Move left</span></button>
          <button type="button" role="menuitem" className="mention-item" disabled={at(shown.id) === bookmarks.length - 1} onClick={() => act(() => onMove(shown.id, at(shown.id) + 1))}><span>Move right</span></button>
          <button type="button" role="menuitem" className="mention-item" onClick={() => act(() => onRemove(shown.id))}><span>Remove</span></button>
        </div>
      )}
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
    <input className="browser-mark-name" aria-label="Bookmark name" value={value} autoFocus maxLength={120} spellCheck={false}
      onChange={(e) => setValue(e.target.value)} onKeyDown={key} onBlur={() => finish(value)} onFocus={(e) => e.target.select()} />
  );
}
